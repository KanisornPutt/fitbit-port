"""The local chat history (R4-15, Q3): conversations and their messages, kept in the
app's SQLite database so they can be reopened, searched and deleted.

This is the one place chat TEXT is stored (the usage log stays text-free). It is part
of the database file, so it is also in backups. A digest run is not a conversation and
never lands here.
"""

import json
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

from app.chat import actions
from app.chat.engine import ChatEvent, DoneEvent, ErrorEvent, TokenEvent, ToolEvent
from app.db.session import get_connection

TITLE_CHARS = 60


def _now() -> str:
    return datetime.now(UTC).isoformat()


def _title(text: str) -> str:
    text = " ".join(text.split())
    return text if len(text) <= TITLE_CHARS else text[: TITLE_CHARS - 1].rstrip() + "…"


def start_turn(
    conversation_id: str, message_id: str, message: str, model: str, context: list[dict]
) -> None:
    """Remember the conversation and the user's message before the run starts."""
    now = _now()
    with get_connection() as conn:
        # session_id stays '' until the engine reports one (see usage.set_session_id).
        conn.execute(
            "INSERT INTO chat_conversations (conversation_id, session_id, created_at, updated_at, model) "
            "VALUES (?, '', ?, ?, ?) ON CONFLICT(conversation_id) DO UPDATE SET "
            "updated_at = excluded.updated_at, model = excluded.model",
            (conversation_id, now, now, model),
        )
        conn.execute(
            "INSERT INTO chat_messages (id, conversation_id, role, text, created_at, context_json) "
            "VALUES (?, ?, 'user', ?, ?, ?)",
            (message_id, conversation_id, message, now, json.dumps(context) if context else None),
        )
        conn.commit()


@dataclass
class Turn:
    """What the assistant's side of one message looked like, built from the events."""

    text: str = ""
    tools: list[dict[str, str]] = field(default_factory=list)
    cap_reached: bool = False
    error: dict[str, str] | None = None
    finished: bool = False

    def add(self, ev: ChatEvent) -> None:
        if isinstance(ev, TokenEvent):
            self.text += ev.text
        elif isinstance(ev, ToolEvent):
            self.tools.append({"tool": ev.tool, "summary": ev.summary})
        elif isinstance(ev, DoneEvent):
            self.finished = True
            self.cap_reached = ev.cap_reached
        elif isinstance(ev, ErrorEvent):
            self.finished = True
            self.error = {"code": ev.code, "message": ev.message}


def finish_turn(conversation_id: str, message_id: str, turn: Turn) -> None:
    """Store the assistant's message, also for a run the user stopped (partial text)."""
    now = _now()
    with get_connection() as conn:
        conn.execute(
            "INSERT INTO chat_messages (id, conversation_id, role, text, created_at, tools_json, "
            "cap_reached, aborted, error_json) VALUES (?, ?, 'assistant', ?, ?, ?, ?, ?, ?)",
            (
                message_id, conversation_id, turn.text, now,
                json.dumps(turn.tools) if turn.tools else None,
                int(turn.cap_reached), int(not turn.finished),
                json.dumps(turn.error) if turn.error else None,
            ),
        )
        conn.execute(
            "UPDATE chat_conversations SET updated_at = ? WHERE conversation_id = ?",
            (now, conversation_id),
        )
        conn.commit()


def earlier(conversation_id: str, before: str, max_chars: int = 12_000) -> list[dict[str, str]]:
    """The messages before message `before`, oldest first, without empty ones: the newest
    that fit in `max_chars`. For a coach session that can't be resumed."""
    with get_connection() as conn:
        rows = conn.execute(
            "SELECT role, text FROM chat_messages WHERE conversation_id = ? AND text != '' "
            "AND rowid < (SELECT rowid FROM chat_messages WHERE id = ?) ORDER BY rowid DESC",
            (conversation_id, before),
        )
        kept: list[dict[str, str]] = []
        used = 0
        for role, text in rows:
            used += len(text)
            if used > max_chars:
                break
            kept.append({"role": role, "text": text})
    return kept[::-1]


_TITLE_SQL = (
    "(SELECT text FROM chat_messages m WHERE m.conversation_id = c.conversation_id "
    "AND m.role = 'user' ORDER BY m.created_at, m.rowid LIMIT 1)"
)


def list_conversations(q: str | None = None, limit: int = 50) -> list[dict]:
    where = "EXISTS (SELECT 1 FROM chat_messages m WHERE m.conversation_id = c.conversation_id)"
    params: list[Any] = []
    if q and q.strip():
        like = "%" + q.strip().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
        where += (
            f" AND ({_TITLE_SQL} LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM chat_messages m "
            "WHERE m.conversation_id = c.conversation_id AND m.text LIKE ? ESCAPE '\\'))"
        )
        params += [like, like]
    with get_connection() as conn:
        rows = conn.execute(
            f"SELECT c.conversation_id, {_TITLE_SQL}, c.created_at, c.updated_at, "
            "(SELECT COUNT(*) FROM chat_messages m WHERE m.conversation_id = c.conversation_id), "
            f"c.model FROM chat_conversations c WHERE {where} "
            "ORDER BY c.updated_at DESC, c.rowid DESC LIMIT ?",
            (*params, limit),
        ).fetchall()
    return [
        {"id": r[0], "title": _title(r[1] or ""), "created_at": r[2], "updated_at": r[3],
         "message_count": r[4], "model": r[5]}
        for r in rows
    ]


def get_conversation(conversation_id: str) -> dict | None:
    actions.expire_stale()
    with get_connection() as conn:
        conv = conn.execute(
            f"SELECT c.conversation_id, {_TITLE_SQL}, c.created_at, c.updated_at "
            "FROM chat_conversations c WHERE c.conversation_id = ?",
            (conversation_id,),
        ).fetchone()
        if conv is None:
            return None
        msgs = conn.execute(
            "SELECT id, role, text, created_at, context_json, tools_json, cap_reached, aborted, "
            "error_json FROM chat_messages WHERE conversation_id = ? ORDER BY created_at, rowid",
            (conversation_id,),
        ).fetchall()
        act_rows = conn.execute(
            f"SELECT {actions._COLUMNS} FROM chat_actions WHERE conversation_id = ? "
            "ORDER BY created_at, rowid",
            (conversation_id,),
        ).fetchall()
    by_message: dict[str, list[dict]] = {}
    for row in act_rows:
        by_message.setdefault(row[2], []).append(actions.row_to_action(row))
    messages = []
    for r in msgs:
        m: dict[str, Any] = {"id": r[0], "role": r[1], "text": r[2], "created_at": r[3]}
        if r[4]:
            m["context"] = json.loads(r[4])
        if r[5]:
            m["tools"] = json.loads(r[5])
        if by_message.get(r[0]):
            m["actions"] = by_message[r[0]]
        if r[6]:
            m["cap_reached"] = True
        if r[7]:
            m["aborted"] = True
        if r[8]:
            m["error"] = json.loads(r[8])
        messages.append(m)
    return {
        "id": conv[0], "title": _title(conv[1] or ""), "created_at": conv[2],
        "updated_at": conv[3], "messages": messages,
    }


def delete_conversation(conversation_id: str) -> None:
    """Messages, pending actions and the session mapping. Idempotent."""
    with get_connection() as conn:
        for table in ("chat_messages", "chat_actions", "chat_conversations"):
            conn.execute(f"DELETE FROM {table} WHERE conversation_id = ?", (conversation_id,))
        conn.commit()


def delete_all() -> None:
    with get_connection() as conn:
        for table in ("chat_messages", "chat_actions", "chat_conversations"):
            conn.execute(f"DELETE FROM {table}")
        conn.commit()
