"""Read-only migration check: run legacy reference copies only against a synthetic repository."""
import hashlib
import json
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile
from unittest.mock import patch

from hermes_library_capture import capture_review

SCRIPTS = pathlib.Path(__file__).resolve().parent


def compare(legacy_package_path, legacy_gate_path, *options):
    with tempfile.TemporaryDirectory(prefix="haress-review-parity-") as tmp:
        root = pathlib.Path(tmp)
        repo = root / "haress-real-fix"
        repo.mkdir()
        v3 = repo / "app/v3"
        v3.mkdir(parents=True)
        worker = root / "worker"
        worker.mkdir()
        for p in SCRIPTS.glob("*.py"):
            if p.name in {"center-worker.py", "hermes_capabilities.py", "hermes_report_summary.py",
                          "hermes_library_capture.py", "hermes_library_snapshot.py", "hermes_library_stage_export.py"}:
                shutil.copyfile(p, worker / p.name)

        def git(*args):
            return subprocess.check_output(
                ["git", "-C", str(repo), "-c", "user.name=Fixture",
                 "-c", "user.email=fixture@example.invalid", *args], timeout=10)

        git("init", "-q", "-b", "lab/hermes-real-fix")
        for name in ("library-media", "library-youtube", "library-videos", "audio-inline", "audio-preview"):
            (v3 / (name + ".test.js")).write_text("require('node:test')('fixture',()=>{});\n")
        source = v3 / "library-media.js"
        source.write_text("module.exports = 1;\n")
        git("add", ".")
        git("commit", "-qm", "synthetic base")
        base = git("rev-parse", "HEAD").decode().strip()
        source.write_text("// تجربة للأسطر العربية\nmodule.exports = 2;\n")
        for upstream, name in [(legacy_package_path, "review_package.py"), (legacy_gate_path, "haress_quality_gate.py")]:
            content = pathlib.Path(upstream).read_text()
            assert content.count("5724156") == 1
            (worker / name).write_text(content.replace("5724156", base[:7]))
        env = {k: v for k, v in os.environ.items() if not k.startswith("HERMES_")}
        env.update(HOME=str(root), HERMES_REVIEW_REPO=str(repo),
                   HERMES_REVIEW_GATE=str(worker / "haress_quality_gate.py"),
                   HERMES_REVIEW_BASE=base, HERMES_ARTIFACTS=str(root / "artifacts"),
                   HERMES_DB=str(root / "legacy.sqlite"))
        def command(*args, ok=True):
            p = subprocess.run([sys.executable, "-B", str(worker / "center-worker.py"), *args],
                               env=env, cwd=worker, capture_output=True, timeout=85)
            assert (p.returncode == 0) == ok, p.stderr
            return json.loads(p.stdout) if p.stdout.strip() else None

        legacy_id = command("submit", "library-review")["id"]
        assert command("review-export", legacy_id, ok=False) is None
        assert command("claim", "omaar")["id"] == legacy_id
        original = command("review-export", legacy_id)
        with patch.dict(os.environ, env, clear=True):
            captured = capture_review()
        candidate = captured.legacy_document(legacy_id)
        assert candidate == original, sorted(k for k in set(candidate) | set(original) if candidate.get(k) != original.get(k))
        packet = json.loads(captured.packet)
        document = json.loads(packet["snapshot"])
        assert hashlib.sha256(document["diff"].encode()).hexdigest() == original["diff_sha256"]
        print("Exact legacy JSON field parity: " + ", ".join(sorted(candidate)))
        assert command("claim", "seragg") is None
        stage = root / "review-stage"
        stage.mkdir(mode=0o700)
        env.update(HERMES_REVIEW_STAGE_DIR=str(stage), HERMES_DB=str(stage / "jobs.sqlite3"),
                   HERMES_ARTIFACTS=str(stage / "artifacts"))
        assert command("submit-library-snapshot", ok=False) is None
        assert not (stage / "jobs.sqlite3").exists()
        (stage / ".hermes-library-review-stage-v1").write_text("staging\n")
        env["HERMES_DB"] = str(root / "foreign.sqlite")
        assert command("submit-library-snapshot", ok=False) is None
        assert not (root / "foreign.sqlite").exists()
        env["HERMES_DB"] = str(stage / "jobs.sqlite3")
        print("Stage marker and separate queue guards: PASS.")
        staged = command("submit-library-snapshot")["id"]
        assert command("review-export", staged, ok=False) is None
        repo.rename(root / "repo-not-visible-at-original-path")
        if "--loopback-ssh" in options:
            from hermes_library_handoff_check import exercise
            receipt = exercise(root, stage, worker / "hermes_library_stage_export.py", staged, captured, lambda: command("run-capability"))
        else:
            receipt = command("run-capability")
        assert receipt["job_ok"] and receipt["id"] == staged
        result = json.loads((stage / "artifacts" / (staged + ".json")).read_text())
        assert result["sha256"] == packet["sha256"] and result["quality"] == "PASS"
        assert "files" not in result and "diff" not in result
        print("Same captured digest passed real sandbox; legacy export guard unchanged.")


if __name__ == "__main__":
    compare(*sys.argv[1:])
