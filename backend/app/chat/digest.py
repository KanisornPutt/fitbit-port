"""The morning digest (R4-11, Q5): once a day, after last night's sleep has synced, the
coach writes one short note into `coach_notes` (`source = digest`).

It reuses the chat engine (`run_logged`) with Sonnet, the same read-only tools and turn
cap, and logs the run in `chat_usage` as `run_kind = digest`. It only ever starts from
`maybe_run_digest()`, which the sync hook calls after a sync; page loads never do.
On by default; Settings -> Coach turns it off (`coach_digest_enabled`).
"""

import asyncio
import logging
import re
from datetime import UTC, datetime

from app import app_settings
from app.api._queries import today_str
from app.chat.engine import ChatEngine, ChatRequest, DoneEvent, ErrorEvent, TokenEvent
from app.chat.service import run_logged
from app.coach_tools.notes import NOTE_MAX_CHARS, save_coach_note
from app.coach_tools.reads import _main_sleep
from app.config import settings
from app.db.session import get_connection

logger = logging.getLogger(__name__)

ENABLED_KEY = "coach_digest_enabled"
ATTEMPT_DATE_KEY = "digest_attempt_date"
ATTEMPTS_KEY = "digest_attempts"
LAST_RUN_KEY = "digest_last_run_at"
LAST_STATUS_KEY = "digest_last_status"
MODEL = "sonnet"
MAX_ATTEMPTS_PER_DAY = 3
MAX_WORDS = 80

DIGEST_PROMPT = """\
Write today's morning digest for the dashboard's Today page. Use the tools to read \
today's recovery and last night's sleep (today's sleep is last night's) and compare \
them with my usual (the recent trend).

Rules:
- At most 80 words, plain text: no headings, bullets, markdown or greeting.
- Cover: today's recovery and last night's sleep versus usual; any flag worth \
paying attention to (never a diagnosis); and one concrete suggestion for today.
- If something isn't synced or is missing, say so instead of guessing.
- Reply with the note only."""

_task: asyncio.Task | None = None


def is_enabled() -> bool:
    return app_settings.get_bool(ENABLED_KEY, True)


def set_enabled(value: bool) -> None:
    app_settings.set_bool(ENABLED_KEY, value)


def today_note_id() -> int | None:
    with get_connection() as conn:
        row = conn.execute(
            "SELECT id FROM coach_notes WHERE source = 'digest' AND for_date = ? "
            "ORDER BY id DESC LIMIT 1",
            (today_str(),),
        ).fetchone()
    return row[0] if row else None


def attempts_today() -> int:
    if app_settings.get_setting(ATTEMPT_DATE_KEY) != today_str():
        return 0
    return int(app_settings.get_setting(ATTEMPTS_KEY, "0") or 0)


def _record_attempt() -> None:
    app_settings.set_settings(
        {ATTEMPT_DATE_KEY: today_str(), ATTEMPTS_KEY: str(attempts_today() + 1)}
    )


def _refund_attempt() -> None:
    app_settings.set_settings(
        {ATTEMPT_DATE_KEY: today_str(), ATTEMPTS_KEY: str(max(attempts_today() - 1, 0))}
    )


def sleep_synced_today() -> bool:
    """Last night's main sleep (a session that ended today, local date) is in the database."""
    with get_connection() as conn:
        return _main_sleep(conn, today_str()) is not None


def settings_payload() -> dict:
    return {
        "digest_enabled": is_enabled(),
        "coach_enabled": settings.coach_enabled,
        "digest": {
            "last_run_at": app_settings.get_setting(LAST_RUN_KEY),
            "last_status": app_settings.get_setting(LAST_STATUS_KEY),
            "today_note_id": today_note_id(),
        },
    }


def trim_words(text: str, max_words: int = MAX_WORDS, max_chars: int = NOTE_MAX_CHARS) -> str:
    """Keep the text if it fits; otherwise cut at a sentence boundary within the limits
    (or at the word limit with an ellipsis if there is no sentence end)."""
    text = text.strip()
    words = text.split()
    if len(words) <= max_words and len(text) <= max_chars:
        return text
    cut = " ".join(words[:max_words])[: max_chars - 1]
    ends = [m.end() for m in re.finditer(r"[.!?](?=\s|$)", cut)]
    if ends:
        return cut[: ends[-1]].strip()
    return cut.rstrip(" ,;:-") + "…"


def eligible() -> bool:
    return (
        settings.coach_enabled
        and is_enabled()
        and today_note_id() is None
        and attempts_today() < MAX_ATTEMPTS_PER_DAY
        and sleep_synced_today()
    )


def maybe_run_digest(engine: ChatEngine | None = None) -> asyncio.Task | None:
    """Start today's digest in the background if it is due; return the task, or None when
    nothing was started. Never blocks the caller and never runs two at once."""
    global _task
    if _task is not None and not _task.done():
        return None
    try:
        if not eligible():
            return None
    except Exception:
        logger.exception("could not check whether the morning digest is due")
        return None
    if engine is None:
        from app.api.chat import get_engine

        engine = get_engine()
    _record_attempt()
    _task = asyncio.create_task(_run(engine))
    return _task


async def _run(engine: ChatEngine) -> None:
    status = "failed"
    refund = False
    try:
        text = ""
        ok = False
        async for ev, _ in run_logged(
            engine, ChatRequest(message=DIGEST_PROMPT, model=MODEL), run_kind="digest"
        ):
            if isinstance(ev, TokenEvent):
                text += ev.text
            elif isinstance(ev, DoneEvent):
                ok = True
            elif isinstance(ev, ErrorEvent):
                logger.warning("morning digest failed: %s", ev.code)
                refund = ev.code == "busy"
        text = trim_words(text)
        if ok and text:
            note = save_coach_note(text, source="digest", kind="note")
            status = "ok"
            logger.info("morning digest saved (note %s)", note["id"])
        elif ok:
            logger.warning("morning digest came back empty")
    except asyncio.CancelledError:
        raise
    except Exception:
        logger.exception("morning digest failed")
    finally:
        if refund:
            _refund_attempt()
        else:
            app_settings.set_settings(
                {LAST_RUN_KEY: datetime.now(UTC).isoformat(), LAST_STATUS_KEY: status}
            )
