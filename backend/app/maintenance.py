"""Shared maintenance pause (RB-01): used by Wipe data, and later by restore and the Takeout import.

    async with maintenance.paused("wiping the data"):
        ...  # nothing else writes now

While paused: no scheduled/manual sync starts and none is running, the History fetch is stopped,
no minute-detail run is in flight, the coach's warm sessions are closed, running chat answers are stopped and forgotten, and every write endpoint
(POST/PUT/PATCH/DELETE) answers 503 "Busy: ..." (see `busy_response`, wired in `app.main`).
Everything resumes on exit, also after an error. The operation's own request is already past
the check when it sets the flag, so it needs no exemption; a second one is refused with 503.
"""

import asyncio
import logging
import threading
from contextlib import asynccontextmanager

from app import retention
from app.chat import warm
from app.sync import history_import
from app.sync import status as sync_status
from app.sync import worker

logger = logging.getLogger(__name__)

WAIT_SECONDS = 120.0

_reason: str | None = None


class MaintenanceBusy(RuntimeError):
    """Another maintenance run is active, or running work didn't finish in time. Nothing was started."""


def is_busy() -> bool:
    return _reason is not None


def busy_message() -> str:
    return f"Busy: {_reason}. Try again in a moment."


def busy_response(method: str):
    """A 503 JSON response when a write request must wait for the pause to end, else None.
    Reads (GET/HEAD/OPTIONS) always pass."""
    if _reason is None or method in ("GET", "HEAD", "OPTIONS"):
        return None
    from fastapi.responses import JSONResponse

    return JSONResponse({"detail": busy_message()}, status_code=503)


def _wait_for_lock(lock: threading.Lock, timeout: float) -> bool:
    """Wait until the lock is free (taking and releasing it), so work holding it has finished."""
    if not lock.acquire(timeout=timeout):
        return False
    lock.release()
    return True


async def _wait_history_stopped(timeout: float) -> bool:
    history_import.stop()
    loop = asyncio.get_running_loop()
    deadline = loop.time() + timeout
    while history_import.is_running():
        if loop.time() > deadline:
            return False
        await asyncio.sleep(0.05)
    return True


async def _stop_coach_jobs(timeout: float) -> bool:
    """Stop a digest, weekly review or page note being written, so it can't save into a
    wiped or restored database. New ones can't start while paused (their triggers are a
    sync or a write request). True when all of them finished within `timeout`."""
    from app.chat import digest, page_notes, weekly  # lazy: avoids an import cycle

    jobs = (digest._task, weekly._task, *page_notes._inflight.values())
    tasks = [t for t in jobs if t is not None and not t.done()]
    for t in tasks:
        t.cancel()
    if not tasks:
        return True
    _, pending = await asyncio.wait(tasks, timeout=timeout)
    return not pending


@asynccontextmanager
async def paused(reason: str, wait_seconds: float = WAIT_SECONDS):
    """Pause everything that writes (see module doc). Raises MaintenanceBusy, with the pause
    undone, if another pause is active or running work doesn't finish within `wait_seconds`."""
    global _reason
    if _reason is not None:
        raise MaintenanceBusy(busy_message())
    _reason = reason
    sync_lock_held = False
    try:
        # A held sync lock keeps scheduled and manual syncs from starting (they see "in progress").
        try:
            await asyncio.wait_for(sync_status._lock.acquire(), wait_seconds)
            sync_lock_held = True
        except asyncio.TimeoutError:
            raise MaintenanceBusy("A sync is still running. Try again when it has finished.") from None
        if not await _wait_history_stopped(wait_seconds):
            raise MaintenanceBusy("The history fetch didn't stop in time. Try again in a moment.")
        for lock in (worker._WRITE_LOCK, retention._LOCK):
            if not await asyncio.to_thread(_wait_for_lock, lock, wait_seconds):
                raise MaintenanceBusy("Another write is still running. Try again in a moment.")
        # Chat answers run on their own (backlog 31): stop them and forget their kept
        # text, so nothing lands in, or stays readable from, a wiped or restored database.
        from app.chat import runs as chat_runs  # lazy: avoids an import cycle

        if not await chat_runs.discard_all(wait_seconds):
            raise MaintenanceBusy("A coach answer is still stopping. Try again in a moment.")
        if not await _stop_coach_jobs(wait_seconds):
            raise MaintenanceBusy("A coach note is still stopping. Try again in a moment.")
        await warm.pool.close_all()
        logger.info("maintenance pause started")
        yield
    finally:
        if sync_lock_held:
            sync_status._lock.release()
        _reason = None
        logger.info("maintenance pause ended")
