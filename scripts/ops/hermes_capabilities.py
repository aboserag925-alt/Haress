"""Fixed sandbox policy for the experimental report-summary capability."""
import contextlib
import dataclasses
import json
import os
import pathlib
import re
import selectors
import signal
import subprocess
import sys
import time

UNSHARE = "/usr/bin/unshare"
BWRAP = "/usr/bin/bwrap"
RUNTIME_PYTHON = "/usr/bin/python3"
BWRAP_REQUIRED_OPTIONS = (b"--size", b"--disable-userns", b"--ro-bind-data", b"--remount-ro")
INPUT_LIMIT = 64 * 1024
STATUSES = ("passed", "failed", "skipped")
INFRASTRUCTURE_ERRORS = frozenset({
    "sandbox launcher unavailable", "sandbox runtime files unavailable",
    "Linux namespace sandbox unavailable", "sandbox setup or execution unavailable",
    "network isolation verification failed", "environment isolation verification failed",
    "scratch isolation verification failed",
})
REPORT_SCHEMA = {"type": "object", "properties": {
    "tests": {"type": "array", "maxItems": 4096, "items": {"enum": STATUSES}},
}}
SUMMARY_SCHEMA = {"type": "object", "properties": {
    key: {"type": "integer", "minimum": 0, "maximum": 4096}
    for key in ("total", *STATUSES)
}}


@dataclasses.dataclass(frozen=True)
class Capability:
    name: str
    handler: str
    input_schema: dict
    output_schema: dict
    input_file: str
    writable_dir: str
    network: bool
    timeout: int
    result_bytes: int
    scratch_bytes: int
    idempotent: bool


REPORT = Capability("report-summary", "hermes_report_summary.py", REPORT_SCHEMA, SUMMARY_SCHEMA, "report.json",
                    "/work", False, 10, 64 * 1024, 1024 * 1024, True)
HEX40 = {"type": "string", "length": 40, "pattern": "[0-9a-f]+"}
HEX64 = {"type": "string", "length": 64, "pattern": "[0-9a-f]+"}
LIBRARY = Capability(
    "library-review", "hermes_library_snapshot.py",
    {"type": "object", "properties": {
        "snapshot": {"type": "string", "maxLength": INPUT_LIMIT}, "sha256": HEX64,
    }},
    {"type": "object", "properties": {
        "base": HEX40, "head": HEX40, "sha256": HEX64, "quality": {"enum": ("PASS",)},
        "diff_bytes": {"type": "integer", "minimum": 0, "maximum": INPUT_LIMIT},
    }},
    "review.json", "/work", False, 10, 4096, 1024 * 1024, False,
)
REGISTRY = {cap.name: cap for cap in (REPORT, LIBRARY)}
APPROVED_LEAVES = {
    REPORT.name: (REPORT.handler, REPORT.input_file),
    LIBRARY.name: (LIBRARY.handler, LIBRARY.input_file),
}


def probe_case(cap):
    if cap.name == REPORT.name:
        return b'{"tests":["passed"]}', {"total": 1, "passed": 1, "failed": 0, "skipped": 0}
    import hashlib
    base, head = "1" * 40, "2" * 40
    snapshot = json.dumps({"base": base, "head": head, "diff": "", "quality": "PASS"})
    sha = hashlib.sha256(snapshot.encode()).hexdigest()
    return (json.dumps({"snapshot": snapshot, "sha256": sha}).encode(),
            {"base": base, "head": head, "sha256": sha, "diff_bytes": 0, "quality": "PASS"})



class CapabilityError(Exception):
    def __init__(self, code, exit_code=None, size=None):
        super().__init__(code)
        self.code, self.exit_code, self.size = code, exit_code, size


def validate_registry(registry=REGISTRY):
    for key, cap in registry.items():
        if (not isinstance(cap, Capability) or cap.name != key or
                (cap.handler, cap.input_file) != APPROVED_LEAVES.get(key) or
                not cap.input_schema or not cap.output_schema or cap.writable_dir != "/work" or
                type(cap.idempotent) is not bool or cap.network is not False or
                any(type(n) is not int or n <= 0
                    for n in (cap.timeout, cap.result_bytes, cap.scratch_bytes))):
            raise ValueError("invalid capability registry entry")


def validate(value, schema):
    """Small, closed schema subset: object fields are required and extras forbidden."""
    kind = schema.get("type")
    if kind == "object":
        props = schema["properties"]
        return type(value) is dict and value.keys() == props.keys() and all(
            validate(value[key], sub) for key, sub in props.items())
    if kind == "array":
        return type(value) is list and len(value) <= schema["maxItems"] and all(
            validate(item, schema["items"]) for item in value)
    if kind == "integer":
        return type(value) is int and schema["minimum"] <= value <= schema["maximum"]
    if kind == "string":
        return (type(value) is str and
                ("length" not in schema or len(value) == schema["length"]) and
                ("maxLength" not in schema or len(value) <= schema["maxLength"]) and
                ("pattern" not in schema or re.fullmatch(schema["pattern"], value) is not None))
    return "enum" in schema and type(value) is str and value in schema["enum"]


def parse_input(raw, capability):
    if len(raw) > INPUT_LIMIT:
        raise CapabilityError("input too large")
    error = "invalid review snapshot input" if capability.name == LIBRARY.name else "invalid report input"
    try:
        value = json.loads(raw)
        if not validate(value, capability.input_schema):
            raise ValueError
        canonical = json.dumps(value, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    except (ValueError, UnicodeError, RecursionError):
        raise CapabilityError(error) from None
    if len(canonical) > INPUT_LIMIT:
        raise CapabilityError("input too large")
    return canonical


def run_bounded(cmd, fds, timeout, maximum, *, env=None):
    data = bytearray()
    start = time.monotonic()
    try:
        p = subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                             stderr=subprocess.DEVNULL, env={} if env is None else env, start_new_session=True,
                             pass_fds=fds, close_fds=True)
    except OSError:
        raise CapabilityError("sandbox launcher unavailable") from None
    try:
        with p.stdout, selectors.DefaultSelector() as sel:
            sel.register(p.stdout, selectors.EVENT_READ)
            while True:
                remaining = timeout - (time.monotonic() - start)
                if remaining <= 0 or not sel.select(remaining):
                    raise CapabilityError("execution timed out")
                chunk = os.read(p.stdout.fileno(), min(8192, maximum + 1 - len(data)))
                if not chunk:
                    break
                data.extend(chunk)
                if len(data) > maximum:
                    raise CapabilityError("result too large", size=len(data))
        try:
            status = p.wait(timeout=max(0, timeout - (time.monotonic() - start)))
        except subprocess.TimeoutExpired:
            raise CapabilityError("execution timed out") from None
        if status != 0:
            if status == 74:
                raise CapabilityError("scratch storage limit reached", status)
            if status == 66:
                raise CapabilityError("snapshot digest mismatch", status)
            if status == 65:
                raise CapabilityError("capability handler failed", status)
            reason = {78: "network isolation verification failed",
                      79: "environment isolation verification failed",
                      80: "scratch isolation verification failed"}.get(
                          status, "sandbox setup or execution unavailable")
            raise CapabilityError(reason, status)
        return bytes(data)
    except BaseException as error:
        # PID namespace + die-with-parent also cover descendants that leave the group.
        with contextlib.suppress(ProcessLookupError):
            os.killpg(p.pid, signal.SIGKILL)
        p.wait()
        if isinstance(error, CapabilityError) and error.exit_code is None:
            error.exit_code = p.returncode
        raise


def check_launcher():
    """Diagnose missing features; only the execution probe can approve isolation."""
    for binary in (UNSHARE, BWRAP, RUNTIME_PYTHON):
        if not os.path.isfile(binary) or not os.access(binary, os.X_OK):
            raise CapabilityError("sandbox executable unavailable: " + binary)
    try:
        help_text = run_bounded([BWRAP, "--help"], (), 3, 65536)
    except CapabilityError as error:
        raise CapabilityError("cannot inspect bwrap options", error.exit_code) from None
    advertised = set(re.findall(rb"^[ \t]+(--[a-z][a-z0-9-]*)(?=[ \t]|$)", help_text, re.M))
    missing = [option.decode("ascii") for option in BWRAP_REQUIRED_OPTIONS if option not in advertised]
    if missing:
        raise CapabilityError("bwrap missing required options: " + ", ".join(missing))


def run(capability, raw, limit, probe=False):
    """Both probe and work use identical namespaces, mounts, launcher and input path."""
    if sys.platform != "linux" or not hasattr(os, "memfd_create"):
        raise CapabilityError("Linux namespace sandbox unavailable")
    if probe:
        check_launcher()
    source = pathlib.Path(__file__).with_name(capability.handler)
    fds = []
    try:
        for blob in (source.read_bytes(), raw):
            fd = os.memfd_create("hermes-capability", os.MFD_CLOEXEC)
            fds.append(fd)
            with os.fdopen(os.dup(fd), "wb") as stream:
                stream.write(blob)
            os.lseek(fd, 0, os.SEEK_SET)
        host_net = str(os.stat("/proc/self/ns/net").st_ino)
        cmd = [UNSHARE, "--user", "--map-root-user", "-n", "--",
               BWRAP, "--unshare-user", "--disable-userns", "--unshare-pid",
               "--unshare-ipc", "--unshare-uts", "--die-with-parent", "--cap-drop", "ALL",
               "--ro-bind", "/usr/lib", "/usr/lib", "--ro-bind", "/lib", "/lib",
               "--ro-bind-try", "/lib64", "/lib64",
               "--ro-bind", RUNTIME_PYTHON, RUNTIME_PYTHON, "--proc", "/proc", "--remount-ro", "/proc",
               "--size", str(capability.scratch_bytes), "--perms", "0700", "--tmpfs",
               capability.writable_dir, "--ro-bind-data", str(fds[0]), "/handler.py",
               "--dir", "/inputs", "--ro-bind-data", str(fds[1]), "/inputs/" + capability.input_file,
               "--remount-ro", "/", "--chdir", capability.writable_dir, "--clearenv", "--",
               RUNTIME_PYTHON, "-I", "-S", "-B", "/handler.py", host_net,
               str(capability.scratch_bytes), "probe" if probe else "summary"]
        output = run_bounded(cmd, tuple(fds), capability.timeout, limit)
    except OSError:
        raise CapabilityError("sandbox runtime files unavailable") from None
    finally:
        for fd in fds:
            os.close(fd)
    try:
        value = json.loads(output)
    except (ValueError, UnicodeError, RecursionError):
        raise CapabilityError("invalid capability output", 0) from None
    if not validate(value, capability.output_schema) or (
            capability.name == REPORT.name and value["total"] != sum(value[k] for k in STATUSES)):
        raise CapabilityError("invalid capability output", 0)
    return value
