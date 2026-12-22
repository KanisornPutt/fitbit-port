"""Server-owned chat runs (backlog 31, RB-01 … RB-04): a chat answer runs in its own
task, so the browser leaving, reloading or opening another chat never stops it. Only
Stop (`stop`), the end of the answer, an error, the timeout or a server shutdown end it.

Every SSE frame of a run is kept in memory, so any number of watchers (tabs, devices)
can follow it from the start or from frame N. A finished run is dropped after a short
grace period; by then its turn is in the chat history.
"""

import asyncio
import contextlib
import logging
import uuid
from collections.abc import AsyncIterator
from dataclasses import dataclass, field

from app.chat.engine import ChatEngine, ChatRequest
from app.chat.service import stream_chat

logger = logging.getLogger(__name__)

KEEP_FINISHED_S = 60.0
"""How long a finished run's frames stay readable, for a watcher that re-attaches
right as it ends."""


class RunInProgressError(Exception):
    """This conversation is still answering (D-B4: one answer at a time per chat)."""


@dataclass(eq=False)
class ChatRun:
    conversation_id: str
    run_id: str
    frames: list[str] = field(default_factory=list)
    done: bool = False
    task: asyncio.Task | None = None
    _wake: asyncio.Event = field(default_factory=asyncio.Event)

    def _push(self, frame: str | None) -> None:
        if frame is not None:
            self.frames.append(frame)
        old, self._wake = self._wake, asyncio.Event()
        old.set()


_runs: dict[str, ChatRun] = {}


def get_run(conversation_id: str) -> ChatRun | None:
    return _runs.get(conversation_id)


def running_ids() -> set[str]:
    return {cid for cid, r in _runs.items() if not r.done}


def start(engine: ChatEngine, request: ChatRequest, conversation_id: str | None) -> ChatRun:
    conv_id = conversation_id or uuid.uuid4().hex
    current = _runs.get(conv_id)
    if current is not None and not current.done:
        raise RunInProgressError(conv_id)
    run = ChatRun(conversation_id=conv_id, run_id=uuid.uuid4().hex)
    _runs[conv_id] = run
    run.task = asyncio.create_task(_drive(run, engine, request), name=f"chat-run-{run.run_id}")
    return run


async def _drive(run: ChatRun, engine: ChatEngine, request: ChatRequest) -> None:
    try:
        async for frame in stream_chat(engine, request, run.conversation_id):
            run._push(frame)
    except asyncio.CancelledError:
        pass  # Stop or shutdown: stream_chat has saved the partial answer as stopped
    except Exception:
        logger.exception("chat run failed")
    finally:
        _finish(run)


def _finish(run: ChatRun) -> None:
    if run.done:
        return
    run.done = True
    run._push(None)
    with contextlib.suppress(RuntimeError):
        asyncio.get_running_loop().call_later(KEEP_FINISHED_S, _forget, run)


def _forget(run: ChatRun) -> None:
    if _runs.get(run.conversation_id) is run:
        del _runs[run.conversation_id]


async def watch(run: ChatRun, after: int = 0) -> AsyncIterator[str]:
    """Frames from number `after` on, then the live ones until the run ends. Leaving
    (the generator being closed) never touches the run."""
    i = max(0, after)
    while True:
        while i < len(run.frames):
            yield run.frames[i]
            i += 1
        if run.done:
            return
        await run._wake.wait()


async def stop(run: ChatRun) -> None:
    """Stop (RB-03). Waits until the partial answer is saved."""
    if run.task is not None and not run.done:
        run.task.cancel()
        with contextlib.suppress(asyncio.CancelledError, Exception):
            await run.task
    _finish(run)  # a task cancelled before its first step never runs its finally


async def stop_all(timeout: float = 5.0) -> bool:
    """Server shutdown (D-B7): save every running answer as stopped. True when every run
    has finished within `timeout`."""
    tasks = [r.task for r in _runs.values() if r.task is not None and not r.done]
    for t in tasks:
        t.cancel()
    pending: set = set()
    if tasks:
        _, pending = await asyncio.wait(tasks, timeout=timeout)
    for r in list(_runs.values()):
        if r.task is None or r.task.done():
            _finish(r)
    return not pending


def _drop(run: ChatRun) -> None:
    run.frames.clear()  # its text must not stay readable through `watch`
    if _runs.get(run.conversation_id) is run:
        del _runs[run.conversation_id]


async def discard(conversation_id: str) -> None:
    """Deleting a chat: stop its answer and forget every kept frame of it."""
    run = _runs.get(conversation_id)
    if run is not None:
        await stop(run)
        _drop(run)


async def discard_all(timeout: float = 5.0) -> bool:
    """Delete all chats, wipe, restore: stop every answer and forget every kept frame.
    False when a run didn't finish in time (it is then kept, still stopping)."""
    finished = await stop_all(timeout)
    for run in list(_runs.values()):
        if run.done:
            _drop(run)
    return finished
