import json
import os
import tempfile

os.environ["AURA_RELAY_DB"] = os.path.join(tempfile.mkdtemp(), "adminpush.db")
os.environ["AURA_DEV_MODE"] = "1"
os.environ["AURA_MAX_DEVICES"] = "100"
for k in ("AURA_LLM_KEY", "AURA_LLM_PROVIDER", "SMTP_HOST", "AURA_ADMIN_TOKEN", "AURA_ADMIN_TOTP_SECRET", "AURA_FCM_SERVICE_ACCOUNT"):
    os.environ.pop(k, None)

import httpx  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

import admin_auth  # noqa: E402
import auth  # noqa: E402
import push  # noqa: E402
from main import app  # noqa: E402

c = TestClient(app)
ADMIN = "admin-token-for-tests-0123456789"
SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"  # RFC 6238 test key "12345678901234567890"


def hdr(email="me@x.com"):
    return {"Authorization": f"Bearer {auth.make_token(email)}"}


def reset_login():
    with admin_auth.conn() as db:
        db.execute("UPDATE admin_login SET fails=0, locked_until=0, last_counter=0 WHERE id='admin'")


def code_now(offset=0):
    import time

    return admin_auth.totp_at(SECRET, int(time.time() // 30) + offset)


# ---------- TOTP and admin login ----------


def test_totp_matches_rfc6238_vector():
    # RFC 6238 appendix B: T=59 s -> 94287082 (8 digits); 6 digits are the last 6.
    assert admin_auth.totp_at(SECRET, 59 // 30) == "287082"
    assert admin_auth.match_counter(SECRET, "287082", now=59) == 1
    assert admin_auth.match_counter(SECRET, "287082", now=59 + 30) == 1  # one step of drift allowed
    assert admin_auth.match_counter(SECRET, "287082", now=59 + 90) is None


def test_login_is_off_until_configured(monkeypatch):
    body = {"name": "Pushty", "token": ADMIN, "code": "123456"}
    assert c.post("/admin/login", json=body).status_code == 503
    monkeypatch.setenv("AURA_ADMIN_TOKEN", ADMIN)
    assert c.post("/admin/login", json=body).status_code == 503


def test_login_flow_and_raw_token_refused(monkeypatch):
    monkeypatch.setenv("AURA_ADMIN_TOKEN", ADMIN)
    monkeypatch.setenv("AURA_ADMIN_TOTP_SECRET", SECRET)
    reset_login()
    # With 2FA on, the raw token alone no longer opens admin routes.
    assert c.get("/admin/devices", headers={"X-Admin-Token": ADMIN}).status_code == 401
    assert c.post("/admin/login", json={"name": "Pushty", "token": "wrong", "code": code_now()}).status_code == 401
    assert c.post("/admin/login", json={"name": "Pushty", "token": ADMIN, "code": "000000"}).status_code in (401,)
    code = code_now()
    r = c.post("/admin/login", json={"name": "Pushty", "token": ADMIN, "code": code})
    assert r.status_code == 200 and r.json()["expires_in"] == 12 * 3600
    session = r.json()["session"]
    # The same code cannot be used twice.
    assert c.post("/admin/login", json={"name": "Pushty", "token": ADMIN, "code": code}).status_code == 401
    h = {"X-Admin-Token": session, "X-Admin-Name": "Someone Else"}
    assert c.get("/admin/devices", headers=h).status_code == 200
    # The audit trail names the logged-in admin, not a header anyone can type.
    c.put("/admin/rules/soft.login_test", json={"type": "soft", "value": 1}, headers=h)
    changes = c.get("/admin/rules/audit", headers=h).json()["changes"]
    assert next(x for x in changes if x["rule_id"] == "soft.login_test")["actor"] == "Pushty"


def test_sessions_expire_and_cannot_be_forged(monkeypatch):
    monkeypatch.setenv("AURA_ADMIN_TOKEN", ADMIN)
    monkeypatch.setenv("AURA_ADMIN_TOTP_SECRET", SECRET)
    old = admin_auth.make_session("Pushty", ttl=-1)
    assert c.get("/admin/devices", headers={"X-Admin-Token": old}).status_code == 401
    good = admin_auth.make_session("Pushty")
    tag, payload, sig = good.split(".")
    forged = f"{tag}.{payload}.{sig[:-2]}AA"
    assert c.get("/admin/devices", headers={"X-Admin-Token": forged}).status_code == 401
    # A user login token is not an admin session.
    assert c.get("/admin/devices", headers={"X-Admin-Token": auth.make_token("me@x.com")}).status_code == 401


def test_login_locks_after_five_wrong_tries(monkeypatch):
    monkeypatch.setenv("AURA_ADMIN_TOKEN", ADMIN)
    monkeypatch.setenv("AURA_ADMIN_TOTP_SECRET", SECRET)
    reset_login()
    for _ in range(5):
        assert c.post("/admin/login", json={"name": "x", "token": "bad", "code": "111111"}).status_code == 401
    r = c.post("/admin/login", json={"name": "Pushty", "token": ADMIN, "code": code_now()})
    assert r.status_code == 429
    reset_login()


def test_login_rejects_bad_names():
    assert c.post("/admin/login", json={"name": "<b>", "token": ADMIN, "code": "123456"}).status_code == 422


# ---------- push: hooks ----------


def capture(monkeypatch):
    sent = []
    monkeypatch.setattr(push, "send", lambda message, transport=None: sent.append(message) or True)
    return sent


def register(dev, push_token=None, email="me@x.com"):
    body = {"device_id": dev, "model": "Pixel 7", "app_version": "1.0.0"}
    if push_token:
        body["push_token"] = push_token
    return c.post("/v1/devices", json=body, headers=hdr(email))


def test_state_changes_push_to_the_phone(monkeypatch):
    monkeypatch.setenv("AURA_ADMIN_TOKEN", ADMIN)
    sent = capture(monkeypatch)
    register("dev-push-aaaaaaaaaaa1", push_token="fcm-token-1")
    c.post("/v1/devices/dev-push-aaaaaaaaaaa1/lock", headers=hdr())
    c.post("/admin/devices/dev-push-aaaaaaaaaaa1/state", json={"state": "red"}, headers={"X-Admin-Token": ADMIN})
    c.post("/v1/devices/dev-push-aaaaaaaaaaa1/wipe", json={"confirm": "WIPE"}, headers=hdr())
    assert [m["data"]["state"] for m in sent] == ["amber", "red", "black"]
    assert all(m["token"] == "fcm-token-1" and m["android"]["priority"] == "high" for m in sent)
    assert all(set(m["data"]) == {"type", "state"} for m in sent)  # nothing personal


def test_no_push_without_a_token_or_without_a_change(monkeypatch):
    monkeypatch.setenv("AURA_ADMIN_TOKEN", ADMIN)
    sent = capture(monkeypatch)
    register("dev-push-notoken-0001")
    c.post("/v1/devices/dev-push-notoken-0001/lock", headers=hdr())
    assert sent == []
    register("dev-push-same-state-1", push_token="fcm-token-2")
    c.post("/admin/devices/dev-push-same-state-1/state", json={"state": "trusted"}, headers={"X-Admin-Token": ADMIN})
    assert sent == []
    # A token sent later is kept, and re-registering without one does not erase it.
    register("dev-push-notoken-0001", push_token="fcm-token-3")
    register("dev-push-notoken-0001")
    c.post("/admin/devices/dev-push-notoken-0001/state", json={"state": "red"}, headers={"X-Admin-Token": ADMIN})
    assert sent[-1]["token"] == "fcm-token-3"


def test_rule_changes_push_to_topic(monkeypatch):
    monkeypatch.setenv("AURA_ADMIN_TOKEN", ADMIN)
    sent = capture(monkeypatch)
    v = c.put("/admin/rules/soft.push_test", json={"type": "soft", "value": 5}, headers={"X-Admin-Token": ADMIN}).json()["version"]
    d = c.delete("/admin/rules/soft.push_test", headers={"X-Admin-Token": ADMIN}).json()["version"]
    assert sent == [
        {"topic": "aura-rules", "data": {"type": "rules", "version": str(v)}},
        {"topic": "aura-rules", "data": {"type": "rules", "version": str(d)}},
    ]


# ---------- push: Firebase HTTP v1 client ----------


def fake_account():
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import rsa

    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    pem = key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())
    account = {
        "project_id": "aura-test",
        "client_email": "push@aura-test.iam.gserviceaccount.com",
        "private_key_id": "kid1",
        "private_key": pem.decode(),
        "token_uri": "https://oauth2.googleapis.com/token",
    }
    return account, key.public_key()


def test_jwt_is_signed_with_the_service_account_key():
    import base64

    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import padding

    account, public = fake_account()
    jwt = push.signed_jwt(account, now=1_000)
    head, body, sig = jwt.split(".")
    pad = lambda s: s + "=" * (-len(s) % 4)  # noqa: E731
    claims = json.loads(base64.urlsafe_b64decode(pad(body)))
    assert claims["iss"] == account["client_email"] and claims["exp"] == 4_600
    assert claims["scope"] == "https://www.googleapis.com/auth/firebase.messaging"
    public.verify(base64.urlsafe_b64decode(pad(sig)), f"{head}.{body}".encode(), padding.PKCS1v15(), hashes.SHA256())


def test_send_gets_a_token_then_posts_the_message(monkeypatch):
    account, _ = fake_account()
    monkeypatch.setenv("AURA_FCM_SERVICE_ACCOUNT", json.dumps(account))
    monkeypatch.setattr(push, "_cache", {"token": None, "exp": 0.0})
    calls = []

    def handler(request: httpx.Request):
        calls.append(request)
        if request.url.host == "oauth2.googleapis.com":
            return httpx.Response(200, json={"access_token": "ya29.test", "expires_in": 3600})
        return httpx.Response(200, json={"name": "projects/aura-test/messages/1"})

    transport = httpx.MockTransport(handler)
    assert push.send(push.state_message("fcm-token", "amber"), transport=transport) is True
    assert push.send(push.rules_message(7), transport=transport) is True
    hosts = [r.url.host for r in calls]
    assert hosts == ["oauth2.googleapis.com", "fcm.googleapis.com", "fcm.googleapis.com"]  # token cached
    fcm = calls[1]
    assert str(fcm.url) == "https://fcm.googleapis.com/v1/projects/aura-test/messages:send"
    assert fcm.headers["authorization"] == "Bearer ya29.test"
    assert json.loads(fcm.content)["message"]["data"] == {"type": "state", "state": "amber"}


def test_send_never_raises(monkeypatch):
    assert push.send({"topic": "x"}) is False  # not configured
    account, _ = fake_account()
    monkeypatch.setenv("AURA_FCM_SERVICE_ACCOUNT", json.dumps(account))
    monkeypatch.setattr(push, "_cache", {"token": None, "exp": 0.0})

    def boom(request):
        raise httpx.ConnectError("down")

    assert push.send({"topic": "x"}, transport=httpx.MockTransport(boom)) is False
    monkeypatch.setenv("AURA_FCM_SERVICE_ACCOUNT", "not json")
    assert push.send({"topic": "x"}) is False
