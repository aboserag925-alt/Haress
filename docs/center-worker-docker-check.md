# Center worker in Docker Compose: HERMES_DB patch, overlay and check steps

Written against `fix/center-worker-requeue` at 33cb72a. Nothing in this document has been run
against Docker, because no Docker or Docker Compose is installed in the environment where this
was prepared, and seragg was not reachable from it. Every command below is written for you to
run on the machine that has Compose. What was actually run is listed at the end.

## 1. What changed in the worker

`scripts/center-worker.py` line 3 was the only line that had to change:

    -DB = ROOT / "jobs.sqlite3"
    +DB = pathlib.Path(os.environ.get("HERMES_DB") or (ROOT / "jobs.sqlite3"))

This mirrors the line directly under it, which already reads `HERMES_ARTIFACTS` the same way.
Consequences:

- `HERMES_DB` unset, or set to an empty string, keeps the old path: `jobs.sqlite3` next to the
  script. A machine that does not set the variable behaves exactly as it does today.
- `HERMES_DB=/some/dir/jobs.sqlite3` moves the queue file, and only the queue file. The
  artifacts directory keeps following `HERMES_ARTIFACTS`.
- The directory the variable points at must already exist and be writable. SQLite creates its
  journal next to the database file, so it needs write access to the directory, not just the file.
- `review_package.py` is still resolved next to the script, so mounting the scripts directory
  read-only is fine for `submit`, `claim`, `finish`, `status`, `artifact` and `requeue`. Only
  `library-review` and `review-export` need that module, and they need it on disk either way.

The patch also pins the new sha256 of the worker in `scripts/hermes-memory.test.mjs` (that test
fails otherwise) and adds one test that the queue file follows `HERMES_DB` and falls back to the
old path when it is empty.

If the attempt-number patch (`center-worker-attempt.patch`, also on 33cb72a) lands as well, the
two do not stack as they are. Measured in both orders on 33cb72a: whichever goes second fails with
`patch failed: scripts/hermes-memory.test.mjs:304`, because both hunks touch the same pinned
digest line. The worker file itself is fine in either order, so the second patch only needs its
digest line re-pinned by hand.

## 2. The Compose overlay

`docker-compose.center-worker.yml` adds one service, `center-worker`. It is an overlay: keep your
existing Compose file and add this one with `-f`. It does not define the web service and does not
replace anything you already have on seragg.

Three values are required and the file refuses to render without them:

    export WORKER_UID=$(id -u) WORKER_GID=$(id -g)
    export HERMES_QUEUE_DIR=/tmp/hermes-test/queue
    export HERMES_ARTIFACTS_DIR=/tmp/hermes-test/artifacts
    mkdir -p "$HERMES_QUEUE_DIR" "$HERMES_ARTIFACTS_DIR"

`HERMES_SCRIPT_DIR` defaults to `./scripts` and is mounted at `/srv/hermes`, read-write, because
the worker writes `worker.log` next to itself. Mount it read-only if you prefer; the memory log
failures are caught and never fail a job.

The container stays up on `sleep infinity` because the worker is a one-shot CLI, so the queue
work happens through `docker compose exec`.

## 3. Before any run: validate the assembled configuration

    docker compose -f docker-compose.yml -f docker-compose.center-worker.yml config --quiet

(or, on a test machine with only the overlay, `docker compose -f docker-compose.center-worker.yml config --quiet`).

It must print nothing and exit 0. If it prints a required-variable error, the three exports above
are missing in that shell. If it prints a YAML or schema error, stop here: the configuration is
wrong and nothing below should be run.

## 4. Prove the host and the container share one database, and that the container can write

    docker compose -f docker-compose.center-worker.yml up -d
    docker compose -f docker-compose.center-worker.yml exec center-worker id
    docker compose -f docker-compose.center-worker.yml exec center-worker \
      python -c "import os,pathlib; [print(p, os.access(p, os.W_OK)) for p in ('/srv/hermes/queue','/srv/hermes/artifacts')]"
    docker compose -f docker-compose.center-worker.yml exec center-worker \
      python -c "import pathlib; pathlib.Path('/srv/hermes/queue/.write-probe').write_text('ok'); pathlib.Path('/srv/hermes/artifacts/.write-probe').write_text('ok'); print('wrote both')"
    ls -l "$HERMES_QUEUE_DIR/.write-probe" "$HERMES_ARTIFACTS_DIR/.write-probe"
    rm -f "$HERMES_QUEUE_DIR/.write-probe" "$HERMES_ARTIFACTS_DIR/.write-probe"

`id` must show the uid/gid you exported. Both paths must print `True`, both probe files must
appear on the host, and they must be owned by that same uid. Then:

    docker compose -f docker-compose.center-worker.yml exec center-worker \
      python -c "import os; print(os.environ['HERMES_DB'], os.environ['HERMES_ARTIFACTS'])"
    docker compose -f docker-compose.center-worker.yml exec center-worker \
      python /srv/hermes/center-worker.py status

`status` must print `[]` on a fresh queue, and after case 1 below the host must be able to read
the same file:

    python3 -c "import sqlite3; print(sqlite3.connect('$HERMES_QUEUE_DIR/jobs.sqlite3').execute('SELECT id,state FROM jobs').fetchall())"

If the host's read shows the rows the container wrote, the two see one database. If the container
reports `attempt to write a readonly database` or `unable to open database file`, the uid mapping
is wrong or the mounted directory is not writable by that uid; fix that before continuing.

## 5. The three cases

Set two shell variables first:

    W="docker compose -f docker-compose.center-worker.yml exec -T center-worker"
    H() { python3 "$HERMES_SCRIPT_DIR/center-worker.py" "$@"; }   # only if the host runs the same worker

Case 1, the host adds a job, the container claims and finishes it, the host sees `done`:

    JOB=$(H submit research-check | python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])')
    $W python /srv/hermes/center-worker.py claim seragg
    echo '{"ok": true, "summary": "case one from the container"}' | \
      $W python /srv/hermes/center-worker.py finish seragg "$JOB"
    H status

Expected: `claim` returns that id with `"state": "running"` and `"attempts": 1`; `finish` returns
a receipt with `"ok": true, "job_ok": true` and an `artifact_path` under `/srv/hermes/artifacts`;
`status` on the host shows the same id with `"state": "done"`, and the artifact file exists in
`$HERMES_ARTIFACTS_DIR` on the host.

If the host does not run the worker at all, submit from inside the container instead and read the
state from the host with sqlite3; the point of the case is that the two sides see one file.

Case 2, a failing job ends `failed`:

    JOB=$(H submit research-check | python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])')
    $W python /srv/hermes/center-worker.py claim seragg
    echo '{"ok": false, "error": "boom"}' | \
      $W python /srv/hermes/center-worker.py finish seragg "$JOB"
    H status

Expected: `"state": "failed"` and the stored result carries `"ok": false`. This is the ordinary
failure path, not the size cap.

Case 3, a result above the cap ends `failed`, not `running`:

    JOB=$(H submit research-check | python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])')
    $W python /srv/hermes/center-worker.py claim seragg
    python3 -c 'import json; print(json.dumps({"ok": True, "summary": "x"*400}))' | \
      $W env HERMES_MAX_RESULT_BYTES=200 python /srv/hermes/center-worker.py finish seragg "$JOB"
    H status

Expected: the receipt is `{"ok": false, "job_ok": false, "error": "result too large", "bytes": ...}`
and the job's state is `failed`, not `running`, and no artifact file is written for that id. If it
stays `running`, the cap path is broken and the job would be invisible to the queue forever.

Note: the cap is read from `HERMES_MAX_RESULT_BYTES` in the process that runs `finish`, so the
`env` in that command is what makes the cap small for that one call. The overlay sets it to the
2 MiB default; the exported value above overrides it for the service, so if you exported
`HERMES_MAX_RESULT_BYTES=200` in the shell, restart the service so the container sees it.

## 6. Do not use `local` in the container

`local` shells out to `systemctl --user is-active hermes-gateway.service`. In a container that
command does not exist, so `local` records `{"ok": false, "error": "..."}` and marks the job
`failed`. That is the existing behaviour and not something this patch changes; use `claim` and
`finish` explicitly in the container.

## 7. What was and was not verified here

Run here, without Docker: the patch applied to a clean worktree at 33cb72a with
`git apply --check` passing, the full suite at 901 tests / 901 pass / 0 fail / 0 skipped (900 on
the branch plus the one new test), and the three cases above simulated with two separate copies of
the worker in two directories sharing one `HERMES_DB` file: case 1 ended `done` with the artifact
written, case 2 ended `failed`, case 3 ended `failed` with `result too large` and no artifact.

Not verified here, and the reason this document exists: `docker compose config --quiet` on the
assembled configuration, that the `python:3.12-slim` image runs this script unchanged, that the
uid mapping really lets the container write the host directories, and that the host and the
container read the same database file under Docker. Also not checked: whether your existing
override on seragg already sets `HERMES_DB` to a path this patch would now actually honour, and
what that path is.

## 8. Is there a Docker Compose environment already?

Short answer: not for the center worker, and not one I can reach.

- The repository's `docker-compose.yml` defines one service, `web`, and the `Dockerfile` builds
  the Node web app. Nothing in the repository runs the Python worker in a container, and
  `.env.example` has no `HERMES_` entries at all.
- `.github/workflows/docker-validation.yml` does have Docker: it builds the web image, runs it,
  and polls `/api/health`. It triggers on `scripts/**`, so it runs for this change, but it never
  starts the worker, so it proves nothing about the queue. `.github/workflows/docker.yml` only
  pushes `ghcr.io/<owner>/ahl-athar:latest` on `main`. GitHub's `ubuntu-latest` runners do have
  Docker and Compose, so the three cases above could be put in a workflow; nothing does that today.
- Before this patch, no code in the repository read `HERMES_DB` at all: the worker honoured
  `HERMES_ARTIFACTS`, `HERMES_MEMORY_DIR`, `HERMES_MEMORY_DB`, `HERMES_MAX_RESULT_BYTES` and
  `HERMES_MAX_ATTEMPTS`, and took the queue path from its own directory. So any `HERMES_DB` your
  override on seragg sets was ignored, and the container would have written `jobs.sqlite3` next to
  the script.
- I could not look at your override on seragg and could not reach that machine, so I cannot say
  what path it sets or whether it sets `HERMES_ARTIFACTS` the same way.
