from fastapi import APIRouter, HTTPException

from app.sync import status as sync_status
from app.sync.worker import sync_all

router = APIRouter(prefix="/sync", tags=["sync"])


@router.post("/now")
async def sync_now() -> dict:
    try:
        started, results = await sync_status.run_guarded(sync_all)
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    if not started:
        return {"status": "already_syncing", "results": None}
    return {"status": "ok", "results": results}


@router.get("/status")
def sync_status_endpoint() -> dict:
    return sync_status.status()
