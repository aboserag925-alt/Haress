# Hermes library review export: staging only

This is not a service or a replacement for `review-export`. Use a private,
operator-owned temporary directory (0700), with a regular file named
`.hermes-library-review-stage-v1` containing the line `staging`. Configure
`HERMES_REVIEW_STAGE_DIR` to that absolute path, `HERMES_DB` to its
`jobs.sqlite3` and `HERMES_ARTIFACTS` to its `artifacts` child. Do not
copy a live queue into this directory.

With separately configured trusted review repo, gate and full Git commit
pin, `submit-library-snapshot` checks the gate and stores a private package
before enqueuing. The gate executes test code: use only trusted fixtures
until a separately approved isolation plan exists. `run-capability` verifies
the snapshot inside the existing no-network isolate.

The export script is a one-shot forced command in the **staging SSH fixture**.
Its absolute root and caller identity are fixed by the trusted key mapping.
The client supplies only `review-export <job-id> <attempt>`. The script returns
the legacy JSON only if the same attempt finished successfully and the
artifact, packet and package integrity checks agree. Do not let a remote
caller set the actor or the staging path. Do not add this to live authorized
keys without a separate rollout review.

A crash before queue insertion can leave a private sidecar with no matching
row. That file cannot be exported. There is no automatic deletion of already
published staging packages; any retention change is separate.

The optional parity checker, with `--loopback-ssh`, uses temporary SSH keys
and synthetic source files. It requires the legacy package and gate source
as read-only reference inputs; never supply live package or queue data.
