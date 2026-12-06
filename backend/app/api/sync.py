from fastapi import APIRouter, HTTPException

from app.chat import digest
from app.config import SYNC_DISABLED_MESSAGE, settings
from app.sync import history_import
from app.sync import status as sync_status
from app.sync.worker import sync_all

router = APIRouter(prefix="/sync", tags=["sync"])


@router.post("/now")
async def sync_now() -> dict:
    if not settings.sync_enabled:
        return {"status": "disabled", "message": SYNC_DISABLED_MESSAGE, "results": None}
    try:
        started, results = await sync_status.run_guarded(sync_all)
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    if not started:
        return {"status": "already_syncing", "results": None}
    digest.maybe_run_digest()
    return {"status": "ok", "results": results}


@router.get("/status")
def sync_status_endpoint() -> dict:
    return sync_status.status()


@router.post("/history-import", status_code=202)
async def start_history_import() -> dict:
    """Start the one-time full-history import in the background (R3-04)."""
    if not settings.sync_enabled:
        raise HTTPException(status_code=409, detail=SYNC_DISABLED_MESSAGE)
    try:
        history_import.start()
    except history_import.AlreadyRunning as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except RuntimeError as exc:  # not authenticated
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return {"status": "started"}


@router.get("/history-import")
def history_import_progress() -> dict:
    return history_import.progress()
