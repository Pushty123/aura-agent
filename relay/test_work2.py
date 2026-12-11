import os
import tempfile

os.environ["AURA_RELAY_DB"] = os.path.join(tempfile.mkdtemp(), "work2.db")
os.environ["AURA_DEV_MODE"] = "1"
for k in ("AURA_LLM_KEY", "AURA_LLM_PROVIDER", "SMTP_HOST", "AURA_ADMIN_TOKEN"):
    os.environ.pop(k, None)

from fastapi.testclient import TestClient  # noqa: E402

import auth  # noqa: E402
import llm  # noqa: E402
from main import app  # noqa: E402

c = TestClient(app)
ADMIN = "admin-token-for-tests-0123456789"


def hdr(email="me@x.com"):
    return {"Authorization": f"Bearer {auth.make_token(email)}"}


DRAFT = {
    "instruction": "Ask Professor Sharma to move tomorrow's meeting to Thursday, keep it short",
    "channel": "email",
    "recipient": "professor",
    "style": {"formality": 0.8, "brevity": "short", "signoff": "Thanks"},
    "sender_name": "Pushty",
}


def enable(monkeypatch, reply, seen):
    monkeypatch.setenv("AURA_LLM_KEY", "k")
    monkeypatch.setenv("AURA_LLM_PROVIDER", "anthropic")

    def fake(system, messages):
        seen.append((system, messages))
        return reply, "test-model"

    monkeypatch.setattr(llm, "call_provider", fake)


# ---------- drafts ----------


def test_draft_needs_login_and_ai():
    assert c.post("/v1/draft", json=DRAFT).status_code == 401
    assert c.post("/v1/draft", json=DRAFT, headers=hdr()).status_code == 503


def test_email_draft_splits_subject_and_follows_style(monkeypatch):
    seen = []
    enable(monkeypatch, "SUBJECT: Moving our meeting\n\nProfessor,\nCould we meet Thursday instead?\nThanks,\nPushty", seen)
    r = c.post("/v1/draft", json=DRAFT, headers=hdr("d1@x.com")).json()
    assert r == {
        "subject": "Moving our meeting",
        "body": "Professor,\nCould we meet Thursday instead?\nThanks,\nPushty",
        "model": "test-model",
        "needs_approval": True,
    }
    system, messages = seen[0]
    assert "Tone: formal" in system and "Length: short" in system and "signs off with: Thanks" in system
    assert "never send anything" in system and "Never pretend to be any other real person" in system
    assert "professor" in system and "Pushty" in system
    assert messages == [{"role": "user", "content": DRAFT["instruction"]}]


def test_message_draft_has_no_subject_and_scrubs(monkeypatch):
    seen = []
    enable(monkeypatch, "  running 10 min late, sorry!  ", seen)
    body = {"instruction": "tell rahul (rahul@mail.com, 98765 43210) I'm late", "channel": "message", "recipient": "friend",
            "style": {"formality": 0.1, "language": "hinglish", "emoji_rate": 0.6}}
    r = c.post("/v1/draft", json=body, headers=hdr("d2@x.com")).json()
    assert r["subject"] is None and r["body"] == "running 10 min late, sorry!"
    system, messages = seen[0]
    assert "Hinglish" in system and "Tone: casual" in system and "chat message" in system
    assert "rahul@mail.com" not in messages[0]["content"] and "98765" not in messages[0]["content"]


def test_draft_rejects_message_text_in_style(monkeypatch):
    seen = []
    enable(monkeypatch, "x", seen)
    bad_style = {**DRAFT, "style": {"sample": "hey bro whats up"}}
    assert c.post("/v1/draft", json=bad_style, headers=hdr("d3@x.com")).status_code == 422
    bad_greeting = {**DRAFT, "style": {"greeting": "Hi, call me at 98765"}}
    assert c.post("/v1/draft", json=bad_greeting, headers=hdr("d3@x.com")).status_code == 422
    assert c.post("/v1/draft", json={**DRAFT, "channel": "sms"}, headers=hdr("d3@x.com")).status_code == 422


def test_draft_uses_admin_guardrails(monkeypatch):
    monkeypatch.setenv("AURA_ADMIN_TOKEN", ADMIN)
    c.put("/admin/rules/ai.guardrails", json={"type": "ai", "value": ["no_legal_advice", "no_politics"]},
          headers={"X-Admin-Token": ADMIN})
    seen = []
    enable(monkeypatch, "SUBJECT: Hi\n\nHello", seen)
    c.post("/v1/draft", json=DRAFT, headers=hdr("d4@x.com"))
    system = seen[0][0]
    assert "Never give legal advice." in system and "No politics." in system
    assert "diagnose" not in system


# ---------- stats ----------


def admin_stats():
    return c.get("/admin/stats", headers={"X-Admin-Token": ADMIN}).json()


def test_stats_are_counted_without_identity(monkeypatch):
    monkeypatch.setenv("AURA_ADMIN_TOKEN", ADMIN)
    body = {"counters": [{"event": "voice.command", "n": 3}, {"event": "voice.command", "ok": False}, {"event": "focus.override", "n": 2}]}
    assert c.post("/v1/stats", json=body, headers=hdr("s1@x.com")).json() == {"accepted": 3}
    assert c.post("/v1/stats", json={"counters": [{"event": "voice.command", "n": 5}]}, headers=hdr("s2@x.com")).status_code == 200
    events = {e["event"]: e for e in admin_stats()["events"]}
    assert events["voice.command"] == {"event": "voice.command", "ok": 8, "failed": 1, "success_rate": 0.889}
    assert events["focus.override"]["ok"] == 2
    # Nothing that identifies a person is stored.
    import stats

    with stats.conn() as db:
        dump = str(db.execute("SELECT * FROM stats").fetchall()) + str(db.execute("SELECT * FROM stats_quota").fetchall())
    assert "s1@x.com" not in dump and "s2@x.com" not in dump


def test_stats_reject_free_text_and_unknown_fields():
    assert c.post("/v1/stats", json={"counters": [{"event": "Called Mom"}]}, headers=hdr()).status_code == 400
    assert c.post("/v1/stats", json={"counters": [{"event": "banking.login"}]}, headers=hdr()).status_code == 400
    assert c.post("/v1/stats", json={"counters": [{"event": "voice.command", "text": "hi"}]}, headers=hdr()).status_code == 422
    assert c.post("/v1/stats", json={"counters": []}, headers=hdr()).status_code == 422
    assert c.post("/v1/stats", json={"counters": [{"event": "voice.command"}]}).status_code == 401


def test_stats_daily_quota(monkeypatch):
    monkeypatch.setenv("AURA_STATS_PER_DAY", "2")
    body = {"counters": [{"event": "call.blocked"}]}
    assert c.post("/v1/stats", json=body, headers=hdr("q@x.com")).status_code == 200
    assert c.post("/v1/stats", json=body, headers=hdr("q@x.com")).status_code == 200
    assert c.post("/v1/stats", json=body, headers=hdr("q@x.com")).status_code == 429
    assert c.post("/v1/stats", json=body, headers=hdr("other@x.com")).status_code == 200


def test_admin_stats_needs_token(monkeypatch):
    monkeypatch.setenv("AURA_ADMIN_TOKEN", ADMIN)
    assert c.get("/admin/stats").status_code == 401
