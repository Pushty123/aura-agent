# AURA server API (Work 1, "Mother-lite")

The server lives in `relay/` (the folder keeps its name because Render deploys from `rootDir: relay`).
All `/v1/...` routes except `/v1/rules` need `Authorization: Bearer <token>` from `/v1/auth/login`.
Run `uvicorn main:app --port 8787` and open http://localhost:8787/docs for the live, clickable version.

## Devices

| Route | Body | Returns |
|---|---|---|
| `POST /v1/devices` | `{device_id, model, app_version, public_key?}` | `{device_id, state, rules_version, heartbeat_seconds}` |
| `GET /v1/devices` | – | `{devices: [{device_id, model, app_version, state, created, last_seen, rules_version}]}` |
| `DELETE /v1/devices/{id}` | – | `{deleted}` |
| `POST /v1/devices/{id}/lock` | – | `{device_id, state: "amber"}` (owner can lock a lost phone; only admin can clear) |

`device_id`: a random 16–64 character id the app makes once and keeps (e.g. 24 random bytes, base64url).
Max 5 devices per account (`AURA_MAX_DEVICES`).

## Heartbeat

`POST /v1/heartbeat`

```json
{ "device_id": "…", "app_version": "1.0.0", "rules_version": 3, "idle": false,
  "status": { "errors": 0, "active_parts": ["focus", "call_filter"], "mode": "office",
              "battery": 80, "ai_confidence": 0.92 } }
```

Reply: `{state, rules_version, rules_changed, next_in}`.
- `state: "amber"` → freeze every AURA part and show "Aura is sleeping".
- `rules_changed: true` → call `GET /v1/rules?since=<your version>`.
- `next_in` → seconds until the next beat (60 active, 900 idle).

Unknown fields are rejected (422), and `active_parts` must be short names like `focus`, so nothing personal can be sent here.
`mode` is one of `drive, office, family, sleep, busy, free, none`.

## Rules

`GET /v1/rules?since=0` (no login) → `{version, rules: [{id, version, type, value, note, deleted}]}`.
Types: `hard` (never changeable by the user), `soft` (limits), `ai` (guardrails), `config`.
Starter rules: `hard.no_sms`, `hard.approve_before_send`, `hard.no_location_sharing`, `hard.deny_apps`
(banking / UPI apps AURA must never touch), `soft.max_lock_minutes`, `soft.min_confidence`,
`soft.max_scripts`, `ai.guardrails`, `heartbeat.seconds`.
A rule with `deleted: true` was removed: drop it on the phone.

## Summaries

`POST /v1/summarize`

```json
{ "kind": "notifications", "tone": "casual",
  "items": [ { "source": "WhatsApp", "text": "Rahul: plan for tomorrow?" } ] }
```

`kind`: `notifications` (digest after focus) or `briefing` (morning; sources like `calendar`, `weather`, `tasks`, `commute`).
`tone`: `casual | formal | short`. Max 60 items, 300 characters each. Emails and phone numbers are removed before the AI sees them.
Reply: `{summary, model}`. With no AI key, or if the AI fails, `model` is `"rules"` and the summary is a plain count, so the app always gets an answer.

## Admin (founder dashboard, Work 2 UI)

Header `X-Admin-Token: <AURA_ADMIN_TOKEN>`. Without that env var, admin is switched off (503).

| Route | What |
|---|---|
| `GET /admin/devices` | all devices with last status and seconds since last beat (no owner emails) |
| `POST /admin/devices/{id}/state` | `{state: "trusted" \| "amber"}` |
| `PUT /admin/rules/{rule_id}` | `{type, value, note?}`: create or change; bumps the rules version |
| `DELETE /admin/rules/{rule_id}` | remove (kept as a tombstone so phones learn about it) |

Coming in Work 2: red/black kill levels with FCM push, a rule-change audit trail, `POST /v1/draft`.
