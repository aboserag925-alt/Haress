"""Trusted staging-side capture. Never point this gate at untrusted test code."""
import dataclasses
import hashlib
import io
import json
import os
import pathlib
import re
import sys

import hermes_capabilities as caps
from hermes_report_summary import read_relative

REVIEW_FILES = ('app/v3/library-media.js', 'app/v3/library-media.test.js')
PACKAGE_LIMIT = 256 * 1024


class CaptureError(Exception):
    pass


@dataclasses.dataclass(frozen=True)
class CapturedReview:
    packet: bytes
    # JSON bytes make this data immutable even when held across operations.
    package_fields: bytes

    def legacy_document(self, jid):
        if not re.fullmatch("[0-9a-f]{32}", jid):
            raise CaptureError("invalid review job id")
        return {"id": jid, **json.loads(self.package_fields)}


def capture():
    return capture_review().packet


def capture_review():
    repo, gate, base = (os.environ.get(k, "") for k in
                        ("HERMES_REVIEW_REPO", "HERMES_REVIEW_GATE", "HERMES_REVIEW_BASE"))
    if not (pathlib.Path(repo).is_absolute() and pathlib.Path(gate).is_absolute() and
            re.fullmatch("[0-9a-f]{40}", base)):
        raise CaptureError("trusted review configuration missing")
    # Configuration belongs to the trusted submitter. Nothing comes from the job or stdin.
    env = {"PATH": os.environ.get("PATH", os.defpath), "HOME": str(pathlib.Path.home()),
           "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": os.devnull}
    def bounded(cmd, timeout, maximum):
        return caps.run_bounded(cmd, (), timeout, maximum, env=env)
    def git(*args):
        return bounded(["git", "--no-replace-objects", "-C", repo, *args], 10, caps.INPUT_LIMIT)
    def snapshot():
        if git("rev-parse", "HEAD").decode().strip() != base:
            raise CaptureError("review base does not match")
        changed = git("diff", "--name-only", "-z", "HEAD", "--")
        files = sorted(p.decode() for p in changed.split(b"\0") if p)
        if not files or git("ls-files", "--others", "--exclude-standard", "-z"):
            raise CaptureError("review requires tracked changes only")
        if not set(files).issubset(REVIEW_FILES):
            raise CaptureError("review has files outside the library profile")
        branch = git("branch", "--show-current").decode().strip()
        contents = {name: io.StringIO(read_relative(repo, name, PACKAGE_LIMIT).decode("utf-8"), newline=None).read()
                    for name in REVIEW_FILES}
        return (files, git("diff", "--no-ext-diff", "--no-textconv", "--binary", "HEAD", "--"),
                branch, contents)
    try:
        before = snapshot()
        raw_report = bounded([sys.executable, "-B", gate], 75, 256 * 1024)
        report = json.loads(raw_report.splitlines()[-1])
        if (not isinstance(report, dict) or report.get("status") != "PASS" or
                report.get("base") != base[:7] or type(report.get("test_exit")) is not int or
                report["test_exit"] != 0 or report.get("changed_files") != before[0] or
                report.get("branch") != before[2]):
            raise CaptureError("quality gate did not attest this snapshot")
        if snapshot() != before:
            raise CaptureError("review changed during quality gate")
        document = json.dumps({"base": base, "head": base, "diff": before[1].decode(),
                               "quality": "PASS"}, ensure_ascii=False, separators=(",", ":"))
        packet = json.dumps({"snapshot": document, "sha256": hashlib.sha256(document.encode()).hexdigest()},
                            ensure_ascii=False, separators=(",", ":")).encode()
        validated = caps.parse_input(packet, caps.LIBRARY)
        package = {
            "kind": "library-review",
            "profile": {"branch": before[2], "base": base[:7], "files": list(REVIEW_FILES)},
            "gate": report,
            "files": before[3],
            "sha256": {name: hashlib.sha256(text.encode()).hexdigest() for name, text in before[3].items()},
            "diff_sha256": hashlib.sha256(before[1]).hexdigest(),
        }
        fields = json.dumps(package, ensure_ascii=True, separators=(",", ":")).encode()
        if len(fields) + 40 > PACKAGE_LIMIT:
            raise CaptureError("review package too large")
        return CapturedReview(validated, fields)
    except (caps.CapabilityError, OSError, UnicodeError, ValueError, IndexError) as error:
        raise CaptureError("quality gate or snapshot capture failed") from error
