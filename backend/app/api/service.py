"""Background-service on/off switch (R7-02). Demo mode has no service."""

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app import service_control
from app.api.app_info import require_local
from app.config import SYNC_DISABLED_MESSAGE, settings

router = APIRouter(prefix="/api/service", tags=["service"])


class ServiceUpdate(BaseModel):
    enabled: bool


def _require_real_mode() -> None:
    require_local()
    if not settings.sync_enabled:
        raise HTTPException(status_code=404, detail=SYNC_DISABLED_MESSAGE)


@router.get("")
def get_service() -> dict:
    _require_real_mode()
    return service_control.status()


@router.put("")
def set_service(update: ServiceUpdate) -> dict:
    _require_real_mode()
    try:
        return service_control.enable() if update.enabled else service_control.disable()
    except service_control.ServiceError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
