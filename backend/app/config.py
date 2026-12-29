from pathlib import Path
from typing import Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import model_validator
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
    public_url: str = ""
    """Where the app is reached from outside (env `PUBLIC_URL`, e.g. `https://vm.tailnet.ts.net`,
    trailing slash stripped). When set it fills `google_oauth_redirect_uri` (+ `/auth/callback`)
    and `frontend_url`, unless those are set explicitly, and is added to the allowed origins."""
    deploy_mode: Literal["local", "server"] = "local"
    """`server` hides what only works on a desktop (service switch, pickers, "Show in folder")
    and makes `TIMEZONE` required. Env `DEPLOY_MODE`."""
    upload_max_mb: int = 2048
    """Largest backup or Takeout upload accepted, in MB (env `UPLOAD_MAX_MB`)."""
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

    copy_share_key: str = ""
    """Lets another computer of yours fetch the newest backup from `GET /api/backup/latest`
    (R14-D01, env `COPY_SHARE_KEY`). Empty = that route doesn't exist (404). At least 32
    characters; make one with: python -c "import secrets; print(secrets.token_urlsafe(32))" """

    mcp_share_key: str = ""
    """Lets Claude on another computer use this server's coach tools at `/mcp` (R14-G01): it
    must send this key as `Authorization: Bearer <key>`. Empty = off. 32+ characters."""
    mcp_remote_url: str = ""
    """On your own computer: the server's address, for the Claude Desktop bridge (R14-G02)."""
    mcp_remote_key: str = ""
    """The server's `MCP_SHARE_KEY`."""

    cloud_copy_url: str = ""
    """Address of your FitBit Port server, e.g. `https://vm.tailnet.ts.net`, to keep copies of
    its backups on this computer (`make copy-now`, R14-D02). Empty = off."""
    cloud_copy_key: str = ""
    """The server's `COPY_SHARE_KEY`."""
    cloud_copy_dir: Path = Path.home() / ".local" / "share" / "fitbit-port" / "cloud-copies"
    """Where those copies go: a folder of their own, never this app's `backup_dir`."""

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

    @model_validator(mode="after")
    def _derive_from_public_url_and_check_server(self) -> "Settings":
        public = self.public_url.strip().rstrip("/")
        object.__setattr__(self, "public_url", public)
        if public:
            if "google_oauth_redirect_uri" not in self.model_fields_set:
                object.__setattr__(self, "google_oauth_redirect_uri", public + "/auth/callback")
            if "frontend_url" not in self.model_fields_set:
                object.__setattr__(self, "frontend_url", public)
        if self.deploy_mode == "server":
            if "timezone" not in self.model_fields_set:
                raise ValueError("TIMEZONE must be set when DEPLOY_MODE=server")
            try:
                ZoneInfo(self.timezone)
            except (ZoneInfoNotFoundError, ValueError) as exc:
                raise ValueError(
                    f"TIMEZONE {self.timezone!r} is not a valid time zone name (DEPLOY_MODE=server)"
                ) from exc
        return self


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
