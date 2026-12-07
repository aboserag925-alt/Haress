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
| `CENTER_DIAGNOSTIC_KEY` | owner diagnostic tickets; inert unless `CENTER_DIAGNOSTICS_ENABLED=true` |

The production deploy workflow pushes the five agent secrets from repository secrets when they are
set and skips the ones that are empty, so telemetry can be turned on one agent at a time.

## Heartbeat

A reporting agent POSTs a bounded JSON snapshot to `/api/agent-heartbeat` with a hex HMAC-SHA256 of
the exact body in `x-haress-signature`, using its own key. The endpoint is production-only by design:
a preview Worker answers 503 `Telemetry disabled`. `scripts/hermes-heartbeat.py` is the reference
sender; it reads `<AGENT>_HEARTBEAT_KEY` from the environment and posts to `horrass96.com`.

Check a key without printing it:

```sh
body='{"agent":"hermes","state":"gateway_running","observedAt":'"$(date +%s000)"'}'
sig=$(printf '%s' "$body" | openssl dgst -sha256 -hmac "$HERMES_HEARTBEAT_KEY" -r | cut -d' ' -f1)
curl -sS -o /dev/null -w '%{http_code}\n' -X POST https://horrass96.com/api/agent-heartbeat \
  -H 'content-type: application/json' -H "x-haress-signature: $sig" --data "$body"
```

`200` means accepted, `409` means a newer snapshot is already stored, `403` means the signature or
the shape was wrong, `503` means telemetry is off for that agent.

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
- Owner diagnostics (`CENTER_DIAGNOSTICS_ENABLED`) is off; the ticket path is code and tests only.
