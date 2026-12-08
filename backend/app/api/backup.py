import asyncio
import shutil
import subprocess
import sys
from datetime import datetime
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app import backup, retention
from app.config import settings
from app.db.session import get_connection

router = APIRouter(prefix="/api/backup", tags=["backup"])


@router.get("/status")
def backup_status() -> dict:
    return backup.status()


@router.post("/now")
async def backup_now() -> dict:
    try:
        await asyncio.to_thread(backup.run_backup)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"backup failed: {exc}") from exc
    return backup.status()


class FreeBody(BaseModel):
    years: Literal[1, 2, 3, 4, 5]


def _kept_backups() -> list[dict]:
    out = []
    for p in reversed(backup.list_kept_backups()):
        st = p.stat()
        out.append(
            {
                "name": p.name,
                "path": str(p.resolve()),
                "bytes": st.st_size,
                "created_at": datetime.fromtimestamp(st.st_mtime).astimezone().isoformat(),
            }
        )
    return out


@router.get("/minute-detail")
def minute_detail() -> dict:
    """Database size, where minute detail starts, per period the approximate bytes it would
    free, and the kept-forever backups."""
    with get_connection() as conn:
        return {
            **retention.estimate(conn),
            "approximate": True,
            "kept_backups": _kept_backups(),
            "backup_dir": str(settings.backup_dir),
        }


@router.post("/minute-detail/free")
async def free_minute_detail(body: FreeBody) -> dict:
    """Back up (kept forever), then remove minute detail older than `years`. A failure before
    the removal is committed changes nothing."""
    try:
        return await asyncio.to_thread(retention.free, body.years)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"nothing was removed: {exc}") from exc


def _opener() -> str | None:
    return shutil.which("open" if sys.platform == "darwin" else "xdg-open")


@router.post("/reveal")
def reveal_backup_folder() -> dict:
    """Open the backups folder in the OS file manager (fixed argv, no user input)."""
    if not settings.sync_enabled:
        raise HTTPException(status_code=501, detail="Opening folders is turned off in demo mode.")
    opener = _opener()
    if not opener:
        raise HTTPException(status_code=501, detail=f"Can't open a file manager here. The folder is {settings.backup_dir}")
    settings.backup_dir.mkdir(parents=True, exist_ok=True)
    try:
        subprocess.Popen([opener, str(settings.backup_dir)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)  # noqa: S603
    except OSError as exc:
        raise HTTPException(status_code=501, detail=f"Can't open a file manager here ({exc}). The folder is {settings.backup_dir}") from exc
    return {"opened": str(settings.backup_dir)}
