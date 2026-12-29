"""Confirm-first writes from chat (R4-14, FR-034/FR-036).

The coach may only *propose* a write. The engine never runs it: it hands the call to
`create_pending`, which validates it, works out a plain-words summary and the
before/after, and stores a `chat_actions` row. Nothing is written to the coach tools'
tables until the user confirms in the app (`confirm`), which runs the same
`coach_tools` function the MCP server uses (notes get `source="chat"`).
"""

import json
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

from pydantic import ValidationError

from app import coach_tools
from app.chat.engine import CONFIRM_TOOLS
from app.coach_tools import journal as journal_tools
from app.coach_tools import notes as note_tools
from app.coach_tools.reads import InvalidDateError, _parse_day
from app.db.session import get_connection
from app.metrics import goals as goal_metrics

ACTION_TTL = timedelta(hours=24)
_COLUMNS = (
    "id, conversation_id, message_id, kind, details_json, before_json, after_json, "
    "summary, status, created_at, decided_at"
)
_VALIDATION_ERRORS = (
    ValueError, LookupError, InvalidDateError, ValidationError, TypeError, AttributeError
)


class ActionInvalidError(ValueError):
    """The proposed write is not valid; the message says why, in words for the model."""


class ActionNotFoundError(LookupError):
    pass


class ActionConflictError(Exception):
    """Already decided, or expired. `status` is what it is now."""

    def __init__(self, status: str):
        super().__init__(f"This action is already {status}.")
        self.status = status


@dataclass
class Prepared:
    kind: str
    details: dict[str, Any]
    summary: str
    before: Any
    after: Any


def _now() -> datetime:
    return datetime.now(UTC)


def _quote(text: str, limit: int = 140) -> str:
    text = " ".join(text.split())
    return text if len(text) <= limit else text[: limit - 1] + "…"


def _number(value: float) -> str:
    return f"{value:,.0f}" if float(value).is_integer() else f"{value:,.2f}".rstrip("0")


# --- prepare: validate and describe, never write -------------------------------------


def _prepare_save_note(args: dict) -> Prepared:
    text = str(args.get("note") or "").strip()
    kind = args.get("kind") or "note"
    if not text:
        raise ActionInvalidError("The note is empty.")
    if len(text) > note_tools.NOTE_MAX_CHARS:
        raise ActionInvalidError(
            f"The note is {len(text)} characters; the limit is {note_tools.NOTE_MAX_CHARS}."
        )
    if kind not in note_tools.KINDS:
        raise ActionInvalidError(f"Unknown kind {kind!r}; use note, try or insight.")
    day = args.get("date")
    for_date = _parse_day(day).isoformat() if day else coach_day()
    details: dict[str, Any] = {"note": text, "kind": kind}
    if day:
        details["date"] = day
    label = {"try": "a try", "insight": "an insight"}.get(kind, "a note")
    return Prepared(
        "save_coach_note", details,
        f"Save to Coach notes as {label}: {_quote(text)}",
        None, {"note": text, "kind": kind, "for_date": for_date},
    )


def coach_day() -> str:
    from app.api._queries import today_str

    return today_str()


def _prepare_update_note(args: dict) -> Prepared:
    note_id, status = args.get("id"), args.get("status")
    if isinstance(note_id, bool) or not isinstance(note_id, int):
        raise ActionInvalidError("id must be a whole number from get_coach_notes.")
    if status not in ("done", "skipped"):
        raise ActionInvalidError("status must be done or skipped.")
    note = note_tools.get_coach_note(note_id)
    if note["kind"] != "try":
        raise ActionInvalidError(f"Coach note {note_id} is an observation: only tries have a status.")
    before = {"id": note_id, "note": note["note"], "status": note["status"]}
    return Prepared(
        "update_coach_note", {"id": note_id, "status": status},
        f"Mark this try as {status}: {_quote(note['note'])}",
        before, {**before, "status": status},
    )


def _clock_text(minutes: float) -> str:
    """1:30 AM style, for the confirmation card."""
    minutes = int(minutes)
    hours, mins = divmod(minutes, 60)
    return f"{(hours % 12) or 12}:{mins:02d} {'AM' if hours < 12 else 'PM'}"


def _goal_phrase(metric: str, target: float, days: int | None) -> str:
    """"bedtime goal of 1:30 AM, 5 nights a week" / "steps goal of 10,000 on 5 days a week"."""
    name = metric.replace("_", " ")
    if metric in goal_metrics.TIME_METRICS:
        if not days:  # RD-01: an every-day time goal
            return f"{name} goal of {_clock_text(target)} every day"
        return f"{name} goal of {_clock_text(target)}, {days} {'night' if days == 1 else 'nights'} a week"
    if metric in goal_metrics.WEEKLY_METRICS and not days:
        return f"{name} goal of {_number(target)} a week"
    text = f"{name} goal of {_number(target)}"
    return text + (f" on {days} {'day' if days == 1 else 'days'} a week" if days else "")


def _kind_name(kind: str) -> str:
    return {"every_day": "every-day", "days_a_week": "days-a-week", "weekly_total": "weekly-total"}.get(kind, "")


def _prepare_set_goal(args: dict) -> Prepared:
    from app.coach_tools.goal_writes import parse_target, plan_set_goal

    metric = args.get("metric")
    try:
        target = parse_target(metric, args.get("target"))
    except goal_metrics.InvalidGoalError as exc:
        raise ActionInvalidError(str(exc)) from exc
    kind, days_arg = args.get("kind"), args.get("days_per_week")
    with get_connection() as conn:
        current, _kind, new_days = plan_set_goal(conn, metric, kind, days_arg)
    goal_metrics.validate_goal(metric, target, new_days)
    details = {"metric": metric, "target": target}
    if kind is not None:
        details["kind"] = kind
    if days_arg is not None:
        details["days_per_week"] = days_arg
    after = {"metric": metric, "target": target, **({"days_per_week": new_days} if new_days else {})}
    if current is None:
        return Prepared("set_goal", details, f"Set a {_goal_phrase(metric, target, new_days)}", None, after)
    before = {
        "metric": metric,
        "target": current["target"],
        **({"days_per_week": current["days_per_week"]} if current["days_per_week"] else {}),
    }
    name = metric.replace("_", " ")
    if metric in goal_metrics.TIME_METRICS:
        if current["days_per_week"]:
            change = f"{_clock_text(current['target'])}, {current['days_per_week']} nights a week to {_clock_text(target)}, {new_days} nights a week"
            label = ""  # the text already says "nights a week"
        else:
            change = f"{_clock_text(current['target'])} to {_clock_text(target)}"
            label = "every-day"
    else:
        was = "following your weekly target" if current.get("follow_target") or current["target"] is None else _number(current["target"])
        change = f"{was} to {_number(target)}"
        if new_days != current["days_per_week"]:
            change += f", {new_days} days a week"
        label = _kind_name(current["kind"])
    return Prepared("set_goal", details, f"Change your {label + ' ' if label else ''}{name} goal from {change}", before, after)


_JOURNAL_FIELDS = (
    "date", "felt_rating", "caffeine", "alcohol", "late_meal", "stress", "gym", "note",
    "mood_tags", "factors",
)


def _existing_journal(date_str: str) -> dict | None:
    with get_connection() as conn:
        row = conn.execute("SELECT entry_json FROM journal WHERE date = ?", (date_str,)).fetchone()
        if row is None:
            return None
        entry = json.loads(row[0])
        entry["mood_tags"] = journal_tools._mood_tags_for_date(conn, date_str)
        entry["factors"] = journal_tools._factors_for_date(conn, date_str)
    return {"date": date_str, **entry}


def _prepare_log_journal(args: dict) -> Prepared:
    # None means "not given", as in log_journal: the saved value is kept.
    details = {k: args[k] for k in _JOURNAL_FIELDS if args.get(k) is not None}
    if "date" not in details or "felt_rating" not in details:
        raise ActionInvalidError("date (YYYY-MM-DD) and felt_rating (1-5) are required.")
    tags, facs = journal_tools.validate_journal_vocabulary(
        details.get("mood_tags"), details.get("factors")
    )
    entry = journal_tools.JournalEntry(**{k: v for k, v in details.items()
                                          if k not in ("mood_tags", "factors")})
    date_str = entry.date.isoformat()
    before = _existing_journal(date_str)
    entry = journal_tools.keep_saved_fields(entry, before)
    after = entry.model_dump(mode="json", exclude={"mood_tags", "factors"})
    after["mood_tags"] = tags if "mood_tags" in details else (before or {}).get("mood_tags", [])
    after["factors"] = facs if "factors" in details else (before or {}).get("factors", [])
    feeling = dict(journal_tools.MOODS)[entry.felt_rating].lower()
    habits = [label.lower() for key, label in journal_tools.HABITS if getattr(entry, key)]
    parts = [f"felt {entry.felt_rating}/5 ({feeling})", *habits]
    verb = "Update" if before else "Log"
    return Prepared(
        "log_journal", {**details, "date": date_str},
        f"{verb} your journal for {date_str}: {', '.join(parts)}",
        before, after,
    )


_PREPARERS = {
    "save_coach_note": _prepare_save_note,
    "update_coach_note": _prepare_update_note,
    "set_goal": _prepare_set_goal,
    "log_journal": _prepare_log_journal,
}


def prepare(kind: str, args: dict[str, Any]) -> Prepared:
    """Validate a proposed write and describe it. Raises ActionInvalidError."""
    if kind not in CONFIRM_TOOLS:
        raise ActionInvalidError(f"{kind} can't be done from chat.")
    if not isinstance(args, dict):
        raise ActionInvalidError("The tool arguments must be an object.")
    try:
        return _PREPARERS[kind](args)
    except ActionInvalidError:
        raise
    except _VALIDATION_ERRORS as exc:
        raise ActionInvalidError(_error_text(exc)) from exc


def _error_text(exc: Exception) -> str:
    if isinstance(exc, ValidationError):
        return "; ".join(f"{'.'.join(map(str, e['loc']))}: {e['msg']}" for e in exc.errors())
    return str(exc) or exc.__class__.__name__


def validation_message(kind: str, args: dict[str, Any]) -> str | None:
    """For `ChatRequest.validate_write`: None if the write is valid, else why not."""
    try:
        prepare(kind, args)
    except ActionInvalidError as exc:
        return str(exc)
    return None


# --- store ------------------------------------------------------------------------------


def create_pending(conversation_id: str, message_id: str, kind: str, args: dict) -> dict:
    """Validate and store a proposed write as pending; returns the SSE `confirm` fields."""
    p = prepare(kind, args)
    action_id = str(uuid.uuid4())
    with get_connection() as conn:
        conn.execute(
            f"INSERT INTO chat_actions ({_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, NULL)",
            (
                action_id, conversation_id, message_id, kind, json.dumps(p.details),
                json.dumps(p.before), json.dumps(p.after), p.summary, _now().isoformat(),
            ),
        )
        conn.commit()
    return {
        "action_id": action_id, "kind": kind, "summary": p.summary, "details": p.details,
        "before": p.before, "after": p.after,
    }


def row_to_action(row) -> dict:
    return {
        "action_id": row[0], "kind": row[3], "summary": row[7],
        "details": json.loads(row[4]), "before": json.loads(row[5] or "null"),
        "after": json.loads(row[6] or "null"), "status": row[8],
    }


def expire_stale() -> None:
    cutoff = (_now() - ACTION_TTL).isoformat()
    with get_connection() as conn:
        conn.execute(
            "UPDATE chat_actions SET status = 'expired', decided_at = ? "
            "WHERE status = 'pending' AND created_at < ?",
            (_now().isoformat(), cutoff),
        )
        conn.commit()


def _get(action_id: str):
    with get_connection() as conn:
        return conn.execute(
            f"SELECT {_COLUMNS} FROM chat_actions WHERE id = ?", (action_id,)
        ).fetchone()


def _claim(action_id: str, status: str) -> bool:
    """Atomically move pending -> `status`; False if someone else got there first."""
    with get_connection() as conn:
        cur = conn.execute(
            "UPDATE chat_actions SET status = ?, decided_at = ? WHERE id = ? AND status = 'pending'",
            (status, _now().isoformat(), action_id),
        )
        conn.commit()
        return cur.rowcount == 1


def _release(action_id: str) -> None:
    with get_connection() as conn:
        conn.execute(
            "UPDATE chat_actions SET status = 'pending', decided_at = NULL WHERE id = ?",
            (action_id,),
        )
        conn.commit()


def _load_pending(action_id: str):
    expire_stale()
    row = _get(action_id)
    if row is None:
        raise ActionNotFoundError(action_id)
    if row[8] != "pending":
        raise ActionConflictError(row[8])
    return row


def execute(kind: str, details: dict[str, Any]) -> dict:
    """Run the write through coach_tools (the user said yes)."""
    if kind == "save_coach_note":
        return coach_tools.save_coach_note(
            details["note"], details.get("date"), source="chat", kind=details.get("kind", "note")
        )
    if kind == "update_coach_note":
        return coach_tools.update_coach_note(details["id"], details["status"])
    if kind == "set_goal":
        return coach_tools.set_goal(
            details["metric"], details["target"], details.get("kind"), details.get("days_per_week")
        )
    if kind == "log_journal":
        return coach_tools.log_journal(**details)
    raise ActionInvalidError(f"{kind} can't be done from chat.")


def confirm(action_id: str) -> dict:
    """Execute a pending action. Raises ActionNotFoundError, ActionConflictError (already
    decided or expired) or ActionInvalidError (no longer valid; it stays pending)."""
    row = _load_pending(action_id)
    if not _claim(action_id, "done"):
        raise ActionConflictError((_get(action_id) or row)[8])
    try:
        return execute(row[3], json.loads(row[4]))
    except _VALIDATION_ERRORS as exc:
        _release(action_id)
        raise ActionInvalidError(_error_text(exc)) from exc
    except Exception:
        _release(action_id)
        raise


def reject(action_id: str) -> None:
    row = _load_pending(action_id)
    if not _claim(action_id, "rejected"):
        raise ActionConflictError((_get(action_id) or row)[8])
