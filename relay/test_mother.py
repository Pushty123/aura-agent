import os
import tempfile

os.environ["AURA_RELAY_DB"] = os.path.join(tempfile.mkdtemp(), "mother.db")
os.environ["AURA_DEV_MODE"] = "1"
os.environ["AURA_MAX_DEVICES"] = "100"  # many tests register phones under one test account
for k in ("AURA_LLM_KEY", "AURA_LLM_PROVIDER", "SMTP_HOST", "AURA_ADMIN_TOKEN"):
    os.environ.pop(k, None)

from fastapi.testclient import TestClient  # noqa: E402

import auth  # noqa: E402
import llm  # noqa: E402
import mother  # noqa: E402
from main import app  # noqa: E402

c = TestClient(app)
ADMIN = "admin-token-for-tests-0123456789"


def hdr(email="me@x.com"):
    return {"Authorization": f"Bearer {auth.make_token(email)}"}


def adm():
    return {"X-Admin-Token": ADMIN}


def register(dev, email="me@x.com", **extra):
    body = {"device_id": dev, "model": "Pixel 7", "app_version": "1.0.0", **extra}
    return c.post("/v1/devices", json=body, headers=hdr(email))


def beat(dev, email="me@x.com", **extra):
    body = {"device_id": dev, "app_version": "1.0.0", **extra}
    return c.post("/v1/heartbeat", json=body, headers=hdr(email))


# ---------- devices ----------


def test_register_needs_login_and_a_strong_id():
    assert c.post("/v1/devices", json={"device_id": "a" * 20, "model": "x", "app_version": "1"}).status_code == 401
    assert register("short").status_code == 400


def test_register_list_and_reregister():
    r = register("dev-aaaaaaaaaaaaaaaa1")
    assert r.status_code == 200
    j = r.json()
    assert j["state"] == "trusted" and j["rules_version"] >= 1 and j["heartbeat_seconds"] == 60
    # Registering again updates instead of duplicating.
    assert register("dev-aaaaaaaaaaaaaaaa1", app_version="1.1.0").status_code == 200
    devs = c.get("/v1/devices", headers=hdr()).json()["devices"]
    mine = [d for d in devs if d["device_id"] == "dev-aaaaaaaaaaaaaaaa1"]
    assert len(mine) == 1 and mine[0]["app_version"] == "1.1.0"


def test_cannot_take_or_see_someone_elses_device():
    register("dev-owned-by-alice-01", email="alice@x.com")
    assert register("dev-owned-by-alice-01", email="bob@x.com").status_code == 409
    assert beat("dev-owned-by-alice-01", email="bob@x.com").status_code == 404
    assert c.delete("/v1/devices/dev-owned-by-alice-01", headers=hdr("bob@x.com")).status_code == 404
    assert all(d["device_id"] != "dev-owned-by-alice-01" for d in c.get("/v1/devices", headers=hdr("bob@x.com")).json()["devices"])


def test_device_limit(monkeypatch):
    monkeypatch.setenv("AURA_MAX_DEVICES", "2")
    assert register("lim-aaaaaaaaaaaaaaa1", email="lim@x.com").status_code == 200
    assert register("lim-aaaaaaaaaaaaaaa2", email="lim@x.com").status_code == 200
    assert register("lim-aaaaaaaaaaaaaaa3", email="lim@x.com").status_code == 429


def test_rejects_unknown_fields_on_register():
    r = register("dev-extra-field-0001", contacts=["Mom"])
    assert r.status_code == 422


def test_remove_device():
    register("dev-remove-me-000001")
    assert c.delete("/v1/devices/dev-remove-me-000001", headers=hdr()).json() == {"deleted": "dev-remove-me-000001"}
    assert beat("dev-remove-me-000001").status_code == 404


# ---------- heartbeat ----------


def test_heartbeat_unregistered_is_404():
    assert beat("dev-never-registered-1").status_code == 404


def test_heartbeat_reports_rules_change_and_interval():
    register("dev-beat-aaaaaaaaaaa1")
    r = beat("dev-beat-aaaaaaaaaaa1", rules_version=0, status={"errors": 1, "active_parts": ["focus", "call_filter"], "mode": "office", "battery": 80})
    assert r.status_code == 200
    j = r.json()
    assert j["state"] == "trusted" and j["rules_changed"] is True and j["next_in"] == 60
    r = beat("dev-beat-aaaaaaaaaaa1", rules_version=j["rules_version"], idle=True)
    assert r.json()["rules_changed"] is False and r.json()["next_in"] == 15 * 60


def test_heartbeat_refuses_personal_content():
    register("dev-beat-aaaaaaaaaaa2")
    # Unknown fields are rejected, both at the top and inside status.
    assert beat("dev-beat-aaaaaaaaaaa2", location="12.97,77.59").status_code == 422
    assert beat("dev-beat-aaaaaaaaaaa2", status={"last_message": "hi mom"}).status_code == 422
    # Part names must be short identifiers, not free text.
    assert beat("dev-beat-aaaaaaaaaaa2", status={"active_parts": ["Called Mom at 9"]}).status_code == 400
    assert beat("dev-beat-aaaaaaaaaaa2", status={"mode": "party"}).status_code == 422


def test_owner_can_lock_but_not_unlock():
    register("dev-lost-phone-000001")
    assert c.post("/v1/devices/dev-lost-phone-000001/lock", headers=hdr()).json()["state"] == "amber"
    assert beat("dev-lost-phone-000001").json()["state"] == "amber"
    # Re-registering does not clear amber.
    assert register("dev-lost-phone-000001").json()["state"] == "amber"


# ---------- rules ----------


def test_default_rules_and_since():
    j = c.get("/v1/rules").json()
    ids = {r["id"] for r in j["rules"]}
    assert {"hard.no_sms", "hard.deny_apps", "soft.min_confidence", "ai.guardrails"} <= ids
    assert c.get(f"/v1/rules?since={j['version']}").json()["rules"] == []


def test_admin_is_off_without_token_and_checks_it(monkeypatch):
    assert c.get("/admin/devices", headers=adm()).status_code == 503
    monkeypatch.setenv("AURA_ADMIN_TOKEN", ADMIN)
    assert c.get("/admin/devices").status_code == 401
    assert c.get("/admin/devices", headers={"X-Admin-Token": "wrong"}).status_code == 401
    assert c.get("/admin/devices", headers=adm()).status_code == 200


def test_admin_rule_change_reaches_phones(monkeypatch):
    monkeypatch.setenv("AURA_ADMIN_TOKEN", ADMIN)
    register("dev-rules-aaaaaaaaaa1")
    v0 = beat("dev-rules-aaaaaaaaaa1").json()["rules_version"]
    r = c.put("/admin/rules/soft.max_lock_minutes", json={"type": "soft", "value": 120}, headers=adm())
    assert r.status_code == 200 and r.json()["version"] == v0 + 1
    hb = beat("dev-rules-aaaaaaaaaa1", rules_version=v0).json()
    assert hb["rules_changed"] is True
    changed = c.get(f"/v1/rules?since={v0}").json()["rules"]
    assert changed == [{"id": "soft.max_lock_minutes", "version": v0 + 1, "type": "soft", "value": 120, "note": None, "deleted": False}]
    # Delete leaves a tombstone so older phones learn about it.
    d = c.delete("/admin/rules/soft.max_lock_minutes", headers=adm()).json()
    tomb = c.get(f"/v1/rules?since={v0 + 1}").json()["rules"]
    assert tomb[0]["id"] == "soft.max_lock_minutes" and tomb[0]["deleted"] is True and d["version"] == v0 + 2
    assert c.put("/admin/rules/Bad Id!", json={"type": "soft", "value": 1}, headers=adm()).status_code == 400


def test_admin_sees_devices_without_owner_and_can_lock_and_clear(monkeypatch):
    monkeypatch.setenv("AURA_ADMIN_TOKEN", ADMIN)
    register("dev-admin-view-00001", email="carol@x.com")
    beat("dev-admin-view-00001", email="carol@x.com", status={"errors": 2, "active_parts": ["voice"]})
    devs = c.get("/admin/devices", headers=adm()).json()["devices"]
    d = next(x for x in devs if x["device_id"] == "dev-admin-view-00001")
    assert "owner" not in d and "carol@x.com" not in str(d)
    assert d["status"]["errors"] == 2 and d["beats"] == 1 and d["seconds_since_seen"] >= 0
    url = "/admin/devices/dev-admin-view-00001/state"
    assert c.post(url, json={"state": "amber"}, headers=adm()).status_code == 200
    assert beat("dev-admin-view-00001", email="carol@x.com").json()["state"] == "amber"
    assert c.post(url, json={"state": "trusted"}, headers=adm()).status_code == 200
    assert beat("dev-admin-view-00001", email="carol@x.com").json()["state"] == "trusted"
    assert c.post(url, json={"state": "purple"}, headers=adm()).status_code == 422
    assert c.post("/admin/devices/dev-does-not-exist-01/state", json={"state": "amber"}, headers=adm()).status_code == 404


# ---------- summaries ----------

NOTIFS = {
    "kind": "notifications",
    "items": [
        {"source": "WhatsApp", "text": "Rahul: plan for tomorrow?"},
        {"source": "WhatsApp", "text": "Rahul: call me rahul@mail.com"},
        {"source": "Gmail", "text": "Assignment due Friday"},
    ],
}


def test_summarize_needs_login():
    assert c.post("/v1/summarize", json=NOTIFS).status_code == 401


def test_summarize_without_ai_uses_plain_fallback():
    r = c.post("/v1/summarize", json=NOTIFS, headers=hdr())
    assert r.status_code == 200
    assert r.json() == {"summary": "3 notifications: 2 from WhatsApp, 1 from Gmail.", "model": "rules"}
    b = c.post("/v1/summarize", json={"kind": "briefing", "items": [{"source": "weather", "text": "24 C, rain at 3 PM"}]}, headers=hdr())
    assert b.json()["summary"] == "Weather: 24 C, rain at 3 PM."


def test_summarize_with_ai_scrubs_and_uses_tone(monkeypatch):
    monkeypatch.setenv("AURA_LLM_KEY", "k")
    monkeypatch.setenv("AURA_LLM_PROVIDER", "anthropic")
    seen = []

    def fake(system, messages):
        seen.append((system, messages))
        return ("Rahul wants to plan tomorrow; assignment due Friday.", "test-model")

    monkeypatch.setattr(llm, "call_provider", fake)
    r = c.post("/v1/summarize", json={**NOTIFS, "tone": "formal"}, headers=hdr("ai@x.com"))
    assert r.json() == {"summary": "Rahul wants to plan tomorrow; assignment due Friday.", "model": "test-model"}
    system, messages = seen[0]
    assert "polite and professional" in system
    assert "rahul@mail.com" not in messages[0]["content"] and "[removed]" in messages[0]["content"]


def test_summarize_falls_back_when_provider_fails(monkeypatch):
    monkeypatch.setenv("AURA_LLM_KEY", "k")
    monkeypatch.setenv("AURA_LLM_PROVIDER", "anthropic")

    def boom(system, messages):
        raise llm.HTTPException(502, "down")

    monkeypatch.setattr(llm, "call_provider", boom)
    r = c.post("/v1/summarize", json=NOTIFS, headers=hdr("fail@x.com"))
    assert r.status_code == 200 and r.json()["model"] == "rules"


def test_summarize_validates_input():
    assert c.post("/v1/summarize", json={"kind": "email", "items": NOTIFS["items"]}, headers=hdr()).status_code == 422
    assert c.post("/v1/summarize", json={"kind": "notifications", "items": []}, headers=hdr()).status_code == 422
    too_many = {"kind": "notifications", "items": [{"source": "x", "text": "y"}] * 61}
    assert c.post("/v1/summarize", json=too_many, headers=hdr()).status_code == 422


# ---------- kill switch ----------


def _age_state(dev, seconds):
    """Pretend the device entered its current state `seconds` ago."""
    with mother.conn() as db:
        db.execute("UPDATE devices SET state_since=state_since-? WHERE device_id=?", (seconds, dev))


def test_amber_escalates_to_red_when_not_cleared(monkeypatch):
    monkeypatch.setenv("AURA_AMBER_ESCALATE_SECONDS", "600")
    register("dev-escalate-0000001")
    c.post("/v1/devices/dev-escalate-0000001/lock", headers=hdr())
    _age_state("dev-escalate-0000001", 599)
    assert beat("dev-escalate-0000001").json()["state"] == "amber"
    _age_state("dev-escalate-0000001", 2)
    assert beat("dev-escalate-0000001").json()["state"] == "red"


def test_escalation_can_be_switched_off(monkeypatch):
    monkeypatch.setenv("AURA_AMBER_ESCALATE_SECONDS", "0")
    register("dev-no-escalate-00001")
    c.post("/v1/devices/dev-no-escalate-00001/lock", headers=hdr())
    _age_state("dev-no-escalate-00001", 99999)
    assert beat("dev-no-escalate-00001").json()["state"] == "amber"


def test_failed_integrity_check_goes_amber():
    register("dev-rooted-phone-0001")
    r = beat("dev-rooted-phone-0001", status={"integrity_ok": False}).json()
    assert r["state"] == "amber" and r["wipe"] is False


def test_red_device_cannot_escape_by_deleting_or_reregistering(monkeypatch):
    monkeypatch.setenv("AURA_ADMIN_TOKEN", ADMIN)
    register("dev-red-aaaaaaaaaaaa1")
    c.post("/admin/devices/dev-red-aaaaaaaaaaaa1/state", json={"state": "red"}, headers=adm())
    assert c.delete("/v1/devices/dev-red-aaaaaaaaaaaa1", headers=hdr()).status_code == 403
    assert register("dev-red-aaaaaaaaaaaa1").json()["state"] == "red"
    # Owner lock does not lower the level.
    assert c.post("/v1/devices/dev-red-aaaaaaaaaaaa1/lock", headers=hdr()).json()["state"] == "red"
    assert c.post("/admin/devices/dev-red-aaaaaaaaaaaa1/state", json={"state": "trusted"}, headers=adm()).status_code == 200
    assert beat("dev-red-aaaaaaaaaaaa1").json()["state"] == "trusted"


def test_owner_wipe_flow(monkeypatch):
    monkeypatch.setenv("AURA_ADMIN_TOKEN", ADMIN)
    register("dev-stolen-phone-0001")
    url = "/v1/devices/dev-stolen-phone-0001"
    assert c.post(url + "/wiped", headers=hdr()).status_code == 409  # nobody asked it to wipe
    assert c.post(url + "/wipe", json={}, headers=hdr()).status_code == 422
    assert c.post(url + "/wipe", json={"confirm": "WIPE"}, headers=hdr()).json()["state"] == "black"
    hb = beat("dev-stolen-phone-0001").json()
    assert hb["state"] == "black" and hb["wipe"] is True
    # A wipe cannot be taken back, even by an admin.
    assert c.post("/admin/devices/dev-stolen-phone-0001/state", json={"state": "trusted"}, headers=adm()).status_code == 409
    assert c.post(url + "/wiped", headers=hdr()).json() == {"device_id": "dev-stolen-phone-0001", "wiped": True}
    assert beat("dev-stolen-phone-0001").status_code == 404
    events = c.get("/admin/events", headers=adm()).json()["events"]
    mine = [(e["from"], e["to"], e["by"]) for e in events if e["device_id"] == "dev-stolen-phone-0001"]
    assert ("trusted", "black", "owner") in mine and ("black", "wiped", "device") in mine


def test_fast_heartbeats_are_answered_but_not_stored(monkeypatch):
    monkeypatch.setenv("AURA_ADMIN_TOKEN", ADMIN)
    register("dev-fast-beats-000001")
    for _ in range(5):
        assert beat("dev-fast-beats-000001").status_code == 200
    d = next(x for x in c.get("/admin/devices", headers=adm()).json()["devices"] if x["device_id"] == "dev-fast-beats-000001")
    assert d["beats"] == 1


# ---------- rules audit ----------


def test_rule_changes_are_audited(monkeypatch):
    monkeypatch.setenv("AURA_ADMIN_TOKEN", ADMIN)
    h = {**adm(), "X-Admin-Name": "Pushty"}
    c.put("/admin/rules/soft.audit_test", json={"type": "soft", "value": 1}, headers=h)
    c.put("/admin/rules/soft.audit_test", json={"type": "soft", "value": 2}, headers=h)
    c.delete("/admin/rules/soft.audit_test", headers=adm())
    changes = [x for x in c.get("/admin/rules/audit", headers=adm()).json()["changes"] if x["rule_id"] == "soft.audit_test"]
    assert [(x["action"], x["from"], x["to"], x["actor"]) for x in changes] == [
        ("delete", 2, None, "admin"),
        ("update", 1, 2, "Pushty"),
        ("create", None, 1, "Pushty"),
    ]
    bad = {**adm(), "X-Admin-Name": "<script>"}
    assert c.put("/admin/rules/soft.audit_test", json={"type": "soft", "value": 3}, headers=bad).status_code == 400
