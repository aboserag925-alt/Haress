"""Portable policy tests; opt into the real Linux integration with --real-sandbox."""
import dataclasses
import hashlib
import json
import os
import pathlib
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest

import hermes_capabilities as capabilities
from hermes_report_summary import read_relative

HERE = pathlib.Path(__file__).resolve().parent
REAL = "--real-sandbox" in sys.argv
if REAL:
    sys.argv.remove("--real-sandbox")


class Queue:
    def __init__(self, root):
        self.root = root
        self.db = root / "isolated.sqlite3"
        self.art = root / "artifacts"
        for name in ("center-worker.py", "hermes_capabilities.py", "hermes_report_summary.py", "hermes_library_snapshot.py", "hermes_library_capture.py", "hermes_library_stage_export.py"):
            shutil.copyfile(HERE / name, root / name)
        (root / "review_package.py").write_text("def capture(kind, jid): pass\ndef load(jid): return {}\n")

    def command(self, *args, data=b"", overrides=None, inject=""):
        env = {**os.environ}
        for key in tuple(env):
            if key.startswith("HERMES_"):
                del env[key]
        env.update(HERMES_DB=str(self.db), HERMES_ARTIFACTS=str(self.art), SENTINEL_SECRET="do-not-inherit")
        env.update(overrides or {})
        source = ["-c", "import runpy,sys; sys.path.insert(0,'.'); " + inject +
                  "; sys.argv=['center-worker.py']+sys.argv[1:]; runpy.run_path('center-worker.py',run_name='__main__')"]
        if not inject:
            source = ["center-worker.py"]
        return subprocess.run([sys.executable, "-B", *source, *args], cwd=self.root, env=env,
                              input=data, capture_output=True, timeout=25)

    def submit(self, cases):
        p = self.command("submit", "report-summary", data=json.dumps({"tests": cases}).encode())
        assert p.returncode == 0, p.stderr
        return json.loads(p.stdout)["id"]

    def rows(self):
        p = self.command("status")
        assert p.returncode == 0, p.stderr
        return json.loads(p.stdout)

    def sql(self, statement, parameters=()):
        connection = sqlite3.connect(self.db)
        try:
            connection.execute(statement, parameters)
            connection.commit()
        finally:
            connection.close()


GOOD = ('import hermes_capabilities as cap; cap.run=lambda capability, raw, limit, probe=False: '
        'cap.probe_case(capability)[1]')
OVER = ('import hermes_capabilities as cap; '
        'cap.run=lambda capability,raw,limit,probe=False: '
        'cap.probe_case(capability)[1] if probe else '
        '(_ for _ in ()).throw(cap.CapabilityError("result too large",-9,limit+1))')
BAD_ISOLATION = ('import hermes_capabilities as cap; cap.run=lambda *a,**kw: '
                 '(_ for _ in ()).throw(cap.CapabilityError("network isolation verification failed"))')


class CapabilityTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.q = Queue(pathlib.Path(self.temp.name))

    def test_registry_requires_explicit_metadata(self):
        capabilities.validate_registry()
        for field, value in (("idempotent", None), ("timeout", 0), ("result_bytes", 0),
                             ("network", True), ("input_schema", None), ("output_schema", None),
                             ("handler", None), ("input_file", "../escape"), ("scratch_bytes", 0)):
            with self.subTest(field=field), self.assertRaises(ValueError):
                capabilities.validate_registry({"report-summary": dataclasses.replace(
                    capabilities.REPORT, **{field: value})})

    def test_invalid_input_unknown_submit_and_library_compatibility(self):
        unknown = self.q.command("submit", "unknown")
        self.assertEqual(unknown.returncode, 2)
        self.assertEqual(json.loads(unknown.stderr)["error"], "unknown task type")
        self.assertFalse(self.q.db.exists())
        invalid = self.q.command("submit", "report-summary", data=b'{"tests":["unknown"]}')
        self.assertEqual(invalid.returncode, 2)
        self.assertFalse(self.q.db.exists())
        legacy = self.q.command("submit", "library-review")
        self.assertEqual(legacy.returncode, 0, legacy.stderr)
        self.assertEqual(self.q.rows()[0]["kind"], "library-review")

    def insert_snapshot(self, raw):
        self.q.rows()
        jid = os.urandom(16).hex()
        self.q.sql("INSERT INTO jobs(id,kind,worker,state,input) VALUES(?,'library-review','capability','queued',?)",
                   (jid, raw.decode()))
        return jid

    def test_review_rejects_supplied_snapshot_without_trusted_configuration(self):
        raw, _ = capabilities.probe_case(capabilities.LIBRARY)
        p = self.q.command("submit-library-snapshot", data=raw)
        self.assertEqual(p.returncode, 2)
        self.assertIn(b"staging directory must be absolute", p.stderr)
        self.assertFalse(self.q.db.exists())

    def test_staged_library_review_is_not_requeued(self):
        raw, _ = capabilities.probe_case(capabilities.LIBRARY)
        jid = self.insert_snapshot(raw)
        self.q.sql("UPDATE jobs SET state='running', attempts=1, claimed_at='2000-01-01' WHERE id=?", (jid,))
        p = self.q.command("requeue", jid)
        self.assertNotEqual(p.returncode, 0)
        self.assertIn(b"requeue refused", p.stderr + p.stdout)
        self.assertEqual(self.q.rows()[0]["attempts"], 1)
        self.assertEqual(self.q.rows()[0]["state"], "running")

    @unittest.skipUnless(REAL, "Requires explicit real Linux sandbox test")
    def test_real_review_snapshot_handoff_and_digest_rejection(self):
        repo = self.q.root / "fixture-git"
        repo.mkdir()
        def git(*args):
            return subprocess.check_output(
                ["git", "-C", str(repo), "-c", "user.name=Fixture",
                 "-c", "user.email=fixture@example.invalid", *args], timeout=5)
        git("init", "-q")
        (repo / "book.txt").write_text("old\n")
        git("add", "book.txt")
        git("commit", "-qm", "fixture base")
        base = git("rev-parse", "HEAD").decode().strip()
        (repo / "book.txt").write_text("new\n")
        git("commit", "-qam", "fixture head")
        head = git("rev-parse", "HEAD").decode().strip()
        patch = git("diff", "--no-ext-diff", "--no-textconv", base, head, "--")
        snapshot = json.dumps({"base": base, "head": head, "diff": patch.decode(), "quality": "PASS"})
        digest = hashlib.sha256(snapshot.encode()).hexdigest()
        shutil.rmtree(repo)
        for expected, sha in (("done", digest), ("failed", "0" * 64)):
            raw = json.dumps({"snapshot": snapshot, "sha256": sha}).encode()
            jid = self.insert_snapshot(raw)
            p = self.q.command("run-capability")
            self.assertEqual(p.returncode, 0, p.stderr)
            row = next(r for r in self.q.rows() if r["id"] == jid)
            self.assertEqual(row["state"], expected)
            artifact = self.q.art / (jid + ".json")
            if expected == "done":
                self.assertEqual(json.loads(artifact.read_text()),
                    {"ok": True, "base": base, "head": head, "sha256": digest, "diff_bytes": len(patch), "quality": "PASS"})
            else:
                self.assertIn("snapshot digest mismatch", row["result"])
                self.assertFalse(artifact.exists())

    def test_known_and_job_metadata(self):
        jid = self.q.submit(["passed"])
        result = self.q.command("run-capability", inject=GOOD)
        self.assertEqual(result.returncode, 0, result.stderr)
        row = self.q.rows()[0]
        self.assertEqual((row["id"], row["kind"], row["state"], row["attempts"], row["exit_code"]),
                         (jid, "report-summary", "done", 1, 0))
        self.assertIsInstance(row["duration_ms"], int)
        self.assertEqual(json.loads((self.q.art / (jid + ".json")).read_text())["passed"], 1)

    def test_preexisting_unknown_is_failed_without_dispatch_or_traceback(self):
        self.q.rows()
        jid = "a" * 32
        self.q.sql("INSERT INTO jobs(id,kind,worker,state) VALUES(?, 'bad-old-kind','capability','queued')", (jid,))
        probe_only = GOOD + " if probe else (_ for _ in ()).throw(AssertionError('must not dispatch'))"
        p = self.q.command("run-capability", inject=probe_only)
        self.assertEqual(p.returncode, 0, p.stderr)
        row = self.q.rows()[0]
        self.assertEqual(row["state"], "failed")
        self.assertIsNone(row["exit_code"])
        self.assertEqual(json.loads(row["result"])["error"], "unknown task type")
        self.assertNotIn(b"Traceback", p.stderr)

    def test_over_result_cap_yields_failed_without_artifact(self):
        jid = self.q.submit(["passed"])
        p = self.q.command("run-capability", inject=OVER)
        self.assertEqual(p.returncode, 0, p.stderr)
        row = self.q.rows()[0]
        result = json.loads(row["result"])
        self.assertEqual((row["state"], row["exit_code"], result["error"]), ("failed", -9, "result too large"))
        self.assertFalse((self.q.art / (jid + ".json")).exists())

    def test_probe_failure_exits_config_and_does_not_change_any_job(self):
        self.q.submit(["passed"])
        before = self.q.rows()
        result = self.q.command("serve-capabilities", inject=BAD_ISOLATION)
        self.assertEqual(result.returncode, 78)
        self.assertEqual(json.loads(result.stderr)["event"], "ISOLATION_UNAVAILABLE")
        self.assertIn(b"network isolation verification failed", result.stderr)
        self.assertEqual(self.q.rows(), before)

    @unittest.skipUnless(sys.platform == "linux", "Linux namespace policy")
    def test_old_bwrap_names_missing_options_and_leaves_queue_untouched(self):
        self.q.submit(["passed"])
        before = self.q.db.read_bytes()
        fake = r"""
import hermes_capabilities as cap
cap.UNSHARE = cap.BWRAP = cap.RUNTIME_PYTHON = __import__("sys").executable
def old_help(cmd, fds, timeout, limit):
    assert cmd == [cap.BWRAP, "--help"]
    return b"Usage: bwrap\n    --size-extra BYTES\n    --ro-bind-data FD DEST\n    --remount-ro DEST\n"
cap.run_bounded = old_help
"""
        result = self.q.command("serve-capabilities", inject="exec(" + repr(fake) + ")")
        self.assertEqual(result.returncode, 78)
        self.assertEqual(json.loads(result.stderr), {"event": "ISOLATION_UNAVAILABLE",
            "reason": "bwrap missing required options: --size, --disable-userns"})
        self.assertEqual(self.q.db.read_bytes(), before)
        self.assertEqual(self.q.rows()[0]["attempts"], 0)
        self.assertFalse(self.q.art.exists())

    def test_non_idempotent_capability_requeue_refuses_before_mutating(self):
        jid = self.q.submit(["passed"])
        self.q.sql("UPDATE jobs SET state='running',attempts=1,claimed_at='2000-01-01' WHERE id=?", (jid,))
        before = self.q.rows()
        p = self.q.command("requeue", jid, inject="import dataclasses; import hermes_capabilities as cap; "
                           "cap.REGISTRY['report-summary']=dataclasses.replace(cap.REPORT,idempotent=False)")
        self.assertNotEqual(p.returncode, 0)
        self.assertIn(b"not idempotent", p.stderr)
        self.assertEqual(self.q.rows(), before)

    @unittest.skipUnless(sys.platform == "linux", "Linux dirfd and process-group primitives")
    def test_relative_open_refuses_symlinks_traversal_and_nonregular_files(self):
        root = self.q.root / "input"
        root.mkdir()
        (root / "regular").write_text("ok")
        self.assertEqual(read_relative(root, "regular"), b"ok")
        (root / "link").symlink_to("/etc")
        (root / "filelink").symlink_to(root / "regular")
        os.mkfifo(root / "fifo")
        for path in ("../x", "/etc/passwd", "link/passwd", "filelink", "fifo"):
            with self.subTest(path=path), self.assertRaises((ValueError, OSError)):
                read_relative(root, path)

    @unittest.skipUnless(sys.platform == "linux", "Linux bounded subprocess test")
    def test_streaming_cap_and_timeout_stop_the_process(self):
        for code, limit, timeout, message in (
            ("import os; os.write(1,b'x'*65536)", 256, 3, "result too large"),
            ("import time; time.sleep(5)", 256, 0.12, "execution timed out"),
        ):
            with self.subTest(message=message), self.assertRaisesRegex(capabilities.CapabilityError, message):
                capabilities.run_bounded([sys.executable, "-c", code], (), timeout, limit)

    @unittest.skipUnless(sys.platform == "linux", "Linux process group")
    def test_timeout_kills_child_process_group(self):
        marker = self.q.root / "should-not-exist"
        code = ("import os,time,pathlib; pid=os.fork(); "
                "time.sleep(2); pathlib.Path(" + repr(str(marker)) + ").write_text('escaped')")
        with self.assertRaisesRegex(capabilities.CapabilityError, "execution timed out"):
            capabilities.run_bounded([sys.executable, "-c", code], (), 0.2, 256)
        time.sleep(2)
        self.assertFalse(marker.exists())

    def test_external_finish_cannot_bypass_capability_runner(self):
        jid = self.q.submit(["passed"])
        self.q.sql("UPDATE jobs SET state='running', attempts=1 WHERE id=?", (jid,))
        p = self.q.command("finish", "capability", jid, "1", data=b'{"ok":true}')
        self.assertNotEqual(p.returncode, 0)
        self.assertIn(b"isolated runner", p.stderr)
        self.assertEqual(self.q.rows()[0]["state"], "running")
        self.assertFalse(self.q.art.exists())

    def test_stale_finish_is_ignored_and_same_loop_services_next_job(self):
        stale = self.q.submit(["failed"])
        next_job = self.q.submit(["passed"])
        self.q.sql("UPDATE jobs SET created='2000-01-01' WHERE id=?", (stale,))
        injected = """
import os, sqlite3, time
import hermes_capabilities as cap

def run(capability, raw, limit, probe=False):
    value = cap.probe_case(capability)[1]
    if not probe and b"failed" in raw:
        # Model a concurrent new claim replacing this running attempt.
        with sqlite3.connect(os.environ["HERMES_DB"]) as db:
            db.execute("UPDATE jobs SET attempts=2 WHERE id=?", (STALE_ID,))
    return value

def stop_after_empty_queue(seconds):
    raise SystemExit(0)

cap.run = run
time.sleep = stop_after_empty_queue
""".replace("STALE_ID", repr(stale))
        p = self.q.command("serve-capabilities", inject="exec(" + repr(injected) + ")")
        self.assertEqual(p.returncode, 0, p.stderr)
        received = [json.loads(line) for line in p.stdout.splitlines()]
        self.assertEqual([q["id"] for q in received], [stale, next_job])
        self.assertTrue(received[0]["discarded"])
        self.assertTrue(received[1]["job_ok"])
        event = json.loads(p.stderr)
        self.assertEqual(event, {"event": "STALE_ATTEMPT_IGNORED", "id": stale, "attempt": 1})
        rows = {r["id"]: r for r in self.q.rows()}
        self.assertEqual((rows[stale]["state"], rows[stale]["attempts"]), ("running", 2))
        self.assertIsNone(rows[stale]["result"])
        self.assertFalse((self.q.art / (stale + ".json")).exists())
        self.assertEqual(rows[next_job]["state"], "done")
        self.assertTrue((self.q.art / (next_job + ".json")).is_file())

    @unittest.skipUnless(REAL, "Requires explicit real Linux sandbox test")
    def test_real_namespaces_normal_and_streaming_oversize(self):
        jid = self.q.submit(["passed", "failed", "skipped", "passed"])
        p = self.q.command("run-capability")
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertEqual(self.q.rows()[0]["state"], "done")
        self.assertEqual(json.loads((self.q.art / (jid + ".json")).read_text()),
                         {"ok": True, "total": 4, "passed": 2, "failed": 1, "skipped": 1})
        large = self.q.submit(["passed"] * 4096)
        p = self.q.command("run-capability", overrides={"HERMES_MAX_RESULT_BYTES": "49"})
        self.assertEqual(p.returncode, 0, p.stderr)
        row = next(r for r in self.q.rows() if r["id"] == large)
        self.assertEqual(row["state"], "failed")
        self.assertEqual(json.loads(row["result"])["error"], "result too large")
        self.assertFalse((self.q.art / (large + ".json")).exists())


if __name__ == "__main__":
    unittest.main()
