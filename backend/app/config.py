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
    google_oauth_scopes: list[str] = [
        "https://www.googleapis.com/auth/health.activity.read",
        "https://www.googleapis.com/auth/health.metrics.read",
        "https://www.googleapis.com/auth/health.sleep.read",
        "https://www.googleapis.com/auth/health.irn.read",
    ]

    database_url: str = f"sqlite:///{DATA_DIR / 'fitbit.db'}"
    timezone: str = "Asia/Bangkok"

    sync_interval_minutes: int = 30

    token_encryption_key: str = ""
    """Fernet key for encrypting the token row when the OS keyring is unavailable.
    Generate with: python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
    """


settings = Settings()
