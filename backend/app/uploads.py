"""Uploaded backup and Takeout files (R14-A06): streamed to `<data dir>/uploads/<kind><suffix>`
through a temp file, size-limited, one file per kind (a new upload replaces the old one)."""

import asyncio
import os
from pathlib import Path

from fastapi import HTTPException, Request

from app.config import database_path, settings

KIND_SUFFIXES = {"restore": (".db.gz", ".db"), "takeout": (".zip",)}


def uploads_dir() -> Path:
    return database_path().parent / "uploads"


def _suffix(kind: str, name: str) -> str:
    base = Path(name.replace("\\", "/")).name.lower()
    for suffix in KIND_SUFFIXES[kind]:
        if base.endswith(suffix) and len(base) > len(suffix):
            return suffix
    wanted = " or ".join(KIND_SUFFIXES[kind])
    raise HTTPException(status_code=422, detail=f"The file name must end with {wanted}.")


async def save_upload(request: Request, kind: str, name: str) -> Path:
    """Stream the request body to disk; returns the final path."""
    suffix = _suffix(kind, name)
    limit = settings.upload_max_mb * 1024 * 1024
    folder = uploads_dir()
    folder.mkdir(parents=True, exist_ok=True)
    final = folder / f"{kind}{suffix}"
    tmp = folder / f"{kind}.part"
    size = 0
    try:
        with tmp.open("wb") as fh:
            async for chunk in request.stream():
                size += len(chunk)
                if size > limit:
                    raise HTTPException(
                        status_code=413,
                        detail=f"The file is larger than the {settings.upload_max_mb} MB limit.",
                    )
                await asyncio.to_thread(fh.write, chunk)
        if size == 0:
            raise HTTPException(status_code=422, detail="The upload was empty.")
        for suffix_old in KIND_SUFFIXES[kind]:  # one file per kind
            (folder / f"{kind}{suffix_old}").unlink(missing_ok=True)
        os.replace(tmp, final)
    except BaseException:
        tmp.unlink(missing_ok=True)
        raise
    return final
