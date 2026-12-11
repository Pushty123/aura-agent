"""Instant push from the Mother to phones with Firebase Cloud Messaging (FCM HTTP v1).

Phones still learn everything on their next heartbeat (within 60 s). Push only makes
it instant: a lock or wipe reaches a phone in seconds, and a rules change tells phones
to fetch new rules. Messages carry no personal data: only the kind and the state or
rules version. If push is not set up, or Firebase fails, nothing else is affected.

Set up:
  1. Firebase console -> your project -> Project settings -> Service accounts ->
     Generate new private key (a JSON file).
  2. Put the whole JSON file content into the Render variable AURA_FCM_SERVICE_ACCOUNT.
  3. The Android app sends its FCM token as `push_token` in POST /v1/devices and
     subscribes to the topic "aura-rules".

Environment:
  AURA_FCM_SERVICE_ACCOUNT   service account JSON (the whole file content)
"""
import base64
import json
import os
import threading
import time

import httpx

RULES_TOPIC = "aura-rules"
SCOPE = "https://www.googleapis.com/auth/firebase.messaging"
_cache: dict = {"token": None, "exp": 0.0}
_lock = threading.Lock()


def configured() -> bool:
    return bool(os.environ.get("AURA_FCM_SERVICE_ACCOUNT"))


def _account() -> dict:
    return json.loads(os.environ["AURA_FCM_SERVICE_ACCOUNT"])


def _b64(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).decode().rstrip("=")


def signed_jwt(account: dict, now: int | None = None) -> str:
    """A Google OAuth assertion signed with the service account key (RS256)."""
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import padding

    now = int(time.time()) if now is None else now
    header = {"alg": "RS256", "typ": "JWT", "kid": account.get("private_key_id", "")}
    claims = {
        "iss": account["client_email"],
        "scope": SCOPE,
        "aud": account.get("token_uri", "https://oauth2.googleapis.com/token"),
        "iat": now,
        "exp": now + 3600,
    }
    signing_input = f"{_b64(json.dumps(header).encode())}.{_b64(json.dumps(claims).encode())}"
    key = serialization.load_pem_private_key(account["private_key"].encode(), password=None)
    sig = key.sign(signing_input.encode(), padding.PKCS1v15(), hashes.SHA256())
    return f"{signing_input}.{_b64(sig)}"


def access_token(http: httpx.Client) -> str:
    with _lock:
        if _cache["token"] and _cache["exp"] - 60 > time.time():
            return _cache["token"]
        account = _account()
        r = http.post(
            account.get("token_uri", "https://oauth2.googleapis.com/token"),
            data={"grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer", "assertion": signed_jwt(account)},
        )
        r.raise_for_status()
        j = r.json()
        _cache["token"], _cache["exp"] = j["access_token"], time.time() + int(j.get("expires_in", 3600))
        return _cache["token"]


def send(message: dict, transport: httpx.BaseTransport | None = None) -> bool:
    """Sends one FCM message. Returns False (never raises) if push is off or fails."""
    if not configured():
        return False
    try:
        with httpx.Client(timeout=10, transport=transport) as http:
            token = access_token(http)
            project = _account()["project_id"]
            r = http.post(
                f"https://fcm.googleapis.com/v1/projects/{project}/messages:send",
                headers={"Authorization": f"Bearer {token}"},
                json={"message": message},
            )
            return r.status_code == 200
    except Exception:
        return False


def state_message(push_token: str, state: str) -> dict:
    # Data-only and high priority, so the app wakes up and acts even in the background.
    return {"token": push_token, "data": {"type": "state", "state": state}, "android": {"priority": "high"}}


def rules_message(version: int) -> dict:
    return {"topic": RULES_TOPIC, "data": {"type": "rules", "version": str(version)}}


def push_state(push_token: str | None, state: str) -> bool:
    return bool(push_token) and send(state_message(push_token, state))


def push_rules(version: int) -> bool:
    return send(rules_message(version))
