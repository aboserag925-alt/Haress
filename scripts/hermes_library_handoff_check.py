"""Loopback-only test of a forced-command gateway; not a deployed export route."""
import hashlib
import json
import os
import pathlib
import pwd
import shlex
import socket
import sqlite3
import subprocess
import sys
import time

FORCED_GATE = """
import hashlib, hmac, json, os, pathlib, re, sqlite3, sys

def deny():
    print("review unavailable", file=sys.stderr)
    raise SystemExit(1)

root = pathlib.Path(sys.argv[1])
actor = sys.argv[2]  # Configured by the authenticated key's forced command, not by the client.
m = re.fullmatch(r"review-export ([0-9a-f]{32}) ([1-9][0-9]{0,8})", os.environ.get("SSH_ORIGINAL_COMMAND", ""))
if actor != "omaar" or m is None:
    deny()
jid, attempt = m[1], int(m[2])
meta = json.loads((root / "trusted-handoff.json").read_text())
if jid != meta["id"] or attempt != meta["attempt"]:
    deny()
with sqlite3.connect((root / "staging.sqlite").as_uri() + "?mode=ro", uri=True) as db:
    row = db.execute("SELECT kind,worker,state,attempts,result FROM jobs WHERE id=?", (jid,)).fetchone()
if row is None or row[:4] != ("library-review", "capability", "done", attempt):
    deny()
receipt = json.loads(row[4])
if receipt.get("ok") is not True or receipt.get("artifact") != jid + ".json":
    deny()
result = json.loads((root / "artifacts" / (jid + ".json")).read_text())
if result.get("ok") is not True or result.get("quality") != "PASS" or result.get("sha256") != meta["snapshot_sha256"]:
    deny()
with (root / "authorized-package.json").open("rb") as file:
    package = file.read(256 * 1024 + 1)
if len(package) > 256 * 1024 or not hmac.compare_digest(hashlib.sha256(package).hexdigest(), meta["package_sha256"]):
    deny()
sys.stdout.buffer.write(package)
"""


def exercise(root, staged, captured, run_worker):
    sshdir = root / "loopback-ssh"
    sshdir.mkdir(mode=0o700)
    gate = sshdir / "gate.py"
    gate.write_text(FORCED_GATE)
    for name in ("host", "omaar", "other", "unknown"):
        subprocess.run(["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", str(sshdir / name)],
                       check=True, timeout=5)
    data = json.dumps(captured.legacy_document(staged), ensure_ascii=True).encode()
    package = root / "authorized-package.json"
    package.write_bytes(data)
    package.chmod(0o600)
    meta = root / "trusted-handoff.json"
    meta.write_text(json.dumps({"id": staged, "attempt": 1, "snapshot_sha256": json.loads(captured.packet)["sha256"],
                                "package_sha256": hashlib.sha256(data).hexdigest()}))
    meta.chmod(0o600)
    with (sshdir / "authorized_keys").open("w") as keys:
        for name in ("omaar", "other"):
            command = shlex.join([sys.executable, "-I", "-B", str(gate), str(root), name])
            keys.write(f'restrict,command="{command}" ' + (sshdir / (name + ".pub")).read_text())
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    known = sshdir / "known_hosts"
    known.write_text(f"[127.0.0.1]:{port} " + " ".join((sshdir / "host.pub").read_text().split()[:2]) + "\n")
    config = sshdir / "config"
    config.write_text(f"""Port {port}
ListenAddress 127.0.0.1
HostKey {sshdir}/host
AuthorizedKeysFile {sshdir}/authorized_keys
StrictModes no
PasswordAuthentication no
KbdInteractiveAuthentication no
UsePAM no
PidFile {sshdir}/sshd.pid
""")
    def ssh(key, request, expected):
        process = subprocess.run(["ssh", "-F", "/dev/null", "-p", str(port), "-i", str(sshdir / key),
                                  "-o", "IdentitiesOnly=yes", "-o", "BatchMode=yes", "-o", "ConnectTimeout=3",
                                  "-o", f"UserKnownHostsFile={known}", "-o", "StrictHostKeyChecking=yes",
                                  pwd.getpwuid(os.geteuid()).pw_name + "@127.0.0.1", request],
                                 capture_output=True, timeout=8)
        if expected:
            assert process.returncode == 0 and process.stdout == data, process.stderr
        else:
            assert process.returncode != 0 and not process.stdout, process.stderr
        return process.stderr
    with (sshdir / "server.log").open("wb") as log:
        daemon = subprocess.Popen(["/usr/sbin/sshd", "-D", "-e", "-f", str(config)],
                                  stdout=log, stderr=log)
        try:
            for _ in range(30):
                assert daemon.poll() is None, (sshdir / "server.log").read_text()
                try:
                    with socket.create_connection(("127.0.0.1", port), timeout=0.1):
                        break
                except OSError:
                    time.sleep(0.05)
            request = f"review-export {staged} 1"
            assert b"review unavailable" in ssh("omaar", request, False)  # Pending job.
            receipt = run_worker()
            ssh("omaar", request, True)
            assert b"review unavailable" in ssh("other", request, False)  # Authenticated, not assigned.
            ssh("unknown", request, False)
            ssh("omaar", f"review-export {staged} 2", False)
            ssh("omaar", "review-export " + "0" * 32 + " 1", False)
            ssh("omaar", request + " extra", False)
            package.write_bytes(data + b" ")
            ssh("omaar", request, False)
            package.write_bytes(data)
            with sqlite3.connect(root / "staging.sqlite") as db:
                db.execute("UPDATE jobs SET attempts=2 WHERE id=?", (staged,))
            ssh("omaar", request, False)
            print("Loopback SSH: exact delivery + 8 fail-closed cases (temporary identities only).")
            return receipt
        finally:
            daemon.terminate()
            try:
                daemon.wait(timeout=3)
            except subprocess.TimeoutExpired:
                daemon.kill()
                daemon.wait()
