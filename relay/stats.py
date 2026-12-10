"""AURA opt-in anonymous usage stats (Tier 3).

Only phones whose user switched on "Help improve AURA" call this. The server stores
daily totals per event, for example "voice.command, ok, 42". It does not store the
account, the device, any text, or any time finer than a day.

To stop one account from flooding the totals, each account may send a few batches
a day. That limit is kept under a keyed hash of (account, day), so the next day it
cannot be linked back to the account, and old days are deleted.

Environment:
  AURA_STATS_PER_DAY   batches per account per day (default 24)
"""
import hashlib
import hmac
import os
import re
import time

from fastapi import APIRouter, Header, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field

from auth import conn as auth_conn
from auth import current_email, server_secret
from mother import require_admin

router = APIRouter(tags=["stats"])

# Event names start with a known area, then a short action: "focus.override", "call.blocked".
AREAS = ("voice", "mode", "focus", "call", "notif", "briefing", "draft", "automation", "proactive", "maps", "cleanup")
EVENT_RE = re.compile(r"^(" + "|".join(AREAS) + r")\.[a-z][a-z0-9_]{0,31}$")


def conn():
    c = auth_conn()
    c.execute(
        "CREATE TABLE IF NOT EXISTS stats (day TEXT NOT NULL, event TEXT NOT NULL, ok INTEGER NOT NULL, "
        "n INTEGER NOT NULL, PRIMARY KEY (day, event, ok))"
    )
    c.execute("CREATE TABLE IF NOT EXISTS stats_quota (key TEXT PRIMARY KEY, day TEXT NOT NULL, n INTEGER NOT NULL)")
    return c


def today() -> str:
    return time.strftime("%Y-%m-%d", time.gmtime())


class Counter(BaseModel):
    model_config = ConfigDict(extra="forbid")
    event: str
    ok: bool = True
    n: int = Field(default=1, ge=1, le=1000)


class StatsIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    counters: list[Counter] = Field(min_length=1, max_length=50)


@router.post("/v1/stats")
def add_stats(body: StatsIn, authorization: str | None = Header(default=None)):
    email = current_email(authorization)
    bad = [x.event for x in body.counters if not EVENT_RE.match(x.event)]
    if bad:
        raise HTTPException(400, f"Unknown event name: {bad[0]}. Use area.action, areas: {', '.join(AREAS)}")
    day = today()
    key = hmac.new(server_secret(), f"{email}|{day}".encode(), hashlib.sha256).hexdigest()
    limit = int(os.environ.get("AURA_STATS_PER_DAY", "24"))
    with conn() as c:
        c.execute("DELETE FROM stats_quota WHERE day <> ?", (day,))
        row = c.execute("SELECT n FROM stats_quota WHERE key=?", (key,)).fetchone()
        if row and row[0] >= limit:
            raise HTTPException(429, "Enough stats for today, thank you.")
        if row:
            c.execute("UPDATE stats_quota SET n=n+1 WHERE key=?", (key,))
        else:
            c.execute("INSERT INTO stats_quota (key, day, n) VALUES (?,?,1)", (key, day))
        for x in body.counters:
            ok = 1 if x.ok else 0
            done = c.execute(
                "UPDATE stats SET n=n+? WHERE day=? AND event=? AND ok=?", (x.n, day, x.event, ok)
            ).rowcount
            if not done:
                c.execute("INSERT INTO stats (day, event, ok, n) VALUES (?,?,?,?)", (day, x.event, ok, x.n))
    return {"accepted": len(body.counters)}


@router.get("/admin/stats")
def admin_stats(days: int = Query(default=7, ge=1, le=90), x_admin_token: str | None = Header(default=None)):
    require_admin(x_admin_token)
    since = time.strftime("%Y-%m-%d", time.gmtime(time.time() - (days - 1) * 86400))
    with conn() as c:
        rows = c.execute("SELECT event, ok, SUM(n) FROM stats WHERE day >= ? GROUP BY event, ok", (since,)).fetchall()
    totals: dict[str, dict] = {}
    for event, ok, n in rows:
        t = totals.setdefault(event, {"event": event, "ok": 0, "failed": 0})
        t["ok" if ok else "failed"] += int(n)
    out = []
    for t in sorted(totals.values(), key=lambda t: -(t["ok"] + t["failed"])):
        t["success_rate"] = round(t["ok"] / (t["ok"] + t["failed"]), 3)
        out.append(t)
    return {"since": since, "events": out}
