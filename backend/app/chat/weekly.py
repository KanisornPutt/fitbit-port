"""The automatic weekly review (0.12.2 Part B, RWR-01).

On the review day (Sunday by default; Settings -> Coach), after that morning's sleep has
synced, the coach writes a review of the 7 days ending yesterday, compared with the 7 days
before, and it is saved as a coach note (`kind = review`, `source = weekly`,
`for_date` = the last day covered). If the computer is off that morning, the first sync
later in the same week catches up, for the same 7 days. It never runs twice automatically
for one week.

"Run now" (`run_now`) writes a fresh review of the 7 days ending yesterday on any day,
replacing a review of those same 7 days; it is limited to MAX_MANUAL_PER_DAY a day.

Like the digest it reuses the chat engine (`run_logged`, read-only tools, the digest's
model setting) and logs the run in `chat_usage` as `run_kind = weekly`. It never runs at the
same time as the digest.
"""

import asyncio
import json
import logging
import re
import statistics
import time
from datetime import UTC, date, datetime, timedelta

from app import app_settings
from app.api._queries import today_str
from app.chat import digest
from app.chat.engine import ChatEngine, ChatRequest, DoneEvent, ErrorEvent, TokenEvent
from app.chat.service import run_logged
from app.coach_tools.notes import list_weekly_reviews, save_weekly_review
from app.coach_tools.prompts import weekly_auto_prompt
from app.config import settings

logger = logging.getLogger(__name__)

ENABLED_KEY = "weekly_enabled"
DAY_KEY = "weekly_day"  # 0 = Sunday .. 6 = Saturday
DONE_KEY = "weekly_last_period"  # end date of the last automatic review written
ATTEMPT_WEEK_KEY = "weekly_attempt_week"
ATTEMPTS_KEY = "weekly_attempts"
MANUAL_DATE_KEY = "weekly_manual_date"
MANUAL_RUNS_KEY = "weekly_manual_runs"
LAST_RUN_KEY = "weekly_last_run_at"
LAST_STATUS_KEY = "weekly_last_status"
DURATIONS_KEY = "weekly_run_seconds"  # JSON list: seconds taken by the last successful runs
KEEP_DURATIONS = 5
DEFAULT_DAY = 0  # Sunday
MAX_ATTEMPTS_PER_WEEK = 3
MAX_MANUAL_PER_DAY = 3
RECAP_MAX_WORDS = 90
RECAP_MAX_CHARS = 640
MAX_LINES = 7  # six data lines plus "Next week:"
# A safety cap only: the prompt asks for lines under 110 characters, and the model often runs a
# little over. Cutting at 120 left "…" in real reviews (2026-12-14), so a line is now cut only
# when far too long, and then at a sentence or clause end. "Next week:" is never cut.
LINE_MAX_CHARS = 240
DAY_NAMES = ("Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday")

_task: asyncio.Task | None = None
_task_manual = False
_started_at: str | None = None  # UTC ISO time the current run started


# -- Settings ------------------------------------------------------------------


def is_enabled() -> bool:
    return app_settings.get_bool(ENABLED_KEY, True)


def set_enabled(value: bool) -> None:
    app_settings.set_bool(ENABLED_KEY, value)


def get_day() -> int:
    try:
        value = int(app_settings.get_setting(DAY_KEY, str(DEFAULT_DAY)) or DEFAULT_DAY)
    except ValueError:
        return DEFAULT_DAY
    return value if 0 <= value <= 6 else DEFAULT_DAY


def set_day(value: int) -> None:
    if isinstance(value, bool) or not isinstance(value, int) or not 0 <= value <= 6:
        raise ValueError("review day must be 0 (Sunday) to 6 (Saturday)")
    app_settings.set_settings({DAY_KEY: str(value)})


# -- Periods -------------------------------------------------------------------


def _sunday_first(d: date) -> int:
    return (d.weekday() + 1) % 7


def review_anchor(today: date, day: int) -> date:
    """The most recent review day on or before `today`."""
    return today - timedelta(days=(_sunday_first(today) - day) % 7)


def period_ending(end: date) -> tuple[str, str]:
    return (end - timedelta(days=6)).isoformat(), end.isoformat()


def auto_period(today: date | None = None) -> tuple[str, str]:
    """The 7 days the automatic review for this week covers: ending the day before the
    most recent review day."""
    today = today or date.fromisoformat(today_str())
    return period_ending(review_anchor(today, get_day()) - timedelta(days=1))


def manual_period(today: date | None = None) -> tuple[str, str]:
    today = today or date.fromisoformat(today_str())
    return period_ending(today - timedelta(days=1))


def next_review_day(today: date | None = None) -> str:
    today = today or date.fromisoformat(today_str())
    ahead = (get_day() - _sunday_first(today)) % 7
    return (today + timedelta(days=ahead)).isoformat()


# -- Counters ------------------------------------------------------------------


def attempts_this_week() -> int:
    _, end = auto_period()
    if app_settings.get_setting(ATTEMPT_WEEK_KEY) != end:
        return 0
    return int(app_settings.get_setting(ATTEMPTS_KEY, "0") or 0)


def _record_attempt() -> None:
    _, end = auto_period()
    app_settings.set_settings({ATTEMPT_WEEK_KEY: end, ATTEMPTS_KEY: str(attempts_this_week() + 1)})


def _refund_attempt() -> None:
    _, end = auto_period()
    app_settings.set_settings({ATTEMPT_WEEK_KEY: end, ATTEMPTS_KEY: str(max(attempts_this_week() - 1, 0))})


def manual_runs_today() -> int:
    if app_settings.get_setting(MANUAL_DATE_KEY) != today_str():
        return 0
    return int(app_settings.get_setting(MANUAL_RUNS_KEY, "0") or 0)


def _record_manual() -> None:
    app_settings.set_settings({MANUAL_DATE_KEY: today_str(), MANUAL_RUNS_KEY: str(manual_runs_today() + 1)})


def _refund_manual() -> None:
    app_settings.set_settings({MANUAL_DATE_KEY: today_str(), MANUAL_RUNS_KEY: str(max(manual_runs_today() - 1, 0))})


# -- Output --------------------------------------------------------------------


def format_review(text: str) -> str:
    """The recap paragraph (cut to RECAP_MAX_WORDS at a sentence end), a blank line, then up
    to MAX_LINES "- " lines, kept whole unless far too long (digest.cap_line). "Next week:" is
    always kept last, and whole."""
    recap_lines: list[str] = []
    lines: list[str] = []
    for line in text.strip().splitlines():
        line = line.strip()
        if line.startswith(("- ", "* ", "• ")):
            item = line[2:].strip()
            if item:
                if not re.match(r"next week\b", item, re.IGNORECASE):
                    item = digest.cap_line(item, LINE_MAX_CHARS)
                lines.append(f"- {item}")
        elif line and not lines:
            recap_lines.append(line)
    nxt = [x for x in lines if re.match(r"- next week\b", x, re.IGNORECASE)]
    rest = [x for x in lines if x not in nxt]
    keep = rest[: MAX_LINES - (1 if nxt else 0)] + nxt[-1:]
    recap = digest.trim_words(" ".join(recap_lines), RECAP_MAX_WORDS, RECAP_MAX_CHARS)
    return "\n\n".join(p for p in (recap, "\n".join(keep)) if p)


# -- Running -------------------------------------------------------------------


def running() -> bool:
    return _task is not None and not _task.done()


def _busy() -> bool:
    return running() or (digest._task is not None and not digest._task.done())


def eligible() -> bool:
    _, end = auto_period()
    return (
        settings.coach_enabled
        and is_enabled()
        and app_settings.get_setting(DONE_KEY) != end
        and not any(r["for_date"] == end for r in list_weekly_reviews(20))
        and attempts_this_week() < MAX_ATTEMPTS_PER_WEEK
        and digest.sleep_synced_today()
    )


def _engine(engine: ChatEngine | None) -> ChatEngine:
    if engine is not None:
        return engine
    from app.api.chat import get_engine

    return get_engine()


def maybe_run_weekly(engine: ChatEngine | None = None) -> asyncio.Task | None:
    """Start this week's automatic review in the background if it is due. Never blocks,
    never runs two at once and never runs while the digest is writing (the next sync
    tries again)."""
    global _task, _task_manual, _started_at
    if _busy():
        return None
    try:
        if not eligible():
            return None
    except Exception:
        logger.exception("could not check whether the weekly review is due")
        return None
    start, end = auto_period()
    _record_attempt()
    _task_manual = False
    _started_at = _now_iso()
    _task = asyncio.create_task(_run(_engine(engine), start, end, manual=False))
    return _task


class WeeklyUnavailable(Exception):
    """Run now can't start: `code` is coach_off, busy or limit."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


def run_now(engine: ChatEngine | None = None) -> asyncio.Task:
    global _task, _task_manual, _started_at
    if not settings.coach_enabled:
        raise WeeklyUnavailable("coach_off", "The coach is off in this app.")
    if _busy():
        raise WeeklyUnavailable("busy", "The coach is already writing a note. Try again in a minute.")
    if manual_runs_today() >= MAX_MANUAL_PER_DAY:
        raise WeeklyUnavailable("limit", f"Run now works {MAX_MANUAL_PER_DAY} times a day. Try again tomorrow.")
    start, end = manual_period()
    _record_manual()
    _task_manual = True
    _started_at = _now_iso()
    _task = asyncio.create_task(_run(_engine(engine), start, end, manual=True))
    return _task


async def _run(engine: ChatEngine, start: str, end: str, *, manual: bool) -> None:
    status = "failed"
    refund = False
    began = time.monotonic()
    try:
        text = ""
        ok = False
        async for ev, _ in run_logged(
            engine, ChatRequest(message=weekly_auto_prompt(start, end), model=digest.get_model()), run_kind="weekly"
        ):
            if isinstance(ev, TokenEvent):
                text += ev.text
            elif isinstance(ev, DoneEvent):
                ok = True
            elif isinstance(ev, ErrorEvent):
                logger.warning("weekly review failed: %s", ev.code)
                refund = ev.code == "busy"
        text = format_review(text)
        if ok and text:
            note = save_weekly_review(text, end)
            status = "ok"
            _record_duration(time.monotonic() - began)
            logger.info("weekly review saved for %s to %s (note %s)", start, end, note["id"])
            if not manual or end == auto_period()[1]:
                app_settings.set_settings({DONE_KEY: end})
        elif ok:
            logger.warning("weekly review came back empty")
    except asyncio.CancelledError:
        raise
    except Exception:
        logger.exception("weekly review failed")
    finally:
        if refund:
            _refund_manual() if manual else _refund_attempt()
        else:
            app_settings.set_settings({LAST_RUN_KEY: _now_iso(), LAST_STATUS_KEY: status})


def run_durations() -> list[int]:
    try:
        data = json.loads(app_settings.get_setting(DURATIONS_KEY) or "[]")
    except ValueError:
        return []
    if not isinstance(data, list):
        return []
    return [int(x) for x in data if isinstance(x, int | float) and not isinstance(x, bool)][-KEEP_DURATIONS:]


def _record_duration(seconds: float) -> None:
    kept = [*run_durations(), round(seconds)][-KEEP_DURATIONS:]
    app_settings.set_settings({DURATIONS_KEY: json.dumps(kept)})


def usual_seconds() -> int | None:
    """The middle of the last (up to 5) successful run durations, None with no past runs."""
    durations = run_durations()
    return round(statistics.median(durations)) if durations else None


def _now_iso() -> str:
    return datetime.now(UTC).isoformat()


# -- API payload ---------------------------------------------------------------


def _review(note: dict) -> dict:
    end = date.fromisoformat(note["for_date"])
    return {
        "id": note["id"],
        "start": (end - timedelta(days=6)).isoformat(),
        "end": note["for_date"],
        "text": note["note"],
        "created_at": note["created_at"],
    }


def payload() -> dict:
    reviews = [_review(n) for n in list_weekly_reviews(9)]
    today = date.fromisoformat(today_str())
    return {
        "latest": reviews[0] if reviews else None,
        "previous": reviews[1:],
        "enabled": is_enabled(),
        "day": get_day(),
        "day_name": DAY_NAMES[get_day()],
        "next_review_day": next_review_day(today),
        "is_review_day": _sunday_first(today) == get_day(),
        "coach_enabled": settings.coach_enabled,
        "running": running(),
        "running_since": _started_at if running() else None,
        "usual_seconds": usual_seconds(),
        "manual_runs_left": max(MAX_MANUAL_PER_DAY - manual_runs_today(), 0),
        "last_run_at": app_settings.get_setting(LAST_RUN_KEY),
        "last_status": app_settings.get_setting(LAST_STATUS_KEY),
    }
