from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BACKEND_DIR / "data"
DATA_DIR.mkdir(exist_ok=True)


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=BACKEND_DIR / ".env", extra="ignore")

    google_client_id: str = ""
    google_client_secret: str = ""
    google_oauth_redirect_uri: str = "http://localhost:8000/auth/callback"
    frontend_url: str = "http://localhost:5173"
    allowed_origins: str = ""
    """Web origins allowed to send data-changing requests (env `ALLOWED_ORIGINS`), comma
    separated, e.g. `http://localhost:5173,http://localhost:5174`. Blank means the default
    list in `app.origins`; `frontend_url` is always allowed. Read at start-up."""
    google_oauth_scopes: list[str] = [
        "https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly",
        "https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly",
        "https://www.googleapis.com/auth/googlehealth.sleep.readonly",
        "https://www.googleapis.com/auth/googlehealth.irn.readonly",
    ]

    database_url: str = f"sqlite:///{DATA_DIR / 'fitbit.db'}"
    """`sqlite:///<path>` (relative paths resolve against the backend dir). Read by
    `app.db.session`, so `DATABASE_URL=sqlite:///data/demo.db` points the whole app
    at another file."""
    timezone: str = "Asia/Bangkok"

    sync_enabled: bool = True
    """Demo mode switch (env `SYNC_ENABLED=false`). When false the app never contacts
    Google: no startup sync, no scheduled sync or backup, `POST /sync/now` and the
    history import refuse, and `HealthApiClient` cannot be constructed (so a token
    found in the OS keyring is never read for syncing). See docs/guides/demo-mode.md."""

    sync_interval_minutes: int = 30
    sync_backfill_days: int = 90
    """How far back to backfill on first sync for a data type with no `sync_state` row."""
    sync_overlap_days: int = 2
    """Re-fetch this many days before the last cursor on every sync, so today's
    still-accumulating daily aggregates (and any late-arriving device data) get
    refreshed instead of frozen after the first sync that touches that day."""
    sync_intraday_overlap_hours: int = 3
    """Intraday data types (heart rate, steps, distance, active energy, active zone
    minutes, time in zone) re-fetch from their last stored reading (or cursor) minus
    this many hours, never further back than `sync_overlap_days`. Daily types keep
    `sync_overlap_days`."""
    sync_concurrency: int = 4
    """Sync jobs (data types) running at once. 1 = one after another."""
    sync_chunk_days: int = 7
    """Fetch and commit this many days at a time within a sync window, instead
    of the whole window in one shot — bounds memory for a long backfill at
    1-minute resolution and limits how much work a crash mid-sync can lose."""

    backup_dir: Path = Path.home() / ".local" / "share" / "fitbit-port" / "backups"
    """Where nightly database backups are written (outside the repo)."""
    backup_hour: int = 0
    """Starting value for the backup time (hour, local `timezone`); the value in Settings wins."""
    backup_keep_daily: int = 14
    backup_keep_monthly: int = 6

    coach_enabled: bool = True
    """Dashboard chat switch (env `COACH_ENABLED`). `make demo` sets it false: with it off
    `POST /api/chat` answers 503 and Claude Code is never started."""
    coach_model_default: str = "opus"
    """Model for a chat message that doesn't ask for one (`opus` or `sonnet`)."""
    coach_max_turns: int = 6
    """Model turns per chat message before the coach must answer with what it has."""
    coach_timeout_s: int = 90
    """Wall-clock limit for one chat message."""
    coach_max_concurrent: int = 2
    """Chat messages running at once; more get a `busy` error."""
    coach_warm_enabled: bool = True
    """Keep one Claude Code process alive per active conversation (R8-05) so follow-ups
    skip start-up. Off = a fresh process per message, as before."""
    coach_warm_idle_s: int = 300
    """A warm coach process idle this long is closed."""
    coach_warm_max: int = 2
    """Warm coach processes at once; opening another closes the least recently used idle one."""
    coach_claude_path: str = ""
    """Path of the `claude` binary; empty = look it up on PATH, then ~/.local/bin."""

    log_dir: Path = DATA_DIR / "logs"
    """Where the app writes its log files (env `LOG_DIR`; relative paths resolve against the
    backend dir). No setting in the app (requirements-logging D1). `make demo` points it at
    `data/demo-logs` so the demo never mixes with the real logs."""
    log_level: str = "INFO"
    """Level for the app's own loggers (env `LOG_LEVEL`, e.g. DEBUG)."""

    token_encryption_key: str = ""
    """Fernet key for encrypting the token row when the OS keyring is unavailable.
    Generate with: python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
    """


settings = Settings()

SYNC_DISABLED_MESSAGE = "sync disabled (demo mode)"


def database_path(url: str | None = None) -> Path:
    """The SQLite file `database_url` (default: the setting) points at."""
    url = settings.database_url if url is None else url
    prefix = "sqlite:///"
    if not url.startswith(prefix):
        raise ValueError(f"unsupported database_url {url!r}: expected {prefix}<path>")
    path = Path(url[len(prefix):]).expanduser()
    return path if path.is_absolute() else (BACKEND_DIR / path).resolve()


def log_dir_path() -> Path:
    """The log folder `log_dir` points at, resolved against the backend dir."""
    path = Path(settings.log_dir).expanduser()
    return path if path.is_absolute() else (BACKEND_DIR / path).resolve()
