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

from app.chat import usage
from app.chat.engine import (
    ChatEngine,
    ChatRequest,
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
    """Yield SSE frames. Always logs one usage row, also when the client leaves."""
    global _active
    conv_id = conversation_id or uuid.uuid4().hex
    started_at = datetime.now(UTC).isoformat()
    rec = usage.UsageRecord(started_at=started_at, model=request.model, conversation_id=conv_id)

    if _active >= settings.coach_max_concurrent:
        err = ErrorEvent("busy", "The coach is answering other messages. Try again in a moment.")
        rec.error_code = "busy"
        usage.log_usage(rec)
        yield sse_frame(err)
        return

    _active += 1
    t0 = time.monotonic()
    stats: RunStats | None = None
    finished = False
    if conversation_id:
        request.resume_session_id = usage.get_session_id(conversation_id)
    events = engine.run(request)
    try:
        try:
            async with asyncio.timeout(settings.coach_timeout_s):
                async for ev in events:
                    if isinstance(ev, ToolEvent):
                        rec.tools.append(ev.tool)
                    extra = None
                    if isinstance(ev, DoneEvent):
                        stats = ev.stats
                        finished = True
                        rec.cap_reached = ev.cap_reached
                        rec.terminal_reason = ev.terminal_reason
                        if ev.session_id:
                            usage.set_session_id(conv_id, ev.session_id)
                        extra = {"conversation_id": conv_id, "tool_count": len(rec.tools)}
                    elif isinstance(ev, ErrorEvent):
                        stats = ev.stats
                        finished = True
                        rec.error_code = ev.code
                    yield sse_frame(ev, extra)
        except TimeoutError:
            rec.error_code = "timeout"
            finished = True
            yield sse_frame(
                ErrorEvent("timeout", "The coach took too long to answer. Try again, "
                           "or ask something narrower.")
            )
        if not finished:
            rec.error_code = "engine_error"
            yield sse_frame(ErrorEvent("engine_error", "The coach couldn't answer. Try again."))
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
