"""Log files in Settings (requirements-logging RL-04): where they are, how big, show the
folder, delete them all. Only `<name>.log` and `<name>.log.N` regular files directly inside
the log folder are ever listed or touched; never a symlink, a subfolder or anything outside."""

import os
import re
import subprocess
from datetime import datetime
from pathlib import Path

from fastapi import APIRouter, HTTPException

from app.api.app_info import SERVER_MODE_MESSAGE, require_local
from app.api.backup import _opener
from app.config import log_dir_path, settings

router = APIRouter(prefix="/api/logs", tags=["logs"])

_LOG_NAME = re.compile(r"^[A-Za-z0-9_-]+\.log(\.[0-9]+)?$")


def _log_files(folder: Path) -> list[Path]:
    if not folder.is_dir():
        return []
    return sorted(
        p for p in folder.iterdir()
        if _LOG_NAME.match(p.name) and not p.is_symlink() and p.is_file()
    )


def _reveal_unavailable() -> str | None:
    if settings.deploy_mode == "server":
        return SERVER_MODE_MESSAGE
    if not settings.sync_enabled:
        return "Opening folders is turned off in demo mode."
    if not _opener():
        return "There's no file manager to open here (for example in Docker). Copy the path instead."
    return None


def _describe() -> dict:
    folder = log_dir_path()
    files = []
    for p in _log_files(folder):
        st = p.stat()
        files.append({
            "name": p.name,
            "bytes": st.st_size,
            "modified": datetime.fromtimestamp(st.st_mtime).astimezone().isoformat(timespec="seconds"),
        })
    reason = _reveal_unavailable()
    return {
        "path": str(folder),
        "total_bytes": sum(f["bytes"] for f in files),
        "files": files,
        "can_reveal": reason is None,
        "reveal_unavailable_reason": reason,
    }


@router.get("")
def get_logs() -> dict:
    return _describe()


@router.post("/reveal")
def reveal_logs() -> dict:
    """Open the log folder in the OS file manager (fixed argv, no user input)."""
    require_local()
    reason = _reveal_unavailable()
    if reason:
        raise HTTPException(status_code=501, detail=reason)
    folder = log_dir_path()
    folder.mkdir(parents=True, exist_ok=True)
    try:
        subprocess.Popen([_opener(), str(folder)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except OSError as exc:
        raise HTTPException(status_code=501, detail=f"Can't open a file manager here ({exc}). The folder is {folder}") from exc
    return {"opened": str(folder)}


@router.post("/delete-all")
def delete_all_logs() -> dict:
    """D3: old files (`*.log.N`) are removed; current files (`*.log`) are emptied in place, since a
    running process (this one, the MCP server) still has them open and keeps appending."""
    for p in _log_files(log_dir_path()):
        try:
            if p.suffix == ".log":
                os.truncate(p, 0)
            else:
                p.unlink()
        except FileNotFoundError:
            pass
    return _describe()
