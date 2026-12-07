"""Google Takeout import endpoints (R7-03). Reads the export from the given local
path only; the one thing written is the database."""

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app.sync import takeout

router = APIRouter(prefix="/api/takeout", tags=["takeout"])


class ImportRequest(BaseModel):
    path: str
    restart: bool = False


@router.post("/import", status_code=202)
async def start_import(body: ImportRequest) -> dict:
    try:
        takeout.start(body.path, restart=body.restart)
    except takeout.AlreadyRunning as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except takeout.TakeoutError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"status": "started"}


@router.get("/import")
def import_progress() -> dict:
    return takeout.progress()
