# Report-summary capability (local review)

The legacy commands remain available to their existing workers. The new capability
queue lane accepts only a known registry entry, currently `report-summary`. The
legacy names `library-review`, `research-check`, and `creative-check` still
submit to their original workers and are **never** executed by this runner.
`library-review` cannot be requeued by the standard command. Capabilities must
declare an explicit boolean `idempotent`; unknown or non-idempotent capabilities
cannot be requeued. Existing attempt counts, the grace period, and finish fencing
remain in force.

## Test from a disposable queue

    scratch=$(mktemp -d)
    export HERMES_DB="$scratch/jobs.sqlite3" HERMES_ARTIFACTS="$scratch/artifacts"
    printf '%s\n' '{"tests":["passed","failed","skipped","passed"]}' |
      python3 scripts/ops/center-worker.py submit report-summary
    python3 scripts/ops/center-worker.py run-capability
    python3 scripts/ops/center-worker.py status

Relative filenames are not accepted in the job JSON. The submitter sends a bounded
JSON object containing the test statuses. The worker mounts a private,
read-only `report.json` from that data. The handler reads it with directory-relative
opens and `O_NOFOLLOW` at every component. The only writable filesystem provided
to the handler is a 1 MiB tmpfs at `/work`. It does not get the host queue,
artifacts, home directory, socket files or inherited secrets. The read-only system
Python/runtime libraries are visible. The runner requires Linux, unprivileged
user namespaces, `/usr/bin/unshare`, `/usr/bin/bwrap` with sized tmpfs support,
and distro `/usr/bin/python3`. It uses `unshare -n` for a new network namespace,
Bubblewrap for the restricted mounts and PID namespace, and an empty subprocess
environment. Only runtime-generated locale and working-directory variables
are permitted inside. The trusted handler has 10 seconds and a 64 KiB result
ceiling, further limited by the existing global result ceiling.

Both one-shot and long-running mode run the same sandboxed handler as the probe
before claiming anything. Missing sandbox executables or Bubblewrap options are
named in the startup log; an options check never replaces the sandboxed probe.
The probe checks the network namespace and effective
environment, verifies read-only input, and checks that the kernel enforces the
scratch quota. Unsupported or broken isolation logs `ISOLATION_UNAVAILABLE` and
exits 78. If the backend disappears after a claim, the runner records an
infrastructure failure for that attempt and stops before claiming another.
Per-job errors are stored with the job kind, duration, exit code (or null when
nothing ran), and a small failure receipt. An oversized result or a timeout
does not publish a JSON artifact. These controls are not a substitute for
idempotency when a future capability is allowed to have external effects.

## Supervisor policy for a future rollout

The review template is [haress-capability-worker.service](../scripts/systemd/haress-capability-worker.service).
It requires a separate environment file and staging checkout. Do not install or
start a live service as part of review.

    [Unit]
    StartLimitIntervalSec=60
    StartLimitBurst=3

    [Service]
    Type=simple
    ExecStart=/usr/bin/python3 /path/to/review/scripts/ops/center-worker.py serve-capabilities
    Restart=on-failure
    RestartSec=5
    RestartPreventExitStatus=78

Use a dedicated unprivileged service identity and explicit sandbox-only database
and artifact paths for rollout testing. Leave the existing service and queue
unchanged.

To run the actual namespace tests on a supported Linux machine:

    python3 -B scripts/hermes_capabilities_test.py --real-sandbox

The npm suite also runs the portable policy cases; the namespace integration is
explicit because not all CI hosts permit unprivileged namespace creation.
