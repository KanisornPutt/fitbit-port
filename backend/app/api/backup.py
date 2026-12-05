import asyncio

from fastapi import APIRouter, HTTPException

from app import backup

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
