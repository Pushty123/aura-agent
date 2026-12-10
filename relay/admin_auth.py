"""Founder login for the admin routes: admin token + 6-digit code from an authenticator app.

Without AURA_ADMIN_TOTP_SECRET the admin routes accept the raw AURA_ADMIN_TOKEN in the
X-Admin-Token header (fine on a laptop). With it set, the raw token alone is refused:
POST /admin/login with the token, your name and the current 6-digit code, and send the
session it returns as X-Admin-Token. Sessions last 12 hours and carry your name, which
goes into the audit trail.

Set up once (prints a secret to put in Render, and a link/QR text for the app):
    python admin_auth.py setup

Environment:
  AURA_ADMIN_TOKEN        the admin password-like token (Render generates it)
  AURA_ADMIN_TOTP_SECRET  base32 secret shared with your authenticator app
"""
import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import struct
import sys
import time

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from auth import conn as auth_conn
from auth import server_secret

router = APIRouter(tags=["admin-login"])

SESSION_TTL = 12 * 3600
STEP = 30
MAX_FAILS = 5
LOCK_SECONDS = 300
NAME_RE = r"^[A-Za-z0-9 ._-]{1,40}$"


# ---------- TOTP (RFC 6238, the same codes Google Authenticator shows) ----------


def totp_at(secret_b32: str, counter: int) -> str:
    key = base64.b32decode(secret_b32.upper() + "=" * (-len(secret_b32) % 8))
    digest = hmac.new(key, struct.pack(">Q", counter), hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    code = (struct.unpack(">I", digest[offset : offset + 4])[0] & 0x7FFFFFFF) % 1_000_000
    return f"{code:06d}"


def match_counter(secret_b32: str, code: str, now: float | None = None) -> int | None:
    """Returns the time step the code belongs to (allowing one step of clock drift), or None."""
    now = time.time() if now is None else now
    here = int(now // STEP)
    for counter in (here - 1, here, here + 1):
        if hmac.compare_digest(totp_at(secret_b32, counter), code):
            return counter
    return None


def totp_enabled() -> bool:
    return bool(os.environ.get("AURA_ADMIN_TOTP_SECRET"))


# ---------- sessions ----------


def _b64(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).decode().rstrip("=")


def _sign(payload: str) -> str:
    return _b64(hmac.new(server_secret() + b"|admin", payload.encode(), hashlib.sha256).digest())


def make_session(name: str, ttl: int = SESSION_TTL) -> str:
    payload = _b64(json.dumps({"n": name, "x": int(time.time()) + ttl}).encode())
    return f"s1.{payload}.{_sign(payload)}"


def read_session(token: str) -> str | None:
    """Returns the admin's name for a valid, unexpired session, else None."""
    try:
        tag, payload, sig = token.split(".", 2)
        if tag != "s1" or not hmac.compare_digest(sig, _sign(payload)):
            return None
        data = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
        return data["n"] if data["x"] >= time.time() else None
    except Exception:
        return None


# ---------- login ----------


def conn():
    c = auth_conn()
    c.execute(
        "CREATE TABLE IF NOT EXISTS admin_login (id TEXT PRIMARY KEY, fails INTEGER NOT NULL, "
        "locked_until REAL NOT NULL, last_counter INTEGER NOT NULL)"
    )
    if not c.execute("SELECT 1 FROM admin_login WHERE id='admin'").fetchone():
        c.execute("INSERT INTO admin_login (id, fails, locked_until, last_counter) VALUES ('admin', 0, 0, 0)")
    return c


class LoginIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(pattern=NAME_RE)
    token: str = Field(min_length=1, max_length=512)
    code: str = Field(pattern=r"^\d{6}$")


@router.post("/admin/login")
def admin_login(body: LoginIn):
    expected = os.environ.get("AURA_ADMIN_TOKEN")
    secret = os.environ.get("AURA_ADMIN_TOTP_SECRET")
    if not expected or not secret:
        raise HTTPException(503, "Admin login needs AURA_ADMIN_TOKEN and AURA_ADMIN_TOTP_SECRET on the server.")
    now = time.time()
    with conn() as c:
        fails, locked, last_counter = c.execute(
            "SELECT fails, locked_until, last_counter FROM admin_login WHERE id='admin'"
        ).fetchone()
        if locked > now:
            raise HTTPException(429, f"Too many wrong tries. Wait {int(locked - now) + 1} seconds.")
        token_ok = hmac.compare_digest(body.token.encode(), expected.encode())
        counter = match_counter(secret, body.code, now)
        if not token_ok or counter is None or counter <= last_counter:
            # A code can be used once only, so a code seen over someone's shoulder is useless.
            fails += 1
            lock = now + LOCK_SECONDS if fails >= MAX_FAILS else 0
            c.execute(
                "UPDATE admin_login SET fails=?, locked_until=? WHERE id='admin'", (0 if lock else fails, lock)
            )
            c.commit()
            raise HTTPException(401, "Admin token or code is not right.")
        c.execute("UPDATE admin_login SET fails=0, locked_until=0, last_counter=? WHERE id='admin'", (counter,))
    return {"session": make_session(body.name), "expires_in": SESSION_TTL, "name": body.name}


def check_admin(token: str | None) -> str | None:
    """Used by require_admin. Returns the session name when 2FA is on; None when it is off."""
    if not totp_enabled():
        return None
    name = read_session(token or "")
    if not name:
        raise HTTPException(401, "Log in at /admin/login with your admin token and 6-digit code.")
    return name


# ---------- one-time setup helper ----------


def setup() -> None:
    secret = base64.b32encode(secrets.token_bytes(20)).decode().rstrip("=")
    uri = f"otpauth://totp/AURA%20Admin?secret={secret}&issuer=AURA&digits=6&period={STEP}"
    print("1. In Render, add the environment variable:")
    print(f"   AURA_ADMIN_TOTP_SECRET = {secret}")
    print("2. In Google Authenticator / Microsoft Authenticator: Add account -> Enter a setup key,")
    print(f"   key: {secret}  (time based)")
    print(f"   or turn this link into a QR code: {uri}")
    print("3. Keep the secret private. Anyone with it and the admin token can log in.")


if __name__ == "__main__" and sys.argv[1:] == ["setup"]:
    setup()
elif __name__ == "__main__":
    print("usage: python admin_auth.py setup")
