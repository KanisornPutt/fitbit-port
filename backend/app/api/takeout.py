"""Google Takeout import endpoints (R7-03). Reads the export from the given local
path only; the one thing written is the database."""

import asyncio

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app import backup_folder
from app.config import settings
from app.sync import takeout

router = APIRouter(prefix="/api/takeout", tags=["takeout"])


class ImportRequest(BaseModel):
    path: str
    restart: bool = False


def _require_real_mode() -> None:
    # Demo mode never touches real data sources (same as the sync and auth routes).
    if not settings.sync_enabled:
        raise HTTPException(status_code=404, detail="Not available in demo mode.")


@router.post("/import", status_code=202)
async def start_import(body: ImportRequest) -> dict:
    _require_real_mode()
    try:
        # Path checks and the export scan are blocking file I/O: run them in a worker
        # thread so a large export never stalls the event loop.
        checked = await asyncio.to_thread(takeout.check_source, body.path)
        takeout.start(body.path, restart=body.restart, checked_path=checked)
    except takeout.AlreadyRunning as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except takeout.TakeoutError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"status": "started"}


@router.get("/import")
def import_progress() -> dict:
    _require_real_mode()
    return takeout.progress()


@router.post("/pick/{kind}")
async def pick_export(kind: str) -> dict:
    """Open the system file picker for the export: kind "zip" or "folder"."""
    _require_real_mode()
    if kind not in ("zip", "folder"):
        raise HTTPException(status_code=404, detail="Unknown picker.")
    try:
        path = await asyncio.to_thread(backup_folder.pick_path, f"takeout-{kind}")
    except backup_folder.PickerUnavailable as exc:
        raise HTTPException(status_code=501, detail=f"{exc} Type the path instead.") from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"The picker failed: {exc}") from exc
    return {"cancelled": True} if not path else {"path": path}
