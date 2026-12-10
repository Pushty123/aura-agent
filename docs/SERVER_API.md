# AURA server API ("Mother")

The server lives in `relay/` (the folder keeps its name because Render deploys from `rootDir: relay`).
All `/v1/...` routes except `/v1/rules` need `Authorization: Bearer <token>` from `/v1/auth/login`.
Run `uvicorn main:app --port 8787` and open http://localhost:8787/docs for the live, clickable version.

## Devices

| Route | Body | Returns |
|---|---|---|
| `POST /v1/devices` | `{device_id, model, app_version, public_key?, push_token?}` | `{device_id, state, rules_version, heartbeat_seconds}` |
| `GET /v1/devices` | – | `{devices: [{device_id, model, app_version, state, created, last_seen, rules_version}]}` |
| `DELETE /v1/devices/{id}` | – | `{deleted}` |
| `POST /v1/devices/{id}/lock` | – | `{device_id, state}`: owner puts a lost phone in amber; only admin can clear |
| `POST /v1/devices/{id}/wipe` | `{confirm: "WIPE"}` | `{device_id, state: "black"}`: owner orders a full wipe of a stolen phone |
| `POST /v1/devices/{id}/wiped` | – | the phone confirms it wiped itself; the record is removed |

`device_id`: a random 16–64 character id the app makes once and keeps (e.g. 24 random bytes, base64url).
Max 5 devices per account (`AURA_MAX_DEVICES`).
`push_token`: the phone's Firebase Cloud Messaging token. Send it again whenever Firebase gives a new one.

## Heartbeat

`POST /v1/heartbeat`

```json
{ "device_id": "…", "app_version": "1.0.0", "rules_version": 3, "idle": false,
  "status": { "errors": 0, "active_parts": ["focus", "call_filter"], "mode": "office",
              "battery": 80, "ai_confidence": 0.92 } }
```

Reply: `{state, wipe, rules_version, rules_changed, next_in}`.

| `state` | What the phone must do | Who can undo |
|---|---|---|
| `trusted` | normal | – |
| `amber` | freeze every AURA part, show "Aura is sleeping" | admin. Turns into `red` by itself after 10 min (`AURA_AMBER_ESCALATE_SECONDS`, 0 = never) |
| `red` | stop AURA, rotate local keys; the phone cannot delete or re-register its way out | admin only |
| `black` (`wipe: true`) | crypto-shred all local data and keys, lock the app, then call `/wiped` | nobody |

- Send `status.integrity_ok: false` when the phone sees root, a debugger or tampering: the server moves it to `amber`.
- `rules_changed: true` → call `GET /v1/rules?since=<your version>`.
- `next_in` → seconds until the next beat (60 active, 900 idle).

Beats less than 10 s apart are answered but not stored. Unknown fields are rejected (422), and `active_parts` must be short names like `focus`, so nothing personal can be sent here.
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

## Drafts (email and message writer)

`POST /v1/draft`

```json
{ "instruction": "Ask Professor Sharma to move tomorrow's meeting to Thursday",
  "channel": "email", "recipient": "professor", "sender_name": "Pushty",
  "style": { "avg_sentence_words": 12, "formality": 0.8, "emoji_rate": 0, "brevity": "short",
             "language": "en", "greeting": "Professor", "signoff": "Thanks" } }
```

`channel`: `email | message`. `recipient`: `professor | work | friend | family | other`.
`style` holds numbers and short markers only (the Android side builds it from the user's sent messages, then throws the messages away). Free text in `style` is rejected.
Reply: `{subject, body, model, needs_approval: true}`. `subject` is `null` for messages. The app must show it for approval; the server never sends anything.
The AI safety rules come from the `ai.guardrails` rule, so the admin can change them without a release. Needs the AI key (503 without it).

## Anonymous stats (opt-in, Tier 3)

`POST /v1/stats` with `{counters: [{event: "voice.command", ok: true, n: 3}]}` (max 50).
Event names are `area.action`; areas: `voice, mode, focus, call, notif, briefing, draft, automation, proactive, maps, cleanup`.
The server keeps only daily totals per event: no account, no device, no text. 24 batches per account per day (`AURA_STATS_PER_DAY`).
Only call this when the user has switched on "Help improve AURA".

## Admin (founder dashboard)

Without `AURA_ADMIN_TOKEN`, admin is switched off (503).

**Logging in.** Without `AURA_ADMIN_TOTP_SECRET`, send the raw token as `X-Admin-Token` (fine on a laptop).
With it set (do this on Render), the raw token is refused. Log in first:

`POST /admin/login` `{name, token, code}` → `{session, expires_in, name}`

`code` is the 6-digit code from Google Authenticator. Each code works once. After 5 wrong tries, login locks for 5 minutes.
Send the `session` as `X-Admin-Token` for 12 hours. The audit trail uses the session's `name`.
One-time setup: run `python admin_auth.py setup` in `relay/` and follow what it prints.

| Route | What |
|---|---|
| `GET /admin/devices` | all devices with last status and seconds since last beat (no owner emails) |
| `POST /admin/devices/{id}/state` | `{state: "trusted" \| "amber" \| "red" \| "black"}` (a `black` cannot be undone) |
| `GET /admin/events` | kill-switch history: device, from, to, by whom, when |
| `PUT /admin/rules/{rule_id}` | `{type, value, note?}`: create or change; bumps the rules version |
| `DELETE /admin/rules/{rule_id}` | remove (kept as a tombstone so phones learn about it) |
| `GET /admin/rules/audit` | every rule change: who, when, from, to |
| `GET /admin/stats?days=7` | anonymous event totals with success rate |

Without 2FA, send `X-Admin-Name: <your name>` with rule and state changes so the audit trail says who did it.

## Push (Firebase Cloud Messaging)

When `AURA_FCM_SERVICE_ACCOUNT` holds a Firebase service account JSON, the server pushes instantly:

| When | Message (data only, high priority) |
|---|---|
| a device's state changes (owner lock, owner wipe, admin) | to that device's `push_token`: `{type: "state", state: "amber" \| "red" \| "black" \| "trusted"}` |
| a rule is changed or removed | to topic `aura-rules`: `{type: "rules", version: "<n>"}` |

The Android app must subscribe to the `aura-rules` topic and, on a message, call `/v1/heartbeat` or `/v1/rules`.
Push is only a shortcut: without it, or if Firebase fails, phones still learn everything on their next heartbeat.
