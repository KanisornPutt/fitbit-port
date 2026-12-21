"""`GET /api/app-info`: how this backend is running (R14-A05) and its version."""

from importlib import metadata

from fastapi import APIRouter, HTTPException

from app.config import settings

router = APIRouter(prefix="/api/app-info", tags=["app-info"])

SERVER_MODE_MESSAGE = "Not available when running on a server."


def require_local() -> None:
    """Routes that only make sense on a desktop answer 404 in server mode."""
    if settings.deploy_mode == "server":
        raise HTTPException(status_code=404, detail=SERVER_MODE_MESSAGE)


def _version() -> str:
    try:
        return metadata.version("fitbit-port-backend")
    except metadata.PackageNotFoundError:
        return "unknown"


@router.get("")
def app_info() -> dict:
    return {"deploy_mode": settings.deploy_mode, "version": _version()}
