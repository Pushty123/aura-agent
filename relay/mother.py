"""AURA "Mother": device registry, heartbeat, versioned rules, kill switch.

The Mother never stores personal data. It keeps only:
  - devices: a random device id, the owner account, phone model, app version,
    kill-switch state and the last heartbeat (counts and part names, nothing personal)
  - rules: versioned JSON (hard limits, soft limits, AI guardrails) that every
    phone pulls on its heartbeat, so behaviour can be fixed without an app update
  - rules_audit: who changed which rule, when, from what to what
  - security_events: every kill-switch state change

Heartbeat bodies are validated strictly (unknown fields are rejected), so the app
cannot send personal content here even by mistake.

Kill switch levels (the phone acts on the `state` in every heartbeat reply):
  trusted  normal
  amber    soft lock: freeze every part, show "Aura is sleeping". Reversible.
           Escalates to red by itself if not cleared within AURA_AMBER_ESCALATE_SECONDS.
  red      hard shutdown: stop AURA, rotate local keys, device is blacklisted.
           Only an admin can bring it back to trusted.
  black    full wipe: crypto-shred all local data and keys, then lock the app.
           The phone confirms with POST /v1/devices/{id}/wiped and the record is removed.
(Android does not let an app uninstall itself silently, so "black" wipes and locks instead.)

Admin routes (/admin/...) need the X-Admin-Token header to match AURA_ADMIN_TOKEN.
If AURA_ADMIN_TOKEN is not set, the admin routes are switched off.

Environment:
  AURA_ADMIN_TOKEN              long random string for the founder dashboard / scripts
  AURA_MAX_DEVICES              devices per account (default 5)
  AURA_AMBER_ESCALATE_SECONDS   amber -> red after this many seconds (default 600; 0 = never)
"""
import hmac
import json
import os
import re
import time
from typing import Any, Literal

from fastapi import APIRouter, BackgroundTasks, Header, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field

from auth import conn as auth_conn
from auth import current_email
import push

router = APIRouter(tags=["mother"])

ID_RE = re.compile(r"^[A-Za-z0-9_-]{16,64}$")
RULE_ID_RE = re.compile(r"^[a-z][a-z0-9_.]{1,63}$")
PART_RE = re.compile(r"^[a-z][a-z0-9_]{0,31}$")
ACTOR_RE = re.compile(r"^[A-Za-z0-9 ._-]{1,40}$")
HEARTBEAT_SECONDS = 60
IDLE_HEARTBEAT_SECONDS = 15 * 60
MIN_BEAT_GAP = 10  # beats closer together than this are answered but not stored
LEVELS = ("trusted", "amber", "red", "black")
SEVERITY = {s: i for i, s in enumerate(LEVELS)}

# Starter rules, written on first start. Change them later through /admin/rules.
DEFAULT_RULES: dict[str, dict[str, Any]] = {
    "hard.no_sms": {"type": "hard", "value": True, "note": "Never request, read or send SMS."},
    "hard.approve_before_send": {"type": "hard", "value": True, "note": "Never send a message or email without the user's tap."},
    "hard.no_location_sharing": {"type": "hard", "value": True, "note": "Never share location with third parties."},
    "hard.deny_apps": {
        "type": "hard",
        "value": [
            "com.google.android.apps.nbu.paisa.user",
            "net.one97.paytm",
            "com.phonepe.app",
            "in.org.npci.upiapp",
            "com.sbi.lotusintouch",
        ],
        "note": "Banking and payment apps AURA must never lock, read or automate. Starter list; extend it.",
    },
    "soft.max_lock_minutes": {"type": "soft", "value": 240, "note": "Longest app lock a mode can set."},
    "soft.min_confidence": {"type": "soft", "value": 0.85, "note": "Below this, ask one clarifying question."},
    "soft.max_scripts": {"type": "soft", "value": 20, "note": "Most automation scripts per phone (Work 2)."},
    "ai.guardrails": {
        "type": "ai",
        "value": ["no_impersonation", "no_medical_diagnosis", "no_legal_advice", "no_offensive_content"],
        "note": "What generated text may never do.",
    },
    "heartbeat.seconds": {"type": "config", "value": {"active": HEARTBEAT_SECONDS, "idle": IDLE_HEARTBEAT_SECONDS}},
}


def conn():
    c = auth_conn()
    c.execute(
        "CREATE TABLE IF NOT EXISTS devices ("
        "device_id TEXT PRIMARY KEY, owner TEXT NOT NULL, model TEXT NOT NULL, "
        "app_version TEXT NOT NULL, public_key TEXT, push_token TEXT, state TEXT NOT NULL DEFAULT 'trusted', "
        "state_since REAL, created REAL NOT NULL, last_seen REAL, last_status TEXT, "
        "rules_version INTEGER NOT NULL DEFAULT 0, beats INTEGER NOT NULL DEFAULT 0)"
    )
    c.execute(
        "CREATE TABLE IF NOT EXISTS rules ("
        "id TEXT PRIMARY KEY, version INTEGER NOT NULL, type TEXT NOT NULL, value TEXT NOT NULL, "
        "note TEXT, deleted INTEGER NOT NULL DEFAULT 0, updated REAL NOT NULL)"
    )
    c.execute(
        "CREATE TABLE IF NOT EXISTS rules_audit ("
        "rule_id TEXT NOT NULL, version INTEGER NOT NULL, at REAL NOT NULL, actor TEXT NOT NULL, "
        "action TEXT NOT NULL, old_value TEXT, new_value TEXT)"
    )
    c.execute(
        "CREATE TABLE IF NOT EXISTS security_events ("
        "device_id TEXT NOT NULL, at REAL NOT NULL, old_state TEXT NOT NULL, new_state TEXT NOT NULL, "
        "actor TEXT NOT NULL)"
    )
    if c.execute("SELECT COUNT(*) FROM rules").fetchone()[0] == 0:
        now = time.time()
        for rid, r in DEFAULT_RULES.items():
            c.execute(
                "INSERT INTO rules (id, version, type, value, note, deleted, updated) VALUES (?,?,?,?,?,0,?)",
                (rid, 1, r["type"], json.dumps(r["value"]), r.get("note"), now),
            )
    return c


def rules_version(c) -> int:
    return int(c.execute("SELECT COALESCE(MAX(version), 0) FROM rules").fetchone()[0])


def check_device_id(device_id: str) -> None:
    if not ID_RE.match(device_id):
        raise HTTPException(400, "device id must be 16-64 url-safe characters (use a random id)")


def own_device(c, device_id: str, email: str):
    row = c.execute("SELECT owner, state FROM devices WHERE device_id=?", (device_id,)).fetchone()
    if not row or row[0] != email:
        # Same answer for "missing" and "someone else's", so ids cannot be probed.
        raise HTTPException(404, "This device is not registered. Register it first.")
    return row


def set_state(c, device_id: str, old: str, new: str, by: str) -> None:
    if old == new:
        return
    now = time.time()
    c.execute("UPDATE devices SET state=?, state_since=? WHERE device_id=?", (new, now, device_id))
    c.execute(
        "INSERT INTO security_events (device_id, at, old_state, new_state, actor) VALUES (?,?,?,?,?)",
        (device_id, now, old, new, by),
    )


def push_token_of(c, device_id: str) -> str | None:
    row = c.execute("SELECT push_token FROM devices WHERE device_id=?", (device_id,)).fetchone()
    return row[0] if row else None


def escalate_if_due(c, device_id: str, state: str, since: float | None) -> str:
    """Amber that nobody cleared in time becomes red (blueprint: Level 1 -> Level 2 after 10 minutes)."""
    limit = int(os.environ.get("AURA_AMBER_ESCALATE_SECONDS", "600"))
    if state == "amber" and limit > 0 and since is not None and time.time() - since >= limit:
        set_state(c, device_id, "amber", "red", "auto-escalation")
        return "red"
    return state


# ---------- devices ----------


class DeviceIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    device_id: str
    model: str = Field(min_length=1, max_length=80)
    app_version: str = Field(min_length=1, max_length=32)
    public_key: str | None = Field(default=None, max_length=1024)
    push_token: str | None = Field(default=None, max_length=4096)  # Firebase Cloud Messaging token


@router.post("/v1/devices")
def register_device(body: DeviceIn, authorization: str | None = Header(default=None)):
    email = current_email(authorization)
    check_device_id(body.device_id)
    limit = int(os.environ.get("AURA_MAX_DEVICES", "5"))
    now = time.time()
    with conn() as c:
        row = c.execute("SELECT owner, state FROM devices WHERE device_id=?", (body.device_id,)).fetchone()
        if row and row[0] != email:
            raise HTTPException(409, "This device id is already in use. Make a new random id.")
        if row:
            # Re-registering never clears a lock.
            c.execute(
                "UPDATE devices SET model=?, app_version=?, public_key=COALESCE(?, public_key), "
                "push_token=COALESCE(?, push_token) WHERE device_id=?",
                (body.model, body.app_version, body.public_key, body.push_token, body.device_id),
            )
            state = row[1]
        else:
            n = c.execute("SELECT COUNT(*) FROM devices WHERE owner=?", (email,)).fetchone()[0]
            if n >= limit:
                raise HTTPException(429, f"You can have at most {limit} devices. Remove one first.")
            c.execute(
                "INSERT INTO devices (device_id, owner, model, app_version, public_key, push_token, state, created) "
                "VALUES (?,?,?,?,?,?,'trusted',?)",
                (body.device_id, email, body.model, body.app_version, body.public_key, body.push_token, now),
            )
            state = "trusted"
        version = rules_version(c)
    return {"device_id": body.device_id, "state": state, "rules_version": version, "heartbeat_seconds": HEARTBEAT_SECONDS}


_DEVICE_COLS = "device_id, model, app_version, state, created, last_seen, rules_version"


def _device_row(r) -> dict:
    return {
        "device_id": r[0],
        "model": r[1],
        "app_version": r[2],
        "state": r[3],
        "created": r[4],
        "last_seen": r[5],
        "rules_version": r[6],
    }


@router.get("/v1/devices")
def my_devices(authorization: str | None = Header(default=None)):
    email = current_email(authorization)
    with conn() as c:
        rows = c.execute(f"SELECT {_DEVICE_COLS} FROM devices WHERE owner=? ORDER BY created", (email,)).fetchall()
    return {"devices": [_device_row(r) for r in rows]}


@router.delete("/v1/devices/{device_id}")
def remove_device(device_id: str, authorization: str | None = Header(default=None)):
    email = current_email(authorization)
    check_device_id(device_id)
    with conn() as c:
        _, state = own_device(c, device_id, email)
        if state in ("red", "black"):
            # Otherwise a thief could delete the record and register the phone again as new.
            raise HTTPException(403, "This device is locked. Only the AURA team can remove it.")
        c.execute("DELETE FROM devices WHERE device_id=?", (device_id,))
    return {"deleted": device_id}


@router.post("/v1/devices/{device_id}/lock")
def lock_my_device(device_id: str, background: BackgroundTasks, authorization: str | None = Header(default=None)):
    """The owner can put one of their phones in Amber (e.g. it was lost).

    Only an admin can clear it, so a thief holding the phone cannot undo it.
    """
    email = current_email(authorization)
    check_device_id(device_id)
    with conn() as c:
        _, state = own_device(c, device_id, email)
        if SEVERITY[state] < SEVERITY["amber"]:
            set_state(c, device_id, state, "amber", "owner")
            state = "amber"
            background.add_task(push.push_state, push_token_of(c, device_id), "amber")
    return {"device_id": device_id, "state": state}


class WipeIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    confirm: Literal["WIPE"]


@router.post("/v1/devices/{device_id}/wipe")
def wipe_my_device(
    device_id: str, body: WipeIn, background: BackgroundTasks, authorization: str | None = Header(default=None)
):
    """The owner can order a full wipe (black) of one of their phones, e.g. it was stolen.

    Needs {"confirm": "WIPE"}. Cannot be undone once the phone receives it.
    """
    email = current_email(authorization)
    check_device_id(device_id)
    with conn() as c:
        _, state = own_device(c, device_id, email)
        set_state(c, device_id, state, "black", "owner")
        background.add_task(push.push_state, push_token_of(c, device_id), "black")
    return {"device_id": device_id, "state": "black"}


@router.post("/v1/devices/{device_id}/wiped")
def confirm_wiped(device_id: str, authorization: str | None = Header(default=None)):
    """The phone says it has wiped itself. Its record is removed; the event stays in the log."""
    email = current_email(authorization)
    check_device_id(device_id)
    with conn() as c:
        _, state = own_device(c, device_id, email)
        if state != "black":
            raise HTTPException(409, "This device was not asked to wipe.")
        c.execute(
            "INSERT INTO security_events (device_id, at, old_state, new_state, actor) VALUES (?,?,?,?,?)",
            (device_id, time.time(), "black", "wiped", "device"),
        )
        c.execute("DELETE FROM devices WHERE device_id=?", (device_id,))
    return {"device_id": device_id, "wiped": True}


# ---------- heartbeat ----------


class Status(BaseModel):
    """Health only. Unknown fields are rejected so nothing personal can slip in."""

    model_config = ConfigDict(extra="forbid")
    errors: int = Field(default=0, ge=0, le=100_000)
    active_parts: list[str] = Field(default_factory=list, max_length=20)
    mode: Literal["drive", "office", "family", "sleep", "busy", "free", "none"] = "none"
    battery: int | None = Field(default=None, ge=0, le=100)
    ai_confidence: float | None = Field(default=None, ge=0, le=1)
    integrity_ok: bool = True  # false = the phone saw root, a debugger or tampering


class HeartbeatIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    device_id: str
    app_version: str = Field(min_length=1, max_length=32)
    rules_version: int = Field(default=0, ge=0)
    idle: bool = False
    status: Status = Field(default_factory=Status)


@router.post("/v1/heartbeat")
def heartbeat(body: HeartbeatIn, authorization: str | None = Header(default=None)):
    email = current_email(authorization)
    check_device_id(body.device_id)
    if any(not PART_RE.match(p) for p in body.status.active_parts):
        raise HTTPException(400, "active_parts must be short part names like 'focus' or 'call_filter'")
    now = time.time()
    with conn() as c:
        own_device(c, body.device_id, email)
        state, since, last_seen = c.execute(
            "SELECT state, state_since, last_seen FROM devices WHERE device_id=?", (body.device_id,)
        ).fetchone()
        if not body.status.integrity_ok and state == "trusted":
            set_state(c, body.device_id, state, "amber", "integrity-check")
            state, since = "amber", now
        state = escalate_if_due(c, body.device_id, state, since)
        version = rules_version(c)
        if last_seen is None or now - last_seen >= MIN_BEAT_GAP:
            c.execute(
                "UPDATE devices SET last_seen=?, last_status=?, app_version=?, rules_version=?, beats=beats+1 "
                "WHERE device_id=?",
                (now, body.status.model_dump_json(), body.app_version, body.rules_version, body.device_id),
            )
    return {
        "state": state,
        "wipe": state == "black",
        "rules_version": version,
        "rules_changed": version > body.rules_version,
        "next_in": IDLE_HEARTBEAT_SECONDS if body.idle else HEARTBEAT_SECONDS,
    }


# ---------- rules ----------


def _rules_since(c, since: int) -> dict:
    rows = c.execute(
        "SELECT id, version, type, value, note, deleted FROM rules WHERE version > ? ORDER BY id", (since,)
    ).fetchall()
    return {
        "version": rules_version(c),
        "rules": [
            {"id": r[0], "version": r[1], "type": r[2], "value": json.loads(r[3]), "note": r[4], "deleted": bool(r[5])}
            for r in rows
        ],
    }


@router.get("/v1/rules")
def get_rules(since: int = Query(default=0, ge=0)):
    """Rules are not secret: phones fetch them before and after login."""
    with conn() as c:
        return _rules_since(c, since)


# ---------- admin ----------


def require_admin(token: str | None, name: str | None = None) -> str:
    """Checks the admin token and returns the actor name for the audit trail.

    With AURA_ADMIN_TOTP_SECRET set, `token` must be a session from /admin/login
    (token + 6-digit code) and the name comes from that session.
    """
    from admin_auth import check_admin

    expected = os.environ.get("AURA_ADMIN_TOKEN")
    if not expected:
        raise HTTPException(503, "Admin is switched off on this server (set AURA_ADMIN_TOKEN).")
    session_name = check_admin(token)
    if session_name is not None:
        return session_name
    if not token or not hmac.compare_digest(token.encode(), expected.encode()):
        raise HTTPException(401, "Admin token is not right.")
    if name is None:
        return "admin"
    if not ACTOR_RE.match(name):
        raise HTTPException(400, "X-Admin-Name must be 1-40 letters, numbers, spaces, . _ or -")
    return name


class RuleIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    type: Literal["hard", "soft", "ai", "config"]
    value: Any
    note: str | None = Field(default=None, max_length=300)


def _audit(c, rule_id: str, version: int, actor: str, action: str, old: str | None, new: str | None) -> None:
    c.execute(
        "INSERT INTO rules_audit (rule_id, version, at, actor, action, old_value, new_value) VALUES (?,?,?,?,?,?,?)",
        (rule_id, version, time.time(), actor, action, old, new),
    )


@router.put("/admin/rules/{rule_id}")
def admin_put_rule(
    rule_id: str,
    body: RuleIn,
    background: BackgroundTasks,
    x_admin_token: str | None = Header(default=None),
    x_admin_name: str | None = Header(default=None),
):
    actor = require_admin(x_admin_token, x_admin_name)
    if not RULE_ID_RE.match(rule_id):
        raise HTTPException(400, "rule id must look like 'soft.max_lock_minutes'")
    value = json.dumps(body.value)
    if len(value) > 8000:
        raise HTTPException(413, "rule value too large")
    with conn() as c:
        version = rules_version(c) + 1
        old = c.execute("SELECT value, deleted FROM rules WHERE id=?", (rule_id,)).fetchone()
        if old:
            c.execute(
                "UPDATE rules SET version=?, type=?, value=?, note=?, deleted=0, updated=? WHERE id=?",
                (version, body.type, value, body.note, time.time(), rule_id),
            )
        else:
            c.execute(
                "INSERT INTO rules (id, version, type, value, note, deleted, updated) VALUES (?,?,?,?,?,0,?)",
                (rule_id, version, body.type, value, body.note, time.time()),
            )
        old_value = old[0] if old and not old[1] else None
        _audit(c, rule_id, version, actor, "update" if old_value is not None else "create", old_value, value)
    background.add_task(push.push_rules, version)
    return {"id": rule_id, "version": version}


@router.delete("/admin/rules/{rule_id}")
def admin_delete_rule(
    rule_id: str,
    background: BackgroundTasks,
    x_admin_token: str | None = Header(default=None),
    x_admin_name: str | None = Header(default=None),
):
    actor = require_admin(x_admin_token, x_admin_name)
    with conn() as c:
        row = c.execute("SELECT value FROM rules WHERE id=? AND deleted=0", (rule_id,)).fetchone()
        if not row:
            raise HTTPException(404, "no such rule")
        version = rules_version(c) + 1
        # Kept as a tombstone so phones on an older version learn it was removed.
        c.execute("UPDATE rules SET version=?, deleted=1, updated=? WHERE id=?", (version, time.time(), rule_id))
        _audit(c, rule_id, version, actor, "delete", row[0], None)
    background.add_task(push.push_rules, version)
    return {"id": rule_id, "version": version, "deleted": True}


@router.get("/admin/rules/audit")
def admin_rules_audit(limit: int = Query(default=100, ge=1, le=1000), x_admin_token: str | None = Header(default=None)):
    require_admin(x_admin_token)
    with conn() as c:
        rows = c.execute(
            "SELECT rule_id, version, at, actor, action, old_value, new_value FROM rules_audit "
            "ORDER BY version DESC, at DESC LIMIT ?",
            (limit,),
        ).fetchall()
    load = lambda v: None if v is None else json.loads(v)  # noqa: E731
    return {
        "changes": [
            {"rule_id": r[0], "version": r[1], "at": r[2], "actor": r[3], "action": r[4], "from": load(r[5]), "to": load(r[6])}
            for r in rows
        ]
    }


@router.get("/admin/devices")
def admin_devices(x_admin_token: str | None = Header(default=None)):
    require_admin(x_admin_token)
    now = time.time()
    with conn() as c:
        rows = c.execute(
            f"SELECT {_DEVICE_COLS}, last_status, beats, state_since FROM devices ORDER BY last_seen DESC"
        ).fetchall()
        out = []
        for r in rows:
            d = _device_row(r)
            d["state"] = escalate_if_due(c, r[0], r[3], r[9])
            # The admin sees devices, not people: no owner email here.
            d["status"] = json.loads(r[7]) if r[7] else None
            d["beats"] = r[8]
            d["seconds_since_seen"] = None if r[5] is None else int(now - r[5])
            out.append(d)
        version = rules_version(c)
    return {"rules_version": version, "devices": out}


class StateIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    state: Literal["trusted", "amber", "red", "black"]


@router.post("/admin/devices/{device_id}/state")
def admin_set_state(
    device_id: str,
    body: StateIn,
    background: BackgroundTasks,
    x_admin_token: str | None = Header(default=None),
    x_admin_name: str | None = Header(default=None),
):
    actor = require_admin(x_admin_token, x_admin_name)
    check_device_id(device_id)
    with conn() as c:
        row = c.execute("SELECT state FROM devices WHERE device_id=?", (device_id,)).fetchone()
        if not row:
            raise HTTPException(404, "no such device")
        if row[0] == "black" and body.state != "black":
            raise HTTPException(409, "A wipe was already ordered for this device; it cannot be taken back.")
        set_state(c, device_id, row[0], body.state, actor)
        if row[0] != body.state:
            background.add_task(push.push_state, push_token_of(c, device_id), body.state)
    return {"device_id": device_id, "state": body.state}


@router.get("/admin/events")
def admin_events(limit: int = Query(default=100, ge=1, le=1000), x_admin_token: str | None = Header(default=None)):
    require_admin(x_admin_token)
    with conn() as c:
        rows = c.execute(
            "SELECT device_id, at, old_state, new_state, actor FROM security_events ORDER BY at DESC LIMIT ?", (limit,)
        ).fetchall()
    return {"events": [{"device_id": r[0], "at": r[1], "from": r[2], "to": r[3], "by": r[4]} for r in rows]}
