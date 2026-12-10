"""AURA "Mother" (lite): device registry, heartbeat, versioned rules, remote lock.

The Mother never stores personal data. It keeps only:
  - devices: a random device id, the owner account, phone model, app version,
    lock state and the last heartbeat (counts and part names, nothing personal)
  - rules: versioned JSON (hard limits, soft limits, AI guardrails) that every
    phone pulls on its heartbeat, so behaviour can be fixed without an app update

Heartbeat bodies are validated strictly (unknown fields are rejected), so the app
cannot send personal content here even by mistake.

Admin routes (/admin/...) need the X-Admin-Token header to match AURA_ADMIN_TOKEN.
If AURA_ADMIN_TOKEN is not set, the admin routes are switched off.

Environment:
  AURA_ADMIN_TOKEN     long random string for the founder dashboard / scripts
  AURA_MAX_DEVICES     devices per account (default 5)
"""
import hmac
import json
import os
import re
import time
from typing import Any, Literal

from fastapi import APIRouter, Header, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field

from auth import conn as auth_conn
from auth import current_email

router = APIRouter(tags=["mother"])

ID_RE = re.compile(r"^[A-Za-z0-9_-]{16,64}$")
RULE_ID_RE = re.compile(r"^[a-z][a-z0-9_.]{1,63}$")
HEARTBEAT_SECONDS = 60
IDLE_HEARTBEAT_SECONDS = 15 * 60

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
        "app_version TEXT NOT NULL, public_key TEXT, state TEXT NOT NULL DEFAULT 'trusted', "
        "created REAL NOT NULL, last_seen REAL, last_status TEXT, rules_version INTEGER NOT NULL DEFAULT 0, "
        "beats INTEGER NOT NULL DEFAULT 0)"
    )
    c.execute(
        "CREATE TABLE IF NOT EXISTS rules ("
        "id TEXT PRIMARY KEY, version INTEGER NOT NULL, type TEXT NOT NULL, value TEXT NOT NULL, "
        "note TEXT, deleted INTEGER NOT NULL DEFAULT 0, updated REAL NOT NULL)"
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
    row = c.execute(
        "SELECT owner, state, rules_version FROM devices WHERE device_id=?", (device_id,)
    ).fetchone()
    if not row or row[0] != email:
        # Same answer for "missing" and "someone else's", so ids cannot be probed.
        raise HTTPException(404, "This device is not registered. Register it first.")
    return row


# ---------- devices ----------


class DeviceIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    device_id: str
    model: str = Field(min_length=1, max_length=80)
    app_version: str = Field(min_length=1, max_length=32)
    public_key: str | None = Field(default=None, max_length=1024)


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
            c.execute(
                "UPDATE devices SET model=?, app_version=?, public_key=COALESCE(?, public_key) WHERE device_id=?",
                (body.model, body.app_version, body.public_key, body.device_id),
            )
            state = row[1]
        else:
            n = c.execute("SELECT COUNT(*) FROM devices WHERE owner=?", (email,)).fetchone()[0]
            if n >= limit:
                raise HTTPException(429, f"You can have at most {limit} devices. Remove one first.")
            c.execute(
                "INSERT INTO devices (device_id, owner, model, app_version, public_key, state, created) "
                "VALUES (?,?,?,?,?,'trusted',?)",
                (body.device_id, email, body.model, body.app_version, body.public_key, now),
            )
            state = "trusted"
        version = rules_version(c)
    return {"device_id": body.device_id, "state": state, "rules_version": version, "heartbeat_seconds": HEARTBEAT_SECONDS}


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


_DEVICE_COLS = "device_id, model, app_version, state, created, last_seen, rules_version"


@router.get("/v1/devices")
def my_devices(authorization: str | None = Header(default=None)):
    email = current_email(authorization)
    with conn() as c:
        rows = c.execute(
            f"SELECT {_DEVICE_COLS} FROM devices WHERE owner=? ORDER BY created", (email,)
        ).fetchall()
    return {"devices": [_device_row(r) for r in rows]}


@router.delete("/v1/devices/{device_id}")
def remove_device(device_id: str, authorization: str | None = Header(default=None)):
    email = current_email(authorization)
    check_device_id(device_id)
    with conn() as c:
        own_device(c, device_id, email)
        c.execute("DELETE FROM devices WHERE device_id=?", (device_id,))
    return {"deleted": device_id}


@router.post("/v1/devices/{device_id}/lock")
def lock_my_device(device_id: str, authorization: str | None = Header(default=None)):
    """The owner can put one of their phones in Amber (e.g. it was lost).

    Only an admin can clear it, so a thief holding the phone cannot undo it.
    """
    email = current_email(authorization)
    check_device_id(device_id)
    with conn() as c:
        own_device(c, device_id, email)
        c.execute("UPDATE devices SET state='amber' WHERE device_id=?", (device_id,))
    return {"device_id": device_id, "state": "amber"}


# ---------- heartbeat ----------


class Status(BaseModel):
    """Health only. Unknown fields are rejected so nothing personal can slip in."""

    model_config = ConfigDict(extra="forbid")
    errors: int = Field(default=0, ge=0, le=100_000)
    active_parts: list[str] = Field(default_factory=list, max_length=20)
    mode: Literal["drive", "office", "family", "sleep", "busy", "free", "none"] = "none"
    battery: int | None = Field(default=None, ge=0, le=100)
    ai_confidence: float | None = Field(default=None, ge=0, le=1)


class HeartbeatIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    device_id: str
    app_version: str = Field(min_length=1, max_length=32)
    rules_version: int = Field(default=0, ge=0)
    idle: bool = False
    status: Status = Field(default_factory=Status)


PART_RE = re.compile(r"^[a-z][a-z0-9_]{0,31}$")


@router.post("/v1/heartbeat")
def heartbeat(body: HeartbeatIn, authorization: str | None = Header(default=None)):
    email = current_email(authorization)
    check_device_id(body.device_id)
    if any(not PART_RE.match(p) for p in body.status.active_parts):
        raise HTTPException(400, "active_parts must be short part names like 'focus' or 'call_filter'")
    with conn() as c:
        _, state, _ = own_device(c, body.device_id, email)
        version = rules_version(c)
        c.execute(
            "UPDATE devices SET last_seen=?, last_status=?, app_version=?, rules_version=?, beats=beats+1 "
            "WHERE device_id=?",
            (time.time(), body.status.model_dump_json(), body.app_version, body.rules_version, body.device_id),
        )
    return {
        "state": state,  # "amber" = freeze all parts and show "Aura is sleeping"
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


def require_admin(token: str | None) -> None:
    expected = os.environ.get("AURA_ADMIN_TOKEN")
    if not expected:
        raise HTTPException(503, "Admin is switched off on this server (set AURA_ADMIN_TOKEN).")
    if not token or not hmac.compare_digest(token.encode(), expected.encode()):
        raise HTTPException(401, "Admin token is not right.")


class RuleIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    type: Literal["hard", "soft", "ai", "config"]
    value: Any
    note: str | None = Field(default=None, max_length=300)


@router.put("/admin/rules/{rule_id}")
def admin_put_rule(rule_id: str, body: RuleIn, x_admin_token: str | None = Header(default=None)):
    require_admin(x_admin_token)
    if not RULE_ID_RE.match(rule_id):
        raise HTTPException(400, "rule id must look like 'soft.max_lock_minutes'")
    value = json.dumps(body.value)
    if len(value) > 8000:
        raise HTTPException(413, "rule value too large")
    with conn() as c:
        version = rules_version(c) + 1
        exists = c.execute("SELECT 1 FROM rules WHERE id=?", (rule_id,)).fetchone()
        if exists:
            c.execute(
                "UPDATE rules SET version=?, type=?, value=?, note=?, deleted=0, updated=? WHERE id=?",
                (version, body.type, value, body.note, time.time(), rule_id),
            )
        else:
            c.execute(
                "INSERT INTO rules (id, version, type, value, note, deleted, updated) VALUES (?,?,?,?,?,0,?)",
                (rule_id, version, body.type, value, body.note, time.time()),
            )
    return {"id": rule_id, "version": version}


@router.delete("/admin/rules/{rule_id}")
def admin_delete_rule(rule_id: str, x_admin_token: str | None = Header(default=None)):
    require_admin(x_admin_token)
    with conn() as c:
        if not c.execute("SELECT 1 FROM rules WHERE id=? AND deleted=0", (rule_id,)).fetchone():
            raise HTTPException(404, "no such rule")
        version = rules_version(c) + 1
        # Kept as a tombstone so phones on an older version learn it was removed.
        c.execute("UPDATE rules SET version=?, deleted=1, updated=? WHERE id=?", (version, time.time(), rule_id))
    return {"id": rule_id, "version": version, "deleted": True}


@router.get("/admin/devices")
def admin_devices(x_admin_token: str | None = Header(default=None)):
    require_admin(x_admin_token)
    now = time.time()
    with conn() as c:
        rows = c.execute(
            f"SELECT {_DEVICE_COLS}, last_status, beats FROM devices ORDER BY last_seen DESC"
        ).fetchall()
        version = rules_version(c)
    out = []
    for r in rows:
        d = _device_row(r)
        # The admin sees devices, not people: no owner email here.
        d["status"] = json.loads(r[7]) if r[7] else None
        d["beats"] = r[8]
        d["seconds_since_seen"] = None if r[5] is None else int(now - r[5])
        out.append(d)
    return {"rules_version": version, "devices": out}


class StateIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    state: Literal["trusted", "amber"]


@router.post("/admin/devices/{device_id}/state")
def admin_set_state(device_id: str, body: StateIn, x_admin_token: str | None = Header(default=None)):
    require_admin(x_admin_token)
    check_device_id(device_id)
    with conn() as c:
        n = c.execute("UPDATE devices SET state=? WHERE device_id=?", (body.state, device_id)).rowcount
    if not n:
        raise HTTPException(404, "no such device")
    return {"device_id": device_id, "state": body.state}
