from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app import app_settings
from app.chat import digest, weekly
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
    weekly.maybe_run_weekly()
    return {"status": "ok", "results": results}


@router.get("/status")
def sync_status_endpoint() -> dict:
    return sync_status.status()


class LookbackBody(BaseModel):
    days: int = Field(ge=app_settings.LOOKBACK_MIN, le=app_settings.LOOKBACK_MAX)


@router.get("/history")
def history_progress() -> dict:
    return history_import.progress()


@router.put("/history/lookback")
def set_history_lookback(body: LookbackBody) -> dict:
    app_settings.set_lookback_days(body.days)
    return history_import.progress()


@router.post("/history/fetch", status_code=202)
async def start_history_fetch() -> dict:
    """Start fetching the gap between the look-back start and the oldest stored day."""
    if not settings.sync_enabled:
        raise HTTPException(status_code=409, detail=SYNC_DISABLED_MESSAGE)
    try:
        history_import.start()
    except history_import.AlreadyRunning as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except RuntimeError as exc:  # not authenticated
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return {"status": "started"}


@router.post("/history/stop")
def stop_history_fetch() -> dict:
    return {"status": history_import.stop()}
