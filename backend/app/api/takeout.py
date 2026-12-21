"""Import a Google Health Takeout export (RT-05): pick, check, import, status, stop."""

import asyncio
from typing import Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, StrictBool

from app import backup, backup_folder, maintenance, uploads
from app.api.app_info import require_local
from app.config import settings
from app.sync.takeout import job
from app.sync.takeout.reader import FormatChanged, TakeoutError

router = APIRouter(prefix="/api/takeout", tags=["takeout"])

DEMO_MESSAGE = "Importing a Takeout export is turned off in demo mode."


def _demo_guard() -> None:
    if not settings.sync_enabled:
        raise HTTPException(status_code=409, detail=DEMO_MESSAGE)


class PickBody(BaseModel):
    kind: Literal["zip", "folder"] = "zip"


@router.post("/pick")
async def pick(body: PickBody | None = None) -> dict:
    """Native file picker: one or more Takeout .zip parts, or the extracted folder."""
    require_local()
    _demo_guard()
    kind = (body.kind if body else "zip")
    try:
        paths = await asyncio.to_thread(backup_folder.pick_paths, f"takeout-{kind}", kind == "zip")
    except backup_folder.PickerUnavailable as exc:
        raise HTTPException(status_code=501, detail=f"{exc} Type the path instead.") from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"The picker failed: {exc}") from exc
    return {"cancelled": True} if not paths else {"paths": paths}


class PathsBody(BaseModel):
    paths: list[str]


class ImportBody(PathsBody):
    confirmed_owner: StrictBool = False


def _clean(paths: list[str]) -> list[str]:
    cleaned = [p.strip() for p in paths if p and p.strip()]
    if not cleaned:
        raise HTTPException(status_code=422, detail="Choose the .zip file (or the extracted folder) from Google Takeout.")
    return cleaned


@router.post("/check")
async def check(body: PathsBody) -> dict:
    """Whose export is it, and what would importing add? Writes nothing."""
    _demo_guard()
    paths = _clean(body.paths)
    try:
        return await asyncio.to_thread(job.check, paths)
    except FormatChanged as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except TakeoutError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("/import")
async def start_import(body: ImportBody) -> dict:
    _demo_guard()
    paths = _clean(body.paths)
    if maintenance.is_busy():
        raise HTTPException(status_code=503, detail=maintenance.busy_message())
    if job.is_running():
        raise HTTPException(status_code=409, detail="A Takeout import is already running.")
    if backup.effective_backup_dir()[1] == "chosen_missing":
        raise HTTPException(
            status_code=409,
            detail="Your chosen backup folder isn't available (drive unplugged?), so no safety backup can be "
                   "saved there. Reconnect it or reset to the default folder, then try again.",
        )
    try:
        checked = await asyncio.to_thread(job.check_account_only, paths)
    except TakeoutError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    if checked["result"] == "refused":
        raise HTTPException(status_code=409, detail=checked.get("message") or "This export doesn't belong to this account.")
    if checked["result"] == "ask" and not body.confirmed_owner:
        raise HTTPException(status_code=409, detail="Confirm that this export is from the account connected now.")
    try:
        job.start(paths)
    except job.AlreadyRunning as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return job.status()


@router.get("/status")
def status() -> dict:
    return job.status()


@router.post("/upload")
async def upload(request: Request, name: str) -> dict:
    """Receive a Takeout .zip (raw body) for importing on a server (R14-A06)."""
    _demo_guard()
    path = await uploads.save_upload(request, "takeout", name)
    return {"paths": [str(path)]}


@router.post("/stop")
def stop() -> dict:
    return {"result": job.stop()}
