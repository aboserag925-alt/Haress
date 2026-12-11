# Center worker in Docker Compose: HERMES_DB patch, overlay and check steps

Isolated smoke test only. Section 5 uses the combined requeue, attempt-fencing and
HERMES_DB worker tested on ac76df2. The HERMES_DB-only review branch still has the
older finish interface; use the combined worker in a temporary scripts directory
for these examples, not the deployed worker or its real queue.

## 1. What changed in the worker

`scripts/ops/center-worker.py` line 3 was the only line that had to change:

    -DB = ROOT / "jobs.sqlite3"
    +DB = pathlib.Path(os.environ.get("HERMES_DB") or (ROOT / "jobs.sqlite3"))

This mirrors the line directly under it, which already reads `HERMES_ARTIFACTS` the same way.
Consequences:

- `HERMES_DB` unset, or set to an empty string, keeps the old path: `jobs.sqlite3` next to the
  script. A machine that does not set the variable behaves exactly as it does today.
- `HERMES_DB=/some/dir/jobs.sqlite3` moves the queue file, and only the queue file. The
  artifacts directory keeps following `HERMES_ARTIFACTS`.
- The directory the variable points at must already exist and be writable by both sides, the host
  user and the container user, not only by whoever created it. SQLite creates its journal next to
  the database file, so it needs write access to the directory, not just to the file.
- A relative `HERMES_DB` is resolved from the working directory of the process, not from the
  script's directory. `queue/jobs.sqlite3` therefore means one thing on the host and another
  inside the container, whose working directory is `/srv/hermes`. Use an absolute path.
- `review_package.py` is still resolved next to the script, so mounting the scripts directory
  read-only is fine for `submit`, `claim`, `finish`, `status`, `artifact` and `requeue`. Only
  `library-review` and `review-export` need that module, and they need it on disk either way.

The patch also pins the new sha256 of the worker in `scripts/ops/hermes-memory.test.mjs` (that test
fails otherwise) and adds one test that the queue file follows `HERMES_DB` and falls back to the
old path when it is empty.

## 2. The Compose overlay

`docker-compose.center-worker.yml` adds one service, `center-worker`. It is an overlay: keep your
existing Compose file and add this one with `-f`. It does not define the web service and does not
replace anything you already have on seragg.

Four values are required and the file refuses to render without them; `HERMES_SCRIPT_DIR` has a
default:

    export WORKER_UID=$(id -u) WORKER_GID=$(id -g)
    export HERMES_SCRIPT_DIR=./scripts          # the repo's scripts directory
    export HERMES_QUEUE_DIR=/tmp/hermes-test/queue
    export HERMES_ARTIFACTS_DIR=/tmp/hermes-test/artifacts
    export HERMES_DB="$HERMES_QUEUE_DIR/jobs.sqlite3"
    export HERMES_ARTIFACTS="$HERMES_ARTIFACTS_DIR"
    mkdir -p "$HERMES_QUEUE_DIR" "$HERMES_ARTIFACTS_DIR"

`HERMES_SCRIPT_DIR` defaults to `./scripts` and is mounted at `/srv/hermes`, read-write, because
the worker writes `worker.log` next to itself. It is exported above because the host commands in
section 5 read the worker from the same path. Mount it read-only if you prefer; the memory log
failures are caught and never fail a job.

The shell exports `HERMES_DB` and `HERMES_ARTIFACTS` are for the host worker only.
The overlay explicitly assigns separate container paths under `/srv/hermes`. Without
the host export for `HERMES_DB`, the host writes `jobs.sqlite3` next to its script
and the container opens a different queue file.

Set `CENTER_WORKER_IMAGE` to select a local Python image. If unset or empty,
Compose defaults to `python:3.12-slim`, which was tested on Omaar with Python
3.12.16. To use the alternate image tested on that machine, export
`CENTER_WORKER_IMAGE=hares-crewai:latest` before validating.

The container stays up on `sleep infinity` because the worker is a one-shot CLI, so the queue
work happens through `docker compose exec`.

## 3. Before any run: validate the assembled configuration

    docker compose -f docker-compose.yml -f docker-compose.center-worker.yml config --quiet

(or, on a test machine with only the overlay, `docker compose -f docker-compose.center-worker.yml config --quiet`).

It must print nothing and exit 0. If it prints a required-variable error, the required variables above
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
    CLAIM=$($W python /srv/hermes/center-worker.py claim seragg)
    ATTEMPT=$(printf '%s\n' "$CLAIM" | python3 -c 'import json,sys; print(json.load(sys.stdin)["attempts"])')
    echo '{"ok": true, "summary": "case one from the container"}' | \
      $W python /srv/hermes/center-worker.py finish seragg "$JOB" "$ATTEMPT"
    H status

Expected: `claim` returns that id with `"state": "running"` and `"attempts": 1`; `finish` returns
a receipt with `"ok": true, "job_ok": true` and an `artifact_path` under `/srv/hermes/artifacts`;
`status` on the host shows the same id with `"state": "done"`, and the artifact file exists in
`$HERMES_ARTIFACTS_DIR` on the host.

If the host does not run the worker at all, submit from inside the container instead and read the
state from the host with sqlite3; the point of the case is that the two sides see one file.

Case 2, a failing job ends `failed`:

    JOB=$(H submit research-check | python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])')
    CLAIM=$($W python /srv/hermes/center-worker.py claim seragg)
    ATTEMPT=$(printf '%s\n' "$CLAIM" | python3 -c 'import json,sys; print(json.load(sys.stdin)["attempts"])')
    echo '{"ok": false, "error": "boom"}' | \
      $W python /srv/hermes/center-worker.py finish seragg "$JOB" "$ATTEMPT"
    H status

Expected: `"state": "failed"` and the stored result carries `"ok": false`. This is the ordinary
failure path, not the size cap.

Case 3, a result above the cap ends `failed`, not `running`:

    JOB=$(H submit research-check | python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])')
    CLAIM=$($W python /srv/hermes/center-worker.py claim seragg)
    ATTEMPT=$(printf '%s\n' "$CLAIM" | python3 -c 'import json,sys; print(json.load(sys.stdin)["attempts"])')
    python3 -c 'import json; print(json.dumps({"ok": True, "summary": "x"*400}))' | \
      $W env HERMES_MAX_RESULT_BYTES=200 python /srv/hermes/center-worker.py finish seragg "$JOB" "$ATTEMPT"
    H status

Expected: the receipt is `{"ok": false, "job_ok": false, "error": "result too large", "bytes": ...}`
The job is stored in SQLite as `failed`, not `running`, with a compact error result.
No JSON artifact file is written for that job. A `running` row would indicate that
the size-limit path did not finalize the job.

Note: the cap is read from `HERMES_MAX_RESULT_BYTES` in the process that runs `finish`, so the
`env` in that command is what makes the cap small for that one call. The overlay defaults to
2 MiB. The command above only overrides the cap for that one invocation.

## 6. Do not use `local` in the container

`local` shells out to `systemctl --user is-active hermes-gateway.service`. In a container that
command does not exist, so `local` records `{"ok": false, "error": "..."}` and marks the job
`failed`. That is the existing behaviour and not something this patch changes; use `claim` and
`finish` explicitly in the container.

## 7. Verification

- Combined patch on ac76df2: `git apply --check` passed; `npm test`: 904 passed,
  0 failed, 0 skipped.
- On Omaar, an isolated Compose overlay using `hares-crewai:latest` passed `config --quiet`.
  UID/GID 1000:1000 could write both mounts. The host saw `done`, `failed`, and
  `failed` (oversized, no artifact) for the three cases in one temporary queue.
  The test container and temporary files were removed. No live queue was used.
- A separate Compose smoke test on Omaar used the default image `python:3.12-slim`
  (Python 3.12.16). All three cases passed: the successful job ended `done`,
  the failing job ended `failed`, and the oversized result ended `failed`
  without producing a JSON artifact file.
