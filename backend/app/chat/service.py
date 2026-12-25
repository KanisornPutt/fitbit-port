"""Runs one chat message: concurrency limit, timeout, usage log, conversation map.

The HTTP layer (`app.api.chat`) only turns the strings produced here into a
streaming response.
"""

import asyncio
import contextlib
import logging
import time
import uuid
from collections.abc import AsyncIterator
from datetime import UTC, datetime

from app.chat import actions, history, usage, warm
from app.chat.engine import (
    ChatEngine,
    ChatEvent,
    ChatRequest,
    ConfirmEvent,
    DoneEvent,
    ErrorEvent,
    RunStats,
    ToolEvent,
    sse_frame,
)
from app.config import settings

logger = logging.getLogger(__name__)

_active = 0
"""Messages being answered right now (asyncio is single-threaded, so a plain counter
is enough)."""


def active_runs() -> int:
    return _active


async def stream_chat(
    engine: ChatEngine, request: ChatRequest, conversation_id: str | None
) -> AsyncIterator[str]:
    """Yield SSE frames. Always logs one usage row, also when the client leaves, and
    keeps the exchange in the local history (R4-15), partial answer included."""
    conv_id = conversation_id or uuid.uuid4().hex
    user_msg_id, reply_id = uuid.uuid4().hex, uuid.uuid4().hex
    request.validate_write = actions.validation_message
    request.load_earlier = lambda: history.earlier(conv_id, before=user_msg_id)
    stored = _safely(
        history.start_turn, conv_id, user_msg_id, request.message, request.model, request.context
    )
    turn = history.Turn()
    inner = run_logged(engine, request, conv_id)
    try:
        async for ev, extra in inner:
            if isinstance(ev, ConfirmEvent):
                try:
                    extra = actions.create_pending(conv_id, reply_id, ev.kind, ev.details)
                except Exception:  # noqa: BLE001 - a bad proposal must not end the chat
                    logger.warning("dropped an invalid chat write proposal (%s)", ev.kind)
                    continue
            turn.add(ev)
            yield sse_frame(ev, extra)
    finally:
        # Stop (the client leaving) must reach the run so it logs and cleans up.
        await inner.aclose()
        if stored:
            _safely(history.finish_turn, conv_id, reply_id, turn)


def describe_run(rec: usage.UsageRecord) -> str:
    """One log line per coach run: kind, outcome, time, model, turns and tools. Never the
    question or the answer (RL-03)."""
    secs = (rec.duration_ms or 0) / 1000
    if rec.error_code == "busy":
        return f"coach {rec.run_kind} refused: busy ({rec.model})"
    if rec.aborted:
        outcome = f"stopped after {secs:.1f}s"
    elif rec.error_code:
        outcome = f"failed after {secs:.1f}s: {rec.error_code}"
    else:
        outcome = f"answered in {secs:.1f}s"
    parts = [rec.model]
    if rec.num_turns is not None:
        parts.append(f"{rec.num_turns} turn{'' if rec.num_turns == 1 else 's'}")
    parts.append(f"{len(rec.tools)} tool{'' if len(rec.tools) == 1 else 's'}")
    if rec.cap_reached:
        parts.append("turn cap reached")
    return f"coach {rec.run_kind} {outcome} ({', '.join(parts)})"


def _safely(fn, *args) -> bool:
    """History must never break the chat itself."""
    try:
        fn(*args)
    except Exception:
        logger.exception("could not write the chat history")
        return False
    return True


async def run_logged(
    engine: ChatEngine,
    request: ChatRequest,
    conversation_id: str | None = None,
    run_kind: str = "chat",
) -> AsyncIterator[tuple[ChatEvent, dict | None]]:
    """Run the engine under the concurrency limit and timeout, yielding
    `(event, sse_extra)`. Always logs one usage row (marked `run_kind`), also when the
    caller leaves. A `digest` run is not a conversation, so no session is remembered."""
    global _active
    is_chat = run_kind == "chat"
    conv_id = (conversation_id or uuid.uuid4().hex) if is_chat else None
    started_at = datetime.now(UTC).isoformat()
    rec = usage.UsageRecord(
        started_at=started_at, model=request.model, conversation_id=conv_id, run_kind=run_kind
    )

    if _active >= settings.coach_max_concurrent:
        err = ErrorEvent("busy", "The coach is answering other messages. Try again in a moment.")
        rec.error_code = "busy"
        usage.log_usage(rec)
        logger.info("%s", describe_run(rec))
        yield err, None
        return

    _active += 1
    t0 = time.monotonic()
    stats: RunStats | None = None
    finished = False
    if conversation_id and is_chat:
        request.resume_session_id = usage.get_session_id(conversation_id)
    warm.current_conversation.set(conv_id)  # R8-05: lets the engine find its warm client
    events = engine.run(request)
    try:
        try:
            async with asyncio.timeout(settings.coach_timeout_s):
                async for ev in events:
                    if isinstance(ev, ToolEvent):
                        rec.tools.append(ev.tool)
                    elif isinstance(ev, ConfirmEvent):
                        rec.tools.append(ev.kind)
                    extra = None
                    if isinstance(ev, DoneEvent):
                        stats = ev.stats
                        finished = True
                        rec.cap_reached = ev.cap_reached
                        rec.terminal_reason = ev.terminal_reason
                        if ev.session_id and is_chat:
                            usage.set_session_id(conv_id, ev.session_id)
                        extra = {"conversation_id": conv_id, "tool_count": len(rec.tools)}
                    elif isinstance(ev, ErrorEvent):
                        stats = ev.stats
                        finished = True
                        rec.error_code = ev.code
                    yield ev, extra
        except TimeoutError:
            rec.error_code = "timeout"
            finished = True
            yield (
                ErrorEvent("timeout", "The coach took too long to answer. Try again, "
                           "or ask something narrower."),
                None,
            )
        if not finished:
            rec.error_code = "engine_error"
            yield ErrorEvent("engine_error", "The coach couldn't answer. Try again."), None
    except BaseException:
        # The client went away (Stop) or the server is shutting down.
        if not finished:
            rec.aborted = True
        raise
    finally:
        _active -= 1
        with contextlib.suppress(Exception):
            await events.aclose()
        rec.duration_ms = int((time.monotonic() - t0) * 1000)
        if stats is not None:
            rec.num_turns = stats.num_turns
            rec.duration_api_ms = stats.duration_api_ms
            rec.cost_usd = stats.cost_usd
            rec.input_tokens = stats.input_tokens
            rec.output_tokens = stats.output_tokens
            rec.rate_limit_5h = stats.rate_limit_5h
            rec.rate_limit_7d = stats.rate_limit_7d
        try:
            usage.log_usage(rec)
        except Exception:
            logger.exception("could not write the chat usage log")
        logger.info("%s", describe_run(rec))
