from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app import maintenance, wipe
from app.config import settings

router = APIRouter(prefix="/data", tags=["data"])


class WipeBody(BaseModel):
    confirm: str


@router.post("/wipe")
async def wipe_data(body: WipeBody) -> dict:
    """Back up (kept forever), then clear everything that belongs to the person (D-06, D-07)."""
    if not settings.sync_enabled:
        raise HTTPException(status_code=409, detail="Wiping data is turned off in demo mode.")
    if body.confirm != wipe.CONFIRM_TEXT:
        raise HTTPException(status_code=400, detail=f"Type {wipe.CONFIRM_TEXT} to confirm.")
    try:
        return await wipe.wipe_all()
    except maintenance.MaintenanceBusy as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except wipe.WipeError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
