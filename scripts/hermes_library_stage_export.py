"""Staging-only handoff. Bind the actor in a trusted SSH forced command, not in the request."""
import contextlib
import hashlib
import hmac
import json
import os
import pathlib
import re
import sqlite3
import stat
import sys
import tempfile

# Isolated Python excludes the script directory; load our sibling only from the pinned script path.
if sys.flags.isolated:
    sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from hermes_report_summary import read_relative

MARKER = ".hermes-library-review-stage-v1"
JID = re.compile("[0-9a-f]{32}")
REQUEST = re.compile(r"review-export ([0-9a-f]{32}) ([1-9][0-9]{0,8})")
MAX_PACKAGE = 256 * 1024


class StageError(ValueError):
    pass


def sha(data):
    return hashlib.sha256(data).hexdigest()


def open_stage(path):
    root = pathlib.Path(path)
    if not root.is_absolute() or root.resolve() != root:
        raise StageError("staging directory must be absolute and not a symlink")
    meta = root.lstat()
    if not stat.S_ISDIR(meta.st_mode) or meta.st_uid != os.geteuid() or meta.st_mode & 0o077:
        raise StageError("staging directory must be private")
    if read_relative(str(root), MARKER, 16) != b"staging\n":
        raise StageError("review staging marker missing")
    return root


def save_package(root, jid, captured):
    if not JID.fullmatch(jid):
        raise StageError("invalid job ID")
    pkg = json.dumps(captured.legacy_document(jid), ensure_ascii=True, separators=(",", ":"))
    if len(pkg) > MAX_PACKAGE:
        raise StageError("review package exceeds limit")
    snapshot_sha = json.loads(captured.packet)["sha256"]
    envelope = json.dumps({"attempt": 1, "snapshot_sha256": snapshot_sha,
                           "package_sha256": sha(pkg.encode()), "package": pkg}).encode()
    dest = root / (jid + ".package.json")
    # The sidecar is complete and durable before a matching queue row can become visible.
    fd, name = tempfile.mkstemp(prefix=".review-", dir=root)
    try:
        with os.fdopen(fd, "wb") as output:
            output.write(envelope)
            output.flush()
            os.fsync(output.fileno())
        os.link(name, dest, follow_symlinks=False)
        dfd = os.open(root, os.O_DIRECTORY | os.O_CLOEXEC | os.O_NOFOLLOW)
        try:
            os.fsync(dfd)
        finally:
            os.close(dfd)
    finally:
        os.unlink(name)


def release(root, actor, request):
    m = REQUEST.fullmatch(request)
    if actor != "omaar" or m is None:
        raise StageError("review unavailable")
    jid, attempt = m[1], int(m[2])
    db_path = root / "jobs.sqlite3"
    if not stat.S_ISREG(db_path.lstat().st_mode):
        raise StageError("review unavailable")
    with contextlib.closing(sqlite3.connect(db_path.as_uri() + "?mode=ro", uri=True, timeout=3)) as conn:
        row = conn.execute("SELECT kind,worker,state,attempts,result,input FROM jobs WHERE id=?", (jid,)).fetchone()
    if row is None or row[:4] != ("library-review", "capability", "done", attempt):
        raise StageError("review unavailable")
    receipt, packet = json.loads(row[4]), json.loads(row[5])
    target = jid + ".json"
    if receipt.get("ok") is not True or receipt.get("artifact") != target:
        raise StageError("review unavailable")
    artifact = read_relative(str(root), "artifacts/" + target, 4096)
    result = json.loads(artifact)
    input_sha = sha(packet["snapshot"].encode())
    if (len(artifact) != receipt.get("bytes") or result.get("ok") is not True or
        result.get("quality") != "PASS" or result.get("sha256") != input_sha or packet.get("sha256") != input_sha):
        raise StageError("review unavailable")
    envelope = json.loads(read_relative(str(root), jid + ".package.json", 2 * MAX_PACKAGE + 512))
    pkg = envelope["package"].encode("ascii")
    if (envelope["attempt"] != attempt or envelope["snapshot_sha256"] != input_sha or
        len(pkg) > MAX_PACKAGE or not hmac.compare_digest(sha(pkg), envelope["package_sha256"])):
        raise StageError("review unavailable")
    document = json.loads(pkg)
    if document.get("id") != jid or document.get("kind") != "library-review":
        raise StageError("review unavailable")
    return pkg


def main():
    try:
        stage_path, actor = sys.argv[1:]  # Fixed by the staging key's forced command, both fields.
        pkg = release(open_stage(stage_path), actor, os.environ.get("SSH_ORIGINAL_COMMAND", ""))
    except (OSError, ValueError, TypeError, AttributeError, KeyError, RecursionError, sqlite3.Error):
        print("review unavailable", file=sys.stderr)
        return 1
    sys.stdout.buffer.write(pkg)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
