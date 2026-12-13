"""The chat usage log (R4-10) and the conversation → Claude Code session map.

The log holds counts and timings only. The question and the answer are never stored
here (see docs/guides/coach-chat-engine.md).
"""

import json
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta

from app.api._queries import TZ
from app.db.session import get_connection

_COLUMNS = (
    "id, started_at, model, num_turns, tools, tool_count, duration_ms, duration_api_ms, "
    "cost_usd, input_tokens, output_tokens, terminal_reason, cap_reached, aborted, "
    "error_code, rate_limit_5h, rate_limit_7d, conversation_id, run_kind"
)


@dataclass
class UsageRecord:
    started_at: str
    model: str
    tools: list[str] = field(default_factory=list)
    num_turns: int | None = None
    duration_ms: int | None = None
    duration_api_ms: int | None = None
    cost_usd: float | None = None
    input_tokens: int | None = None
    output_tokens: int | None = None
    terminal_reason: str | None = None
    cap_reached: bool = False
    aborted: bool = False
    error_code: str | None = None
    rate_limit_5h: float | None = None
    rate_limit_7d: float | None = None
    conversation_id: str | None = None
    run_kind: str = "chat"
    """`chat` (a dashboard message), `digest` (the morning digest, R4-11) or `page_note` (R4-23)."""


def log_usage(rec: UsageRecord) -> None:
    with get_connection() as conn:
        conn.execute(
            "INSERT INTO chat_usage (started_at, model, num_turns, tools, tool_count, duration_ms, "
            "duration_api_ms, cost_usd, input_tokens, output_tokens, terminal_reason, cap_reached, "
            "aborted, error_code, rate_limit_5h, rate_limit_7d, conversation_id, run_kind) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                rec.started_at, rec.model, rec.num_turns, json.dumps(rec.tools), len(rec.tools),
                rec.duration_ms, rec.duration_api_ms, rec.cost_usd, rec.input_tokens,
                rec.output_tokens, rec.terminal_reason, int(rec.cap_reached), int(rec.aborted),
                rec.error_code, rec.rate_limit_5h, rec.rate_limit_7d, rec.conversation_id,
                rec.run_kind,
            ),
        )
        conn.commit()


def get_session_id(conversation_id: str) -> str | None:
    with get_connection() as conn:
        row = conn.execute(
            "SELECT session_id FROM chat_conversations WHERE conversation_id = ?",
            (conversation_id,),
        ).fetchone()
    return (row[0] or None) if row else None


def set_session_id(conversation_id: str, session_id: str) -> None:
    """Remember which engine session continues this conversation (the row usually
    already exists: history creates it with an empty session)."""
    now = datetime.now(UTC).isoformat()
    with get_connection() as conn:
        conn.execute(
            "INSERT INTO chat_conversations (conversation_id, session_id, created_at, updated_at) "
            "VALUES (?, ?, ?, ?) ON CONFLICT(conversation_id) DO UPDATE SET "
            "session_id = excluded.session_id, updated_at = excluded.updated_at",
            (conversation_id, session_id, now, now),
        )
        conn.commit()


def usage_report(days: int, limit: int = 1000) -> dict:
    """Log rows of the last `days` local days (newest first) and per-day totals."""
    today = datetime.now(TZ).date()
    first = today - timedelta(days=days - 1)
    cutoff = datetime.combine(first, datetime.min.time(), tzinfo=TZ).astimezone(UTC).isoformat()
    with get_connection() as conn:
        rows = conn.execute(
            f"SELECT {_COLUMNS} FROM chat_usage WHERE started_at >= ? "
            "ORDER BY started_at DESC, id DESC LIMIT ?",
            (cutoff, limit),
        ).fetchall()
    entries = []
    totals = {
        (first + timedelta(days=i)).isoformat(): {
            "date": (first + timedelta(days=i)).isoformat(),
            "chats": 0, "digests": 0, "page_notes": 0, "weekly_reviews": 0, "turns": 0, "tool_calls": 0, "cost_usd": 0.0,
            "capped": 0, "aborted": 0, "errors": 0,
        }
        for i in range(days)
    }
    for r in rows:
        entry = {
            "id": r[0], "started_at": r[1], "model": r[2], "num_turns": r[3],
            "tools": json.loads(r[4] or "[]"), "tool_count": r[5], "duration_ms": r[6],
            "duration_api_ms": r[7], "cost_usd": r[8], "input_tokens": r[9],
            "output_tokens": r[10], "terminal_reason": r[11], "cap_reached": bool(r[12]),
            "aborted": bool(r[13]), "error_code": r[14], "rate_limit_5h": r[15],
            "rate_limit_7d": r[16], "conversation_id": r[17], "run_kind": r[18],
        }
        entries.append(entry)
        day = datetime.fromisoformat(r[1]).astimezone(TZ).date().isoformat()
        t = totals.get(day)
        if t is None or entry["error_code"] == "busy":
            continue
        t[{"digest": "digests", "page_note": "page_notes", "weekly": "weekly_reviews"}.get(entry["run_kind"], "chats")] += 1
        t["turns"] += r[3] or 0
        t["tool_calls"] += r[5] or 0
        t["cost_usd"] = round(t["cost_usd"] + (r[8] or 0.0), 4)
        t["capped"] += int(entry["cap_reached"])
        t["aborted"] += int(entry["aborted"])
        t["errors"] += int(entry["error_code"] is not None)
    return {"days": days, "entries": entries, "daily": list(totals.values())}
