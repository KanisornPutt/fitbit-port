"""In-memory sync status: lets the UI show progress and poll for
completion, and guards against two syncs (scheduled, startup, and manual
"force sync") running concurrently and racing each other's SQLite writes.

Single-process assumption (NFR-010's local-only scope) — not safe across
multiple backend workers/processes.
"""

import asyncio
from datetime import UTC, datetime

_lock = asyncio.Lock()
last_started_at: datetime | None = None
last_finished_at: datetime | None = None
last_result: list[dict] | None = None
last_error: str | None = None


def is_syncing() -> bool:
    return _lock.locked()


def reset() -> None:
    """Test-only: clear module-level state between tests (it's a process
    global, so it otherwise leaks across tests in the same session)."""
    global last_started_at, last_finished_at, last_result, last_error
    last_started_at = None
    last_finished_at = None
    last_result = None
    last_error = None


def status() -> dict:
    return {
        "syncing": is_syncing(),
        "last_started_at": last_started_at.isoformat() if last_started_at else None,
        "last_finished_at": last_finished_at.isoformat() if last_finished_at else None,
        "last_result": last_result,
        "last_error": last_error,
    }


async def run_guarded(sync_fn) -> tuple[bool, list[dict] | None]:
    """Run sync_fn() unless a sync is already in progress.

    Returns (started, result). If a sync was already running, (False, None)
    — the caller decides how to report that (e.g. "already syncing").
    """
    if _lock.locked():
        return False, None

    global last_started_at, last_finished_at, last_result, last_error
    async with _lock:
        last_started_at = datetime.now(UTC)
        try:
            result = await sync_fn()
            last_result = result
            last_error = None
            return True, result
        except RuntimeError as exc:
            last_error = str(exc)
            raise
        finally:
            last_finished_at = datetime.now(UTC)
