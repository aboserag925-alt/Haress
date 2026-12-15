# Agent center: what it needs to run

The agent center is the `/api/admin/agent-center` view plus the private agent inbox
(`/api/admin/agent-chat`). Both are admin-only and both are served by the Worker, not by an Edge
Function. This note lists exactly what has to be configured before each part does anything, so a
reviewer can tell "not configured" apart from "broken".

## Where the routes run

`adminRoutesEnabled(env)` in `src/worker/admin-api.js` decides it:

- `DEPLOYMENT_ENV=production` — always on.
- `DEPLOYMENT_ENV=preview` **and** `PREVIEW_ADMIN_ENABLED=true` — on, so the agent center can be
  exercised against the test Supabase project. `wrangler.preview.jsonc` sets this.
- anything else — the whole `/api/admin/*` surface stays off and answers 404.

## Worker configuration

Vars (`wrangler.jsonc` / `wrangler.preview.jsonc`):

| name | purpose |
| --- | --- |
| `DEPLOYMENT_ENV` | `production` or `preview` |
| `SUPABASE_URL` | project URL; the Worker refuses a project that does not match the environment |
| `SUPABASE_PUBLISHABLE_KEY` | public key, used for the login proxy and `authenticateAdmin` |
| `PREVIEW_ADMIN_ENABLED` | `true` only on a preview Worker |

Secrets (`wrangler secret put <NAME>`):

| name | purpose |
| --- | --- |
| `SUPABASE_SERVICE_ROLE_KEY` | reads `ai_tasks`, `ai_reviews`, `ai_approvals`, `admin_users`. Without it every admin route answers 503 |
| `PROXY_SHARED_SECRET` | existing proxy secret |
| `HERMES_HEARTBEAT_KEY`, `CREWAI_HEARTBEAT_KEY`, `OPENCODE_HEARTBEAT_KEY`, `CENTER_HEARTBEAT_KEY` | HMAC keys, each at least 32 characters, one per reporting agent |
| `AGENT_CHAT_DELIVERY_SECRET` | optional; when set (32+ characters) each delivered message is signed |
| `CENTER_DIAGNOSTIC_KEY` | owner diagnostic tickets, 32+ characters; the path is on while `CENTER_DIAGNOSTICS_ENABLED` is `true` (it is `true` in `wrangler.jsonc`, `false` on the preview Worker) and off without the key |

Because `CENTER_DIAGNOSTICS_ENABLED` is already `true` in `wrangler.jsonc`, setting
`CENTER_DIAGNOSTIC_KEY` is the only step needed to turn owner diagnostics on in production.

### Where the secrets actually live

Merging to `main` does not deploy. The production deploy job in
`.github/workflows/cloudflare-worker.yml` runs only on `workflow_dispatch` with `confirm_production`,
so a merge, however green, leaves the live Worker on its previous version until someone runs that
job — or `wrangler deploy` — by hand. The Worker's deployment history shows the same thing: every
entry is `source: wrangler`, and none is a build.

So the Worker's own secrets are the source of truth in production: they are set on the Worker with
`wrangler secret put <NAME> --config wrangler.jsonc`, or from the Cloudflare dashboard, and nothing
on the GitHub side can change them.

The repository secrets are a second copy, used only by that manual deploy job. It pushes the six
agent secrets when they are set and skips the ones that are empty, so telemetry can be turned on one
agent at a time — but it only reaches the Worker when someone runs it. Between runs the two copies
drift silently, and nothing fails until a signature check rejects a real snapshot.

Keeping them in step is a manual job:

- change a value in both places, or change it on the Worker and copy it to the repository secret;
- never rotate one side alone;
- confirm the Worker's value without printing it, with the curl check below.

## Heartbeat

A reporting agent POSTs a bounded JSON snapshot to `/api/agent-heartbeat` with a hex HMAC-SHA256 of
the exact body in `x-haress-signature`, using its own key. The endpoint is production-only by design:
a preview Worker answers 503 `Telemetry disabled`. `scripts/ops/hermes-heartbeat.py` is the reference
sender; it reads `<AGENT>_HEARTBEAT_KEY` from the environment and posts to `horrass96.com`.

Check a key without printing it:

```sh
body='{"agent":"hermes","state":"gateway_running","observedAt":'"$(date +%s000)"'}'
sig=$(printf '%s' "$body" | openssl dgst -sha256 -hmac "$HERMES_HEARTBEAT_KEY" -r | cut -d' ' -f1)
curl -sS -o /dev/null -w '%{http_code}\n' -X POST https://horrass96.com/api/agent-heartbeat \
  -H 'content-type: application/json' -H "x-haress-signature: $sig" --data "$body"
```

`200` means accepted, `409` means a newer snapshot is already stored, `400` means the shape was
wrong, `403` means the signature was wrong or missing, `503` means telemetry is off for that agent.

## Sending the heartbeat

The route keeps a snapshot for 120 seconds (`MAX_AGE` in `src/worker/agent-heartbeat.js`) and the
collector only trusts a gateway state file written in the last 120 seconds, so a sender has to run
at least once a minute. Nothing starts it for you: `scripts/ops/systemd/haress-heartbeat@.service` and
`.timer` are the supported way, one instance per agent.

```sh
mkdir -p ~/.config/haress
install -m 600 /dev/null ~/.config/haress/heartbeat.env
printf '%s\n' 'HERMES_HEARTBEAT_KEY=...' >> ~/.config/haress/heartbeat.env
cp scripts/ops/systemd/haress-heartbeat@.service scripts/ops/systemd/haress-heartbeat@.timer ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now haress-heartbeat@hermes.timer
loginctl enable-linger "$USER"          # keeps the timer running while logged out
systemctl --user list-timers 'haress-heartbeat@*'
```

It runs as the user whose home holds `~/.hermes/gateway_state.json` and
`~/haress-command-center/jobs.sqlite3`, never as root: both paths are read from that home directory.
The queue snapshot is a second instance with its own key: `haress-heartbeat@center.timer` with
`CENTER_HEARTBEAT_KEY` in the same environment file. The unit calls
`%h/haress/scripts/ops/hermes-heartbeat.py`, so edit that line if the checkout lives elsewhere.

Cron also works (`* * * * * python3 ~/haress/scripts/ops/hermes-heartbeat.py --send --agent hermes`), but
a cron job has no login session, so `systemctl --user` cannot answer there. The collector then falls
back to the system-wide unit and finally to reading `jobs.sqlite3` directly, and it reports
`queue_unavailable` only when the database is missing or systemd says the timer is inactive.

## Message delivery

A supervisor message is stored first, then pushed to `AGENT_<NAME>_CHAT_WEBHOOK` (https only) as
`{agent, from, message}`. The message keeps its delivery state:

- `delivered` — the webhook answered 2xx.
- `delivery_failed` — the webhook was unreachable or answered non-2xx. Sending the same message id
  again retries delivery and bumps `attempts`.
- `saved_not_dispatched` / `not_connected` — no webhook is configured for that agent.

A receiving agent needs an https endpoint that accepts the JSON body; that endpoint is the agent's
own runtime (Hermes, OpenCode, CrewAI). Until one is configured the inbox is storage only, and the
API says so instead of claiming a delivery.

## Still unverified

- No heartbeat key has been issued yet, so no agent snapshot has been accepted in production.
- No `AGENT_<NAME>_CHAT_WEBHOOK` is configured, so no message has actually reached an agent.
- Owner diagnostics (`CENTER_DIAGNOSTICS_ENABLED`) is on in `wrangler.jsonc` and off on the preview
  Worker; without `CENTER_DIAGNOSTIC_KEY` the ticket path stays inert, and no key is set yet.

## Who sends the heartbeat

Two senders exist, and only one of them can work without the owner's device being awake.

**The agent's own host.** `scripts/ops/hermes-heartbeat.py` reads the real local state
(`~/.hermes/gateway_state.json`, the pid, `~/haress-command-center/jobs.sqlite3`) and posts a signed
snapshot. This is the only sender that can see a process. It needs a machine that is up.

**A cron probe in this Worker.** Every minute the Worker GETs each agent's own health endpoint and
records what answered. The state always comes from the answer, never from a fixed value: a probe
that fails, times out, answers a non-200, or answers a 200 without an explicit `ok: true` records the
agent's *down* state. An agent with no URL configured is not probed at all, so it stays silent and
the center reads "no signal" — which is the truth, and better than a green light nobody earned.

Three states, kept apart on purpose:

| state | meaning |
| --- | --- |
| ready (`gateway_running`, `lab_ready`, `installed`, `queue_ready`) | the endpoint answered `{"ok":true}` on the last check |
| unavailable (`gateway_stopped`, `lab_unavailable`, `unavailable`, `queue_unavailable`) | an address is configured and did not answer convincingly on the last check |
| `not_configured` | there is no monitoring address for this agent |

Every one of them carries the time of the last check (`observedAt`, also returned as `checkedAt`).
`not_configured` never ages into `stale`: an absent address is a configuration fact, not a missed
signal. A configured address that stops answering does age into `stale`, like any other snapshot.

### Adding an address without a deploy

Two places hold addresses, and both are read on every tick:

- the `AGENT_HEALTH_URLS` var, a JSON object of agent to `https` URL, empty by default;
- the stored set, written through the admin route below. A stored address wins over the variable
  for the same agent.

```json
{"hermes":"https://hermes.example.workers.dev/health","center":"https://center.example/health"}
```

The cron itself only exists on the Worker once a production deploy has run with this code: see
"Where the secrets actually live" below, where the deploy path is spelled out.

`PUT /api/admin/agent-health-targets` with an admin bearer token and `{"targets":{...}}` replaces the
stored set; `GET` on the same path returns the stored set, the variable, the effective set, the agents
still unconfigured, and the current runtime snapshot. An agent added this way is probed on the next
tick, with no deploy and no restart. Sending `{"targets":{}}` puts every agent back to
`not_configured`.

Only the four heartbeat agents are accepted, only `https`, and an unparsable value is ignored rather
than guessed at. The cron is every minute because a snapshot counts as stale after two minutes
(`MAX_AGE` in `src/worker/agent-heartbeat.js`); a slower cron would spend most of its time stale.

### What each health endpoint has to return

Any agent that is up: `200` with `{"ok":true}`, within 5 seconds, body under 4 KB. That is the whole
contract for `hermes`, `crewai` and `opencode`.

`center` also carries the queue counts, because `queue_ready` is meaningless without them:

```json
{"ok":true,"counts":{"done":3,"failed":0,"queued":1,"running":2},
 "workers":{"omaar":{"done":2,"failed":0,"queued":1,"running":1},
            "seragg":{"done":1,"failed":0,"queued":0,"running":1}}}
```

`counts` is required for `center`; `workers` is optional, and when present each worker's numbers must
add up to `counts`. Missing or malformed counts record `queue_unavailable`, not `queue_ready`.

### Getting one URL without opening a port

Nothing listens inbound. A Cloudflare Tunnel dials out from the agent's machine:

1. On that machine, serve the JSON above on loopback — for example `python3 -m http.server` behind a
   three-line handler on `127.0.0.1:8787/health`.
2. `cloudflared tunnel --url http://127.0.0.1:8787` prints an `https://…trycloudflare.com` address.
   A quick tunnel gets a new address on every restart; a named tunnel on a domain the owner controls
   keeps one.
3. Put that address in `AGENT_HEALTH_URLS` and redeploy. The next cron tick records the agent.

The endpoint is public, so it must stay boring: a boolean and counts, no agent name lists, no
paths, no version strings, no secrets.
