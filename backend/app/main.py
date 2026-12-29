import asyncio
import logging
from contextlib import asynccontextmanager
from datetime import datetime, timedelta

from apscheduler.schedulers.asyncio import AsyncIOScheduler
from fastapi import FastAPI

from app import backup_schedule, maintenance, mcp_http
from app.api import app_info as app_info_router
from app.api import auth as auth_router
from app.api import backup as backup_router
from app.api import chat as chat_router
from app.api import coach as coach_router
from app.api import data as data_router
from app.api import goals as goals_router
from app.api import heart_load as heart_load_router
from app.api import heart_rate as heart_rate_router
from app.api import insights as insights_router
from app.api import journal as journal_router
from app.api import logs as logs_router
from app.api import page_notes as page_notes_router
from app.api import profile as profile_router
from app.api import rhythm as rhythm_router
from app.api import service as service_router
from app.api import sleep as sleep_router
from app.api import summary as summary_router
from app.api import sync as sync_router
from app.api import takeout as takeout_router
from app.api import trends as trends_router
from app.api import vitals as vitals_router
from app.chat import digest, warm, weekly
from app.chat import runs as chat_runs
from app.config import SYNC_DISABLED_MESSAGE, settings
from app.db.session import init_db
from app.logging_setup import setup_logging
from app.origins import parse_allowed_origins
from app.sync import migrate_hr
from app.sync import status as sync_status
from app.sync.worker import sync_all

logger = logging.getLogger(__name__)


async def _scheduled_sync() -> None:
    if not settings.sync_enabled:
        return
    try:
        started, _ = await sync_status.run_guarded(sync_all)
        if not started:
            logger.info("skipping sync: another sync is already in progress")
        else:
            digest.maybe_run_digest()
            weekly.maybe_run_weekly()  # 0.12.2 RWR-01: waits while the digest writes
    except RuntimeError:
        # Not authenticated yet — nothing to sync until the user connects.
        logger.info("skipping scheduled sync: not authenticated")
    finally:
        # R8.1-01: every sync tick also checks whether an automatic backup is due, whatever
        # the sync did (ran, skipped or failed).
        await _scheduled_backup()


async def _scheduled_backup() -> None:
    """Back up if one is due (see backup_schedule). Never raises."""
    if maintenance.is_busy():  # never back up a half-wiped or half-restored database
        return
    try:
        path = await asyncio.to_thread(backup_schedule.check_and_run)
        if path:
            logger.info("database backup written: %s", path)
    except Exception:
        logger.exception("scheduled database backup failed")


@asynccontextmanager
async def lifespan(app: FastAPI):
    setup_logging("backend")  # RL-01: after uvicorn has set up its own loggers
    init_db()
    warm_sweeper = asyncio.create_task(warm.sweeper())  # R8-05: closes idle warm coaches
    try:
        async with mcp_http.endpoint.running(), _lifespan_inner():
            yield
    finally:
        await chat_runs.stop_all()  # D-B7: running answers are saved as stopped
        warm_sweeper.cancel()
        await warm.pool.close_all()


@asynccontextmanager
async def _lifespan_inner():
    migrate_hr.start_in_background()  # R8-04: only if the old heart_rate table still exists
    if not settings.sync_enabled:
        # Demo mode: no scheduler at all. The nightly backup is skipped too, so
        # a demo database can never write into (or prune) the real backups.
        logger.warning("%s: no startup sync, scheduled sync or backup", SYNC_DISABLED_MESSAGE)
        yield
        return
    scheduler = AsyncIOScheduler(timezone=settings.timezone)
    scheduler.add_job(_scheduled_sync, "interval", minutes=settings.sync_interval_minutes)
    # Backups (R8.1-01): the check runs at the end of every sync tick, plus once shortly after start.
    scheduler.add_job(
        _scheduled_backup, "date", run_date=datetime.now().astimezone() + timedelta(seconds=30),
        max_instances=1, misfire_grace_time=None,
    )
    scheduler.start()
    # Fire-and-forget: sync on app start per FR-008, but don't make the
    # server wait on it — a slow sync used to block every request (even
    # /health) until it finished, sometimes for minutes.
    startup_sync_task = asyncio.create_task(_scheduled_sync())
    try:
        yield
    finally:
        startup_sync_task.cancel()
        scheduler.shutdown(wait=False)


app = FastAPI(title="FitBit Port API", version="0.1.0", lifespan=lifespan)


# CSRF guard for this local, cookie-less API: a web page in the same browser could
# otherwise POST to this machine's own port. Requests that change data must come from this
# app's own pages (or from tools with no Origin at all, like curl, tests and MCP).
# The list comes from ALLOWED_ORIGINS in .env (see app.origins), read once at start-up.
_LOCAL_ORIGINS = parse_allowed_origins(settings.allowed_origins, settings.frontend_url, settings.public_url)


@app.middleware("http")
async def reject_cross_site_writes(request, call_next):
    if request.method in ("POST", "PUT", "PATCH", "DELETE"):
        origin = request.headers.get("origin")
        site = request.headers.get("sec-fetch-site")
        if (origin and origin.rstrip("/") not in _LOCAL_ORIGINS) or site == "cross-site":
            from fastapi.responses import JSONResponse

            return JSONResponse({"detail": "Cross-site request refused."}, status_code=403)
    return await call_next(request)

@app.middleware("http")
async def hold_writes_during_maintenance(request, call_next):
    # While the maintenance pause is on (wipe, restore, Takeout import), writes get 503. The one
    # exception: Stop for the Takeout import, which runs inside the pause it is meant to end.
    if request.url.path == "/api/takeout/stop":
        return await call_next(request)
    return maintenance.busy_response(request.method) or await call_next(request)


app.include_router(auth_router.router)
app.include_router(app_info_router.router)
app.include_router(data_router.router)
app.include_router(backup_router.router)
app.include_router(logs_router.router)
app.include_router(sync_router.router)
app.include_router(takeout_router.router)
app.include_router(service_router.router)
app.include_router(summary_router.router)
app.include_router(sleep_router.router)
app.include_router(vitals_router.router)
app.include_router(rhythm_router.router)
app.include_router(heart_rate_router.router)
app.include_router(heart_load_router.router)
app.include_router(trends_router.router)
app.include_router(journal_router.router)
app.include_router(insights_router.router)
app.include_router(goals_router.router)
app.include_router(coach_router.router)
app.include_router(chat_router.router)
app.include_router(page_notes_router.router)
app.include_router(profile_router.router)


app.add_route(mcp_http.PATH, mcp_http.endpoint, include_in_schema=False)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}
