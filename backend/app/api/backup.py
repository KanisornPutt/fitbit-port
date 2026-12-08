import asyncio
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app import backup, retention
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


class MinuteDetailBody(BaseModel):
    keep_years: Literal[0, 1, 2, 3, 4, 5]  # 0 = keep everything


@router.get("/minute-detail")
def minute_detail() -> dict:
    """Current limit, database size and, per choice, the approximate bytes it would free."""
    with get_connection() as conn:
        return {**retention.estimate(conn), "approximate": True}


@router.put("/minute-detail")
async def set_minute_detail(body: MinuteDetailBody) -> dict:
    """Set the limit. A limit that removes data makes a fresh backup first; if that
    fails nothing is changed."""
    try:
        return await asyncio.to_thread(retention.apply, body.keep_years)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"shrinking cancelled, nothing was removed: {exc}") from exc
