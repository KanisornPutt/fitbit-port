from fastapi import APIRouter, HTTPException

from app.sync.worker import sync_all

router = APIRouter(prefix="/sync", tags=["sync"])


@router.post("/now")
async def sync_now() -> dict:
    try:
        results = await sync_all()
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return {"status": "ok", "results": results}
