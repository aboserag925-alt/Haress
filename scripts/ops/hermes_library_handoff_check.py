"""Loopback-only test of a forced-command gateway; not a deployed export route."""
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

def exercise(root, stage, exporter, staged, captured, run_worker):
    sshdir = root / "loopback-ssh"
    sshdir.mkdir(mode=0o700)
    for name in ("host", "omaar", "other", "unknown"):
        subprocess.run(["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", str(sshdir / name)],
                       check=True, timeout=5)
    data = json.dumps(captured.legacy_document(staged), ensure_ascii=True, separators=(",", ":")).encode()
    sidecar = stage / (staged + ".package.json")
    original = sidecar.read_bytes()
    assert sidecar.stat().st_mode & 0o777 == 0o600
    with (sshdir / "authorized_keys").open("w") as keys:
        for name in ("omaar", "other"):
            command = shlex.join([sys.executable, "-I", "-B", str(exporter), str(stage), name])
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
            altered = json.loads(original)
            altered["package"] += " "
            sidecar.write_text(json.dumps(altered))
            ssh("omaar", request, False)
            sidecar.write_bytes(original)
            with sqlite3.connect(stage / "jobs.sqlite3") as db:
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
