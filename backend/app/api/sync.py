from fastapi import APIRouter

router = APIRouter(prefix="/sync", tags=["sync"])


@router.post("/now")
async def sync_now() -> dict:
    # TODO: Phase 2 — invoke app.sync.worker.run_once() for each data type.
    return {"status": "not_implemented"}
