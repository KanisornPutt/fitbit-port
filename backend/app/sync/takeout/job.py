"""Check, preview and import a Takeout export (D-T7, D-T8, RT-04, RT-05).

`check` is a plain function (account check + preview, nothing written). `start` runs the import
as a background task, like History fetch: a progress bar (files read out of total, current type),
a Stop button, one transaction per batch (a file, or a few days of a type). It runs inside the
shared maintenance pause, after a safety backup; if the backup fails nothing is imported. Every
write is "add if missing", so running it again after a stop or a crash just carries on.
"""

import asyncio
import logging
import threading
from datetime import UTC, datetime

from app import maintenance
from app.db.session import get_connection
from app.sync.takeout import mapping as m
from app.sync.takeout import plan
from app.sync.takeout.account import check_account
from app.sync.takeout.reader import Export, TakeoutError
from app.sync.worker import _WRITE_LOCK

logger = logging.getLogger(__name__)

BACKUP_PREFIX = "fitbit-before-import"

_running = False
_task: asyncio.Task | None = None
_stop = threading.Event()
_phase: str | None = None  # "waiting" | "backup" | "importing"
_files_done = 0
_files_total = 0
_current: str | None = None
_outcome: str | None = None  # "done" | "stopped" | "failed" (this process only)
_error: str | None = None
_result: dict | None = None


class AlreadyRunning(RuntimeError):
    pass


def is_running() -> bool:
    return _running


def _open(paths: list[str]) -> Export:
    return Export(paths, m.TYPE_FOLDERS)


def _summary(stats: dict[str, plan.TypeStats]) -> list[dict]:
    out = []
    for key in m.ORDER:
        s = stats.get(key)
        if s is None or s.first is None:
            continue
        out.append({"type": key, "label": m.LABELS[key], "first": s.first, "last": s.last,
                    "new_days": s.new_days, "new_items": s.new_items,
                    "items_are": m.COUNTS_ITEMS.get(key)})
    return out


def _lines(types: list[dict]) -> list[str]:
    lines = []
    for t in types:
        if t["items_are"]:
            n = t["new_items"]
            if n:
                lines.append(f"{n} {t['items_are'] if n != 1 else t['items_are'][:-1]}")
        elif t["new_days"]:
            n = t["new_days"]
            lines.append(f"{n} day{'' if n == 1 else 's'} of {t['label']}")
    return lines


# -- check (account + preview), nothing written ----------------------------------------------------


def check_account_only(paths: list[str]) -> dict:
    """Just the account check (the import runs it again: the client's earlier answer isn't trusted)."""
    with _open(paths) as ex, get_connection() as conn:
        return check_account(ex, conn)


def check(paths: list[str]) -> dict:
    """Account check, then (unless refused) what the import would add. Blocking: run in a thread."""
    with _open(paths) as ex, get_connection() as conn:
        account = check_account(ex, conn)
        out: dict = {"account": account, "files": plan.count_files(ex), "types": [], "nothing_new": None}
        if account["result"] == "refused":
            return out
        ctx = plan.Ctx(ex, conn)
        for _ in plan.iter_batches(ctx):
            pass
        out["types"] = _summary(ctx.stats)
        out["nothing_new"] = not any(t["new_days"] or t["new_items"] for t in out["types"])
        logger.info("takeout check: %d file(s), %d type(s) with data, nothing_new=%s",
                    out["files"], len(out["types"]), out["nothing_new"])
        return out


# -- the import --------------------------------------------------------------------------------


def _on_file(key: str) -> None:
    global _files_done, _current
    if _stop.is_set():
        raise plan.Stopped()
    _files_done += 1
    _current = m.LABELS.get(key, key)


def _make_backup() -> None:
    from app import backup

    if backup.effective_backup_dir()[1] == "chosen_missing":
        raise RuntimeError(
            "Your chosen backup folder isn't available (drive unplugged?). Reconnect it or reset to the default folder."
        )
    backup.run_backup(prefix=BACKUP_PREFIX)


def _import_blocking(paths: list[str]) -> list[dict]:
    global _files_total, _files_done, _result
    with _open(paths) as ex, get_connection() as conn:
        _files_total, _files_done = plan.count_files(ex), 0
        ctx = plan.Ctx(ex, conn, on_file=_on_file)
        try:
            for batch in plan.iter_batches(ctx):
                if _stop.is_set():
                    raise plan.Stopped()
                with _WRITE_LOCK:
                    try:
                        batch.write(conn)
                        conn.commit()
                    except BaseException:
                        conn.rollback()
                        raise
        finally:
            # what was added so far (also after a stop), for the summary
            types = _summary(ctx.stats)
            _result = {"lines": _lines(types), "types": types, "finished_at": datetime.now(UTC).isoformat()}
        return types


async def _go(paths: list[str]) -> None:
    global _running, _phase, _outcome, _error
    try:
        async with maintenance.paused("importing a Takeout export"):
            _phase = "backup"
            try:
                await asyncio.to_thread(_make_backup)
            except Exception as exc:  # noqa: BLE001
                logger.warning("takeout import: safety backup failed; nothing imported")
                _error = f"The safety backup failed, so nothing was imported ({exc})."
                _outcome = "failed"
                return
            if _stop.is_set():
                _outcome = "stopped"
                return
            _phase = "importing"
            await asyncio.to_thread(_import_blocking, paths)
            _outcome = "done"
            logger.info("takeout import done: %s", "; ".join(_result["lines"]) if _result else "nothing added")
    except plan.Stopped:
        _outcome = "stopped"
        logger.info("takeout import stopped")
    except maintenance.MaintenanceBusy as exc:
        _outcome, _error = "failed", str(exc)
    except TakeoutError as exc:
        _outcome, _error = "failed", str(exc)
    except Exception as exc:
        logger.exception("takeout import crashed")
        _outcome, _error = "failed", f"The import stopped with an error ({type(exc).__name__}). Nothing was lost: run it again to carry on."
    finally:
        _running, _phase = False, None


def start(paths: list[str]) -> None:
    """Begin the import in the background. Raises AlreadyRunning."""
    global _running, _task, _outcome, _error, _result, _files_done, _files_total, _current, _phase
    if _running:
        raise AlreadyRunning("A Takeout import is already running.")
    _running = True  # set synchronously so a second POST sees it
    _stop.clear()
    _outcome = _error = _result = _current = None
    _files_done = _files_total = 0
    _phase = "waiting"
    _task = asyncio.get_running_loop().create_task(_go(paths))


def stop() -> str:
    """Ask a running import to stop at the next file; it stays resumable. "stopping" or "idle"."""
    if _running:
        _stop.set()
        return "stopping"
    return "idle"


def forget() -> None:
    """Drop the last import's outcome (after a wipe or restore it describes data that's gone)."""
    global _outcome, _error, _result, _files_done, _files_total, _current, _phase
    if _running:
        return
    _outcome = _error = _result = _current = _phase = None
    _files_done = _files_total = 0


def status() -> dict:
    total = _files_total
    fraction = (_files_done / total) if total else 0.0
    if _running:
        state = "running"
    else:
        state = _outcome or "idle"
    return {
        "running": _running,
        "phase": _phase if _running else None,
        "status": state,
        "files_done": _files_done,
        "files_total": total,
        "fraction": round(min(fraction, 1.0), 4) if _running else (1.0 if state == "done" else round(min(fraction, 1.0), 4)),
        "current_type": _current if _running else None,
        "error": _error if not _running else None,
        "last_result": None if _running else _result,
    }
