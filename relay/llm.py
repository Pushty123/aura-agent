"""AURA smart replies: a thin, safe proxy to a language model.

The model key lives only in this server's environment (never in the app or the
repository). The app sends a short *summary* of patterns, never raw records,
names, emails or photos. This server adds the safety prompt itself, so the app
cannot override it, and it limits how often each account can call it.

Environment:
  AURA_LLM_PROVIDER  anthropic | gemini | openai   (openai = any OpenAI-compatible API)
  AURA_LLM_KEY       the provider API key
  AURA_LLM_MODEL     model name (defaults exist for anthropic and gemini)
  AURA_LLM_BASE_URL  only for provider=openai, e.g. https://api.groq.com/openai/v1
  AURA_LLM_PER_HOUR  requests per account per hour (default 30)
"""
import os
import re
import time

import httpx
from fastapi import APIRouter, Header, HTTPException
from pydantic import BaseModel, Field

from auth import conn, current_email

router = APIRouter(prefix="/v1", tags=["smart-replies"])

SYSTEM_PROMPT = (
    "You are AURA, a warm, practical wellness companion inside a personal health app. "
    "You can answer ANY everyday question about health and daily life: diet and meal ideas, "
    "protein and nutrition, how many steps or how much exercise to aim for, workouts, sleep habits, "
    "stress, hydration, study or work routines, and general knowledge questions.\n"
    "Rules:\n"
    "- Answer the question that was asked. Use general, widely accepted guidance for general questions. "
    "Do not steer every answer back to sleep or to the person's data.\n"
    "- The CONTEXT block holds the person's own recent numbers. Use it only when it is relevant, "
    "and only quote numbers that appear in it. Never invent personal statistics, dates or results.\n"
    "- Give concrete, practical steps (for example a short list of foods or a simple plan), "
    "with Indian food options where it fits.\n"
    "- You are a wellness tool, not a doctor. Do not diagnose, name prescription medicines or doses. "
    "For worrying symptoms, or any thought of self-harm, gently encourage talking to a doctor, "
    "a trusted person or a local helpline.\n"
    "- Keep answers under 150 words, in plain text that sounds natural when read aloud: "
    "no markdown, no tables, no emojis. Short numbered steps are fine.\n"
    "- If the context says the data is DEMO sample data, say so when you use it.\n"
    "- You cannot set alarms or change anything. If asked, say the person can type the command and confirm it."
)

MAX_CONTEXT = 4000
MAX_QUESTION = 500
EMAIL_RE = re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+")
PHONE_RE = re.compile(r"(?<!\d)(?:\+?\d[\s-]?){9,14}(?!\d)")


class Turn(BaseModel):
    role: str = Field(pattern="^(user|assistant)$")
    content: str = Field(max_length=MAX_QUESTION * 3)


class ChatIn(BaseModel):
    question: str = Field(min_length=1, max_length=MAX_QUESTION)
    context: str = Field(min_length=1, max_length=MAX_CONTEXT)
    history: list[Turn] = Field(default_factory=list, max_length=6)


def scrub(text: str) -> str:
    """Defence in depth: remove anything that looks like an email or a phone number."""
    return PHONE_RE.sub("[removed]", EMAIL_RE.sub("[removed]", text))


def configured() -> bool:
    return bool(os.environ.get("AURA_LLM_KEY") and os.environ.get("AURA_LLM_PROVIDER"))


def check_rate(email: str) -> None:
    limit = int(os.environ.get("AURA_LLM_PER_HOUR", "30"))
    now = time.time()
    with conn() as c:
        c.execute("CREATE TABLE IF NOT EXISTS llm_calls (email TEXT NOT NULL, ts REAL NOT NULL)")
        c.execute("DELETE FROM llm_calls WHERE ts < ?", (now - 3600,))
        n = c.execute("SELECT COUNT(*) FROM llm_calls WHERE email=?", (email,)).fetchone()[0]
        if n >= limit:
            raise HTTPException(429, "You have used all smart replies for this hour. Try again later.")
        c.execute("INSERT INTO llm_calls (email, ts) VALUES (?, ?)", (email, now))


def call_provider(system: str, messages: list[dict]) -> tuple[str, str]:
    """Returns (reply, model). Raises HTTPException with a safe message on failure."""
    provider = os.environ["AURA_LLM_PROVIDER"].lower()
    key = os.environ["AURA_LLM_KEY"]
    model = os.environ.get("AURA_LLM_MODEL", "")
    try:
        with httpx.Client(timeout=40) as http:
            if provider == "anthropic":
                model = model or "claude-haiku-5-5"
                r = http.post(
                    "https://api.anthropic.com/v1/messages",
                    headers={"x-api-key": key, "anthropic-version": "2023-06-01"},
                    json={"model": model, "max_tokens": 700, "system": system, "messages": messages},
                )
                r.raise_for_status()
                return "".join(b.get("text", "") for b in r.json()["content"]).strip(), model
            if provider == "gemini":
                model = model or "gemini-2.5-flash-lite"
                r = http.post(
                    f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
                    headers={"x-goog-api-key": key},
                    json={
                        "system_instruction": {"parts": [{"text": system}]},
                        "contents": [
                            {"role": "user" if m["role"] == "user" else "model", "parts": [{"text": m["content"]}]}
                            for m in messages
                        ],
                        "generationConfig": {"maxOutputTokens": 700},
                    },
                )
                r.raise_for_status()
                parts = r.json()["candidates"][0]["content"]["parts"]
                return "".join(p.get("text", "") for p in parts).strip(), model
            if provider == "openai":
                base = os.environ.get("AURA_LLM_BASE_URL", "https://api.openai.com/v1").rstrip("/")
                if not model:
                    raise HTTPException(503, "The server has no model name set (AURA_LLM_MODEL).")
                r = http.post(
                    f"{base}/chat/completions",
                    headers={"Authorization": f"Bearer {key}"},
                    json={
                        "model": model,
                        "max_tokens": 700,
                        "messages": [{"role": "system", "content": system}, *messages],
                    },
                )
                r.raise_for_status()
                return r.json()["choices"][0]["message"]["content"].strip(), model
    except HTTPException:
        raise
    except Exception:
        # Never leak provider details or the key.
        raise HTTPException(502, "The smart reply service did not answer. Please try again.")
    raise HTTPException(503, "The server's AI provider setting is not recognised.")


@router.get("/chat/status")
def status():
    return {"enabled": configured()}


@router.post("/chat")
def chat(body: ChatIn, authorization: str | None = Header(default=None)):
    email = current_email(authorization)
    if not configured():
        raise HTTPException(503, "Smart replies are not set up on this server yet.")
    check_rate(email)
    system = f"{SYSTEM_PROMPT}\n\nCONTEXT (the person's own summarised data):\n{scrub(body.context)}"
    messages = [{"role": t.role, "content": scrub(t.content)} for t in body.history]
    messages.append({"role": "user", "content": scrub(body.question)})
    reply, model = call_provider(system, messages)
    if not reply:
        raise HTTPException(502, "The smart reply service sent an empty answer. Please try again.")
    return {"reply": reply, "model": model}


# ---------- summaries: notification digest and morning briefing ----------

SUMMARY_PROMPTS = {
    "notifications": (
        "You are AURA, a phone assistant. Summarise the person's held notifications in at most 3 short sentences. "
        "Say what matters first (deadlines, people waiting for a reply), then group the rest by app with counts. "
        "Say 'nothing urgent' if nothing needs action. Use ONLY the ITEMS below; never invent anything."
    ),
    "briefing": (
        "You are AURA, a phone assistant giving a spoken morning briefing. In under 80 words, cover the day's "
        "events with times, anything due, the weather and the commute, then end with one short friendly line. "
        "It will be read aloud: no lists, no markdown, no emoji. Use ONLY the ITEMS below; never invent anything."
    ),
}
TONES = {
    "casual": "Sound casual and friendly, like a close friend.",
    "formal": "Sound polite and professional.",
    "short": "Be as brief as possible.",
}


class SummaryItem(BaseModel):
    source: str = Field(min_length=1, max_length=40)  # app name, or calendar / weather / tasks / commute
    text: str = Field(min_length=1, max_length=300)


class SummaryIn(BaseModel):
    kind: str = Field(pattern="^(notifications|briefing)$")
    items: list[SummaryItem] = Field(min_length=1, max_length=60)
    tone: str = Field(default="casual", pattern="^(casual|formal|short)$")


def fallback_summary(kind: str, items: list[SummaryItem]) -> str:
    """No AI configured or the provider failed: a plain, honest summary."""
    if kind == "briefing":
        return " ".join(f"{i.source.capitalize()}: {i.text.rstrip('.')}." for i in items[:8])
    counts: dict[str, int] = {}
    for i in items:
        counts[i.source] = counts.get(i.source, 0) + 1
    parts = ", ".join(f"{n} from {src}" for src, n in sorted(counts.items(), key=lambda kv: -kv[1]))
    total = len(items)
    return f"{total} notification{'s' if total != 1 else ''}: {parts}."


@router.post("/summarize")
def summarize(body: SummaryIn, authorization: str | None = Header(default=None)):
    email = current_email(authorization)
    if not configured():
        return {"summary": fallback_summary(body.kind, body.items), "model": "rules"}
    check_rate(email)
    system = f"{SUMMARY_PROMPTS[body.kind]} {TONES[body.tone]}"
    listing = "\n".join(f"- [{scrub(i.source)}] {scrub(i.text)}" for i in body.items)
    try:
        reply, model = call_provider(system, [{"role": "user", "content": f"ITEMS:\n{listing}"}])
    except HTTPException:
        reply, model = "", "rules"
    if not reply:
        return {"summary": fallback_summary(body.kind, body.items), "model": "rules"}
    return {"summary": reply, "model": model}


# ---------- drafts: email and message writer (Work 2) ----------

GUARDRAIL_TEXT = {
    "no_impersonation": "Write only as the user. Never pretend to be any other real person or organisation.",
    "no_medical_diagnosis": "Never diagnose or give medical treatment advice.",
    "no_legal_advice": "Never give legal advice.",
    "no_offensive_content": "Never write insults, threats, harassment or hateful content; if asked, write a calm, polite version instead.",
}

DRAFT_PROMPT = (
    "You are AURA's writing helper. You draft ONE {channel} that the user will review before sending; "
    "you never send anything and never say that it was sent. The recipient is the user's {recipient}.\n"
    "Match the user's style:\n{style}\n"
    "Rules:\n{rules}\n"
    "- Write only the message itself: no notes, no options, no markdown.\n"
    "{format}"
)
EMAIL_FORMAT = "- Start with one line 'SUBJECT: <short subject>', then a blank line, then the email body."
MESSAGE_FORMAT = "- Write it like a chat message: short, no subject line."


class StyleProfile(BaseModel):
    """Numbers and short markers that describe how the user writes. Never message text."""

    model_config = {"extra": "forbid"}
    avg_sentence_words: float = Field(default=12, ge=1, le=60)
    formality: float = Field(default=0.5, ge=0, le=1)  # 0 casual, 1 formal
    emoji_rate: float = Field(default=0, ge=0, le=1)  # emoji per sentence, capped
    brevity: str = Field(default="medium", pattern="^(short|medium|long)$")
    language: str = Field(default="en", pattern="^(en|hinglish)$")
    greeting: str | None = Field(default=None, max_length=20, pattern=r"^[A-Za-z ,!.']{1,20}$")
    signoff: str | None = Field(default=None, max_length=20, pattern=r"^[A-Za-z ,!.']{1,20}$")


class DraftIn(BaseModel):
    instruction: str = Field(min_length=3, max_length=500)
    channel: str = Field(default="email", pattern="^(email|message)$")
    recipient: str = Field(default="other", pattern="^(professor|work|friend|family|other)$")
    style: StyleProfile = Field(default_factory=StyleProfile)
    sender_name: str | None = Field(default=None, max_length=40)


def describe_style(s: StyleProfile) -> str:
    tone = "formal" if s.formality >= 0.66 else "casual" if s.formality <= 0.33 else "friendly but polite"
    lines = [
        f"- Tone: {tone}. Length: {s.brevity}. Sentences of about {round(s.avg_sentence_words)} words.",
        "- Emoji: " + ("none." if s.emoji_rate < 0.05 else "sometimes, like the user does." if s.emoji_rate < 0.5 else "often."),
    ]
    if s.language == "hinglish":
        lines.append("- Write in Hinglish (Hindi words in Latin letters mixed with English), as the user does.")
    if s.greeting:
        lines.append(f"- The user usually opens with: {s.greeting}")
    if s.signoff:
        lines.append(f"- The user usually signs off with: {s.signoff}")
    return "\n".join(lines)


def current_guardrails() -> list[str]:
    """The ai.guardrails rule from the Mother, so the admin can change it without a release."""
    ids = list(GUARDRAIL_TEXT)
    try:
        with conn() as c:
            row = c.execute("SELECT value FROM rules WHERE id='ai.guardrails' AND deleted=0").fetchone()
        if row:
            import json

            ids = [str(x) for x in json.loads(row[0])]
    except Exception:
        pass  # rules table not created yet: fall back to the built-in list
    return [GUARDRAIL_TEXT.get(i, i.replace("_", " ").capitalize() + ".") for i in ids]


def split_subject(text: str) -> tuple[str | None, str]:
    m = re.match(r"\s*SUBJECT:\s*(.+?)\s*\n+(.*)", text, re.S | re.I)
    if not m:
        return None, text.strip()
    return m.group(1).strip(), m.group(2).strip()


@router.post("/draft")
def draft(body: DraftIn, authorization: str | None = Header(default=None)):
    email = current_email(authorization)
    if not configured():
        raise HTTPException(503, "Drafting needs the AI to be set up on this server.")
    check_rate(email)
    rules = "\n".join(f"- {g}" for g in current_guardrails())
    if body.sender_name:
        rules += f"\n- The user's name is {scrub(body.sender_name)}."
    system = DRAFT_PROMPT.format(
        channel="email" if body.channel == "email" else "chat message",
        recipient={"other": "contact"}.get(body.recipient, body.recipient),
        style=describe_style(body.style),
        rules=rules,
        format=EMAIL_FORMAT if body.channel == "email" else MESSAGE_FORMAT,
    )
    reply, model = call_provider(system, [{"role": "user", "content": scrub(body.instruction)}])
    if not reply:
        raise HTTPException(502, "The writing service sent an empty draft. Please try again.")
    subject, text = split_subject(reply) if body.channel == "email" else (None, reply.strip())
    return {"subject": subject, "body": text, "model": model, "needs_approval": True}
