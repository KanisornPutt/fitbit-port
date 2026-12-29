"""The morning digest (R4-11, Q5): once a day, after last night's sleep has synced, the
coach writes one short note into `coach_notes` (`source = digest`).

It reuses the chat engine (`run_logged`) with Sonnet by default (R4-21: Settings -> Coach can pick Opus), the same read-only tools and turn
cap, and logs the run in `chat_usage` as `run_kind = digest`. It only ever starts from
`maybe_run_digest()`, which the sync hook calls after a sync; page loads never do.
On by default; Settings -> Coach turns it off (`coach_digest_enabled`).
"""

import asyncio
import logging
import re
from datetime import UTC, date, datetime, timedelta

from app import app_settings, rhythm
from app.api._queries import today_str
from app.chat import page_notes
from app.chat.engine import ChatEngine, ChatRequest, DoneEvent, ErrorEvent, TokenEvent
from app.chat.service import run_logged
from app.coach_tools.insights import HRV_VERDICT_WORDS
from app.coach_tools.notes import save_coach_note
from app.coach_tools.reads import _main_sleep, _naps
from app.config import settings
from app.db.session import get_connection
from app.metrics.early_warning import compute_early_warning
from app.metrics.service import compute_hrv_trend

logger = logging.getLogger(__name__)

ENABLED_KEY = "coach_digest_enabled"
ATTEMPT_DATE_KEY = "digest_attempt_date"
ATTEMPTS_KEY = "digest_attempts"
LAST_RUN_KEY = "digest_last_run_at"
LAST_STATUS_KEY = "digest_last_status"
MODEL_KEY = "coach_digest_model"
MODELS = ("sonnet", "opus")
MODEL = "sonnet"  # the default
MAX_ATTEMPTS_PER_DAY = 3
MAX_WORDS = 60  # the recap only; the bullets are not word-counted
RECAP_MAX_CHARS = 420
MAX_BULLETS = 6
BULLET_MAX_CHARS = 90  # what the prompt asks for
# A safety cap only: a bullet a little over 90 stays whole; past this it is cut at a sentence
# or clause end (cap_line), never mid-word unless there is no other place (2026-12-14).
BULLET_HARD_MAX_CHARS = 180

DIGEST_PROMPT = """\
Write today's morning digest for the dashboard's Today page. Use the tools to read \
today's recovery and last night's sleep (today's sleep is last night's) and compare \
them with my usual: use the "usual" values and ranges the tools return, and don't \
assume what a good score is.

Format: two parts, in this order, plain text only (no headings, markdown, bold or greeting).

Part 1, the recap: 2-3 short sentences in plain, casual words, like a friendly coach or \
doctor talking to me. No jargon, no z-scores, no diagnosis. Don't guess how I feel; talk about what the data shows. If a flag is worth paying \
attention to, say so gently. End with exactly one concrete suggestion for today. At most \
60 words in total.

Then a blank line, then Part 2, the data as short technical bullets, one per line, each \
starting with "- " and written as "Label: value (usual ...)". For example:
- Recovery: 72 (usual ~70)
- Sleep: 6h 58m asleep (usual 6h 53m) · deep 1h 17m · REM 1h 41m
- Resting HR: 58 bpm (usual 56-60)
- HRV: 50 ms (usual 40-55)
- Flags: none
Only include bullets for data that exists. If last night's data is missing, write that \
bullet as e.g. "- Sleep: not synced yet". Keep each bullet under 90 characters.

Sleep score: get_day's sleep block has our own 0-100 "score" and "band" (not Fitbit's). \
Mention it in one short phrase, only when it is notable: the band is "Low", or it is the best \
of the last 7 nights (check with get_metric_trend "sleep_score", days=7). Otherwise leave it out. \
Never call a score alarming.

Never mention today's steps or active minutes (they are always near zero in the morning).
Reply with the note only."""

# RN-03 (naps): an afternoon nap happens after that morning's digest, so the next morning's
# digest is the first to see it. Added to the prompt only on mornings after a nap.
NAP_PROMPT = """\

Naps yesterday (not part of any sleep figure): {naps}. Mention a nap at most once in the \
recap, and only if it fits a pattern: yesterday's night was short or its sleep score was Low, \
or yesterday's recovery was low (check get_day "yesterday"). Say it as a possibility, e.g. \
"You napped yesterday after a short night; your body may have been catching up." A single nap \
is not a problem: never sound worried about it. If you mention it, you may add one bullet such \
as "- Nap yesterday: 22m at 14:10"; otherwise leave naps out."""


def _nap_text(nap: dict) -> str:
    m = nap["asleep_min"]
    length = f"{m // 60}h {m % 60}m" if m >= 60 else f"{m}m"
    return f"{length} asleep at {nap['start']}"


# 0.12.2 REW-03: the early-warning signal leads the digest when it is on.
WARNING_PROMPT = """\

Early-warning signal is ON ({level}): {measures} have run on their worse side of my usual for \
{nights} nights in a row (get_day "today" has it under "early_warning"). Open the recap with it, \
calmly: it can be an early sign of getting run-down or ill, and a lighter day, an earlier night \
and easy training help if I feel off. Never name an illness or diagnose. Add one bullet first, \
e.g. "- Heads-up: resting HR and skin temp above usual, 2 nights"."""

# RR-07: an irregular-rhythm alert not marked "Got it" comes before everything else.
RHYTHM_PROMPT = """\

IRREGULAR-RHYTHM ALERT from Google's own check, not marked as read yet: {when}. Open the recap \
with it, before anything else, calmly and in one or two sentences: Google found signs of an \
irregular rhythm that can be AFib, it is not a diagnosis, and it is worth showing a doctor even \
if I feel fine. Don't explain it away with sleep, training or stress. Add one bullet first, e.g. \
"- Rhythm alert: Dec 3, show a doctor"."""

HRV_PROMPT = """\

My HRV verdict today, the same one the Vitals page shows, is "{verdict}". If you mention HRV, agree \
with it; never describe HRV from the 7-day average alone."""

_WARNING_WORDS = {
    "resting_heart_rate_bpm": "resting heart rate (higher)",
    "heart_rate_variability_ms": "HRV (lower)",
    "skin_temp_nightly_celsius": "skin temperature (higher)",
    "respiratory_rate_breaths_per_min": "breathing rate (higher)",
    "oxygen_saturation_avg_pct": "SpO2 (lower)",
}


def digest_prompt() -> str:
    """DIGEST_PROMPT, plus the HRV verdict (RV-06), the early-warning signal when it is on
    (REW-03), unread irregular-rhythm alerts (RR-07) and yesterday's naps when there were any (RN-03)."""
    yesterday = (date.fromisoformat(today_str()) - timedelta(days=1)).isoformat()
    with get_connection() as conn:
        naps = _naps(conn, yesterday)
        try:  # the digest must still run if the signal can't be worked out
            warning = compute_early_warning(conn)
        except Exception:
            logger.exception("could not work out the early-warning signal for the digest")
            warning = None
        try:
            verdict = compute_hrv_trend(conn, 1)["verdict"]
        except Exception:
            logger.exception("could not work out the HRV verdict for the digest")
            verdict = None
        unread = rhythm.alerts(conn, unseen_only=True)
    prompt = DIGEST_PROMPT
    if unread:
        prompt += RHYTHM_PROMPT.format(when=", ".join(a["start"][:16].replace("T", " at ") for a in unread[:3]))
    if verdict:
        prompt += HRV_PROMPT.format(verdict=HRV_VERDICT_WORDS[verdict])
    if warning:
        prompt += WARNING_PROMPT.format(
            level="worth watching" if warning["level"] == "watch" else "a stronger sign",
            measures=", ".join(_WARNING_WORDS.get(m["metric"], m["metric"]) for m in warning["measures"]),
            nights=warning["nights"],
        )
    if naps:
        prompt += NAP_PROMPT.format(naps="; ".join(_nap_text(n) for n in naps))
    return prompt


_task: asyncio.Task | None = None


def is_enabled() -> bool:
    return app_settings.get_bool(ENABLED_KEY, True)


def set_enabled(value: bool) -> None:
    app_settings.set_bool(ENABLED_KEY, value)


def get_model() -> str:
    """The digest's model (R4-21): Sonnet unless Settings -> Coach says Opus."""
    value = app_settings.get_setting(MODEL_KEY, MODEL)
    return value if value in MODELS else MODEL


def set_model(value: str) -> None:
    if value not in MODELS:
        raise ValueError(f"model must be one of {', '.join(MODELS)}")
    app_settings.set_settings({MODEL_KEY: value})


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
        "digest_model": get_model(),
        "page_notes_enabled": page_notes.is_enabled(),
        "digest": {
            "last_run_at": app_settings.get_setting(LAST_RUN_KEY),
            "last_status": app_settings.get_setting(LAST_STATUS_KEY),
            "today_note_id": today_note_id(),
        },
    }


def trim_words(text: str, max_words: int = MAX_WORDS, max_chars: int = RECAP_MAX_CHARS) -> str:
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


def cap_line(item: str, limit: int) -> str:
    """The line as written if it fits `limit`; otherwise cut at the last sentence end, then
    the last "; " or " · ", in the second half of the limit, and only failing both at a word
    with "…". Shared by the digest and the weekly review."""
    if len(item) <= limit:
        return item
    head = item[:limit]
    ends = [m.end() for m in re.finditer(r"[.!?](?=\s|$)", head)]
    if ends and ends[-1] > limit // 2:
        return head[: ends[-1]].strip()
    for sep in ("; ", " · "):
        at = head.rfind(sep)
        if at > limit // 2:
            return head[:at].strip()
    return head.rsplit(" ", 1)[0].rstrip(" ,;:-·") + "…"


def format_digest(text: str) -> str:
    """Wire format: the recap paragraph, a blank line, then up to MAX_BULLETS lines that
    start with "- ". The word limit applies to the recap only; a bullet over
    BULLET_HARD_MAX_CHARS is cut by cap_line (a bullet a little over the asked-for
    BULLET_MAX_CHARS stays whole); any other line after the recap is dropped.
    With no bullets the recap is saved alone."""
    recap_lines: list[str] = []
    bullets: list[str] = []
    for line in text.strip().splitlines():
        line = line.strip()
        if line.startswith(("- ", "* ", "• ")):
            item = line[2:].strip()
            if item and len(bullets) < MAX_BULLETS:
                bullets.append(f"- {cap_line(item, BULLET_HARD_MAX_CHARS)}")
        elif line and not bullets:
            recap_lines.append(line)
    recap = trim_words(" ".join(recap_lines))
    return "\n\n".join(p for p in (recap, "\n".join(bullets)) if p)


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
    from app.chat import weekly  # imported here: weekly imports this module

    if weekly.running():  # 0.12.2: never write the digest and the weekly review at once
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
            engine, ChatRequest(message=digest_prompt(), model=get_model()), run_kind="digest"
        ):
            if isinstance(ev, TokenEvent):
                text += ev.text
            elif isinstance(ev, DoneEvent):
                ok = True
            elif isinstance(ev, ErrorEvent):
                logger.warning("morning digest failed: %s", ev.code)
                refund = ev.code == "busy"
        text = format_digest(text)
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
