import asyncio
import hashlib
import shutil
import subprocess
import sys
from datetime import datetime
from typing import Literal

from fastapi import APIRouter, BackgroundTasks, Depends, Header, HTTPException, Request, Response
from fastapi.responses import FileResponse
from pydantic import BaseModel, StrictBool

from app import backup, backup_folder, backup_schedule, copy_share, maintenance, restore, retention, uploads
from app.api.app_info import require_local
from app.config import settings
from app.db.session import get_connection

router = APIRouter(prefix="/api/backup", tags=["backup"])


def require_copy_key(x_copy_key: str = Header(default="")) -> None:
    """The shared key of the copy routes (D-D3). Off, too short or wrong all look the same
    from outside: 404, as if the route didn't exist."""
    if not copy_share.key_matches(x_copy_key):
        raise HTTPException(status_code=404, detail="Not Found")


@router.get("/latest", dependencies=[Depends(require_copy_key)])
def latest_backup(if_none_match: str = Header(default="")) -> Response:
    """The newest regular backup, for the copy on another computer (R14-D01). `ETag` is the
    file name, so a caller that already has it gets 304 and no download."""
    files = [p for p in backup.list_backups() if p.name.endswith(".gz")]
    if not files:
        raise HTTPException(status_code=409, detail="There is no backup yet.")
    newest = files[-1]
    etag = f'"{newest.name}"'
    if if_none_match == etag:
        return Response(status_code=304, headers={"ETag": etag})
    with newest.open("rb") as f:
        digest = hashlib.file_digest(f, "sha256").hexdigest()
    return FileResponse(
        newest,
        media_type="application/gzip",
        filename=newest.name,
        headers={"ETag": etag, "X-Backup-SHA256": digest, "Cache-Control": "no-store"},
    )


class CopiedBody(BaseModel):
    name: str


@router.post("/copied", dependencies=[Depends(require_copy_key)])
def backup_copied(body: CopiedBody) -> dict:
    """The other computer has saved and checked this backup (D-D6)."""
    if not backup.parse_backup_time(body.name):
        raise HTTPException(status_code=422, detail="Not a backup name.")
    copy_share.record(body.name)
    return {"ok": True}


@router.get("/status")
def backup_status() -> dict:
    return backup.status()


class ScheduleBody(BaseModel):
    auto: StrictBool | None = None
    time: str | None = None
    catch_up: StrictBool | None = None
    warn_stale: StrictBool | None = None


@router.get("/schedule")
def get_schedule() -> dict:
    return backup_schedule.get_schedule()


@router.put("/schedule")
def put_schedule(body: ScheduleBody) -> dict:
    if not settings.sync_enabled:
        raise HTTPException(status_code=501, detail="Changing the backup schedule is turned off in demo mode.")
    try:
        return backup_schedule.set_schedule(body.model_dump(exclude_none=True))
    except backup_schedule.ScheduleError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("/now")
async def backup_now() -> dict:
    try:
        await asyncio.to_thread(backup.run_backup)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"backup failed: {exc}") from exc
    return backup.status()


class FreeBody(BaseModel):
    years: Literal[1, 2, 3, 4, 5]


def _describe(p, folder) -> dict:
    st = p.stat()
    return {
        "name": p.name,
        "path": str(p.resolve()),
        "bytes": st.st_size,
        "created_at": datetime.fromtimestamp(st.st_mtime).astimezone().isoformat(),
        "folder": str(folder),
        "kind": backup.backup_kind(p.name),
    }


def _kept_backups() -> list[dict]:
    return [_describe(p, p.parent) for p in reversed(backup.list_kept_backups())]


def _restorable_backups() -> list[dict]:
    """Kept-forever backups in the effective folder and in the default folder (deduplicated)."""
    seen: set[str] = set()
    out = []
    for folder in (backup.effective_backup_dir()[0], settings.backup_dir):
        for p in reversed(backup.list_kept_backups(folder)):
            key = str(p.resolve())
            if key not in seen:
                seen.add(key)
                out.append(_describe(p, folder))
    return out


@router.get("/minute-detail")
def minute_detail() -> dict:
    """Database size, where minute detail starts, per period the approximate bytes it would
    free, and the kept-forever backups."""
    with get_connection() as conn:
        return {
            **retention.estimate(conn),
            "approximate": True,
            "kept_backups": _kept_backups(),
            "restorable_backups": _restorable_backups(),
            "backup_dir": str(backup.effective_backup_dir()[0]),
        }


@router.post("/minute-detail/free")
async def free_minute_detail(body: FreeBody) -> dict:
    """Back up (kept forever), then remove minute detail older than `years`. A failure before
    the removal is committed changes nothing."""
    try:
        return await asyncio.to_thread(retention.free, body.years)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"nothing was removed: {exc}") from exc


class BringBackBody(BaseModel):
    path: str


@router.post("/minute-detail/bring-back")
async def bring_back_minute_detail(body: BringBackBody) -> dict:
    """Merge the minute detail of a backup back in (R8-09). A failure before the commit changes nothing."""
    try:
        return await asyncio.to_thread(retention.bring_back, body.path)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Nothing was changed: {exc}") from exc


async def _pick(kind: str) -> dict:
    require_local()
    if not settings.sync_enabled:
        raise HTTPException(status_code=501, detail="Choosing a folder or file is turned off in demo mode.")
    try:
        path = await asyncio.to_thread(backup_folder.pick_path, kind)
    except backup_folder.PickerUnavailable as exc:
        raise HTTPException(status_code=501, detail=f"{exc} Type the path instead.") from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"The picker failed: {exc}") from exc
    return {"cancelled": True} if not path else {"path": path}


@router.post("/minute-detail/pick-file")
async def pick_backup_file() -> dict:
    return await _pick("file")


@router.get("/folder")
def get_folder() -> dict:
    return backup_folder.folder_info()


@router.post("/folder/pick")
async def pick_folder() -> dict:
    return await _pick("folder")


class FolderPathBody(BaseModel):
    path: str


class FolderApplyBody(BaseModel):
    path: str
    move: bool  # required: the caller must say explicitly


class FolderResetBody(BaseModel):
    move: bool


@router.post("/folder/check")
def check_folder(body: FolderPathBody) -> dict:
    require_local()
    return backup_folder.check_folder(body.path)


def _apply(path: str | None, move: bool) -> dict:
    try:
        return backup_folder.apply_folder(path, move)
    except backup_folder.FolderError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/folder/apply")
async def apply_folder(body: FolderApplyBody) -> dict:
    require_local()
    if not settings.sync_enabled:
        raise HTTPException(status_code=501, detail="Changing the backup folder is turned off in demo mode.")
    return await asyncio.to_thread(_apply, body.path, body.move)


@router.post("/folder/reset")
async def reset_folder(body: FolderResetBody) -> dict:
    require_local()
    if not settings.sync_enabled:
        raise HTTPException(status_code=501, detail="Changing the backup folder is turned off in demo mode.")
    return await asyncio.to_thread(_apply, None, body.move)


def _opener() -> str | None:
    return shutil.which("open" if sys.platform == "darwin" else "xdg-open")


@router.post("/reveal")
def reveal_backup_folder() -> dict:
    """Open the backups folder in the OS file manager (fixed argv, no user input)."""
    require_local()
    if not settings.sync_enabled:
        raise HTTPException(status_code=501, detail="Opening folders is turned off in demo mode.")
    opener = _opener()
    if not opener:
        raise HTTPException(status_code=501, detail=f"Can't open a file manager here. The folder is {backup.effective_backup_dir()[0]}")
    folder = backup.effective_backup_dir()[0]
    folder.mkdir(parents=True, exist_ok=True)
    try:
        subprocess.Popen([opener, str(folder)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)  # noqa: S603
    except OSError as exc:
        raise HTTPException(status_code=501, detail=f"Can't open a file manager here ({exc}). The folder is {folder}") from exc
    return {"opened": str(folder)}


# -- restore a backup (requirements-backup-restore.md) -----------------------------------------


def _all_backups() -> list[dict]:
    """Every backup file in the effective and default folders, newest first (D-B1)."""
    seen: set[str] = set()
    out = []
    for folder in (backup.effective_backup_dir()[0], settings.backup_dir):
        for p in backup.list_backups(folder) + backup.list_kept_backups(folder):
            key = str(p.resolve())
            if key not in seen:
                seen.add(key)
                out.append(_describe(p, folder))
    return sorted(out, key=lambda d: d["created_at"], reverse=True)


@router.get("/restorable")
def restorable_backups() -> dict:
    return {"backups": _all_backups(), "backup_dir": str(backup.effective_backup_dir()[0])}


class RestoreCheckBody(BaseModel):
    path: str


class RestoreBody(BaseModel):
    path: str
    accept_warning: StrictBool = False


def _refuse_in_demo() -> None:
    if not settings.sync_enabled:
        raise HTTPException(status_code=409, detail="Restoring a backup is turned off in demo mode.")


@router.post("/restore/check")
async def restore_check(body: RestoreCheckBody) -> dict:
    _refuse_in_demo()
    return await asyncio.to_thread(restore.inspect, body.path)


@router.post("/restore")
async def restore_backup(body: RestoreBody, background: BackgroundTasks) -> dict:
    """Safety backup, then replace the whole database with the chosen backup (D-B7)."""
    _refuse_in_demo()
    try:
        result = await restore.restore(body.path, body.accept_warning)
    except maintenance.MaintenanceBusy as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except restore.RestoreError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    background.add_task(restore.sync_after_restore)  # runs after the pause has ended
    return result


@router.post("/restore/pick-file")
async def restore_pick_file() -> dict:
    return await _pick("file")


@router.post("/restore/upload")
async def restore_upload(request: Request, name: str) -> dict:
    """Receive a backup file (raw body) for restoring on a server (R14-A06)."""
    _refuse_in_demo()
    path = await uploads.save_upload(request, "restore", name)
    return {"path": str(path)}
