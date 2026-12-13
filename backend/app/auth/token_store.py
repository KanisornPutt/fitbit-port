"""Encrypted storage for the Google OAuth token.

Prefers the OS keyring; falls back to a Fernet-encrypted row in SQLite
(`settings.token_encryption_key`) for headless/CI environments where no
keyring backend is available.
"""

import json
import time
from dataclasses import dataclass

import keyring
from cryptography.fernet import Fernet

from app.config import settings

KEYRING_SERVICE = "fitbit-port"
KEYRING_USERNAME = "google-health-token"


@dataclass
class StoredToken:
    access_token: str
    refresh_token: str
    expires_at: float
    obtained_at: float

    @property
    def is_expired(self) -> bool:
        return time.time() >= self.expires_at

    @property
    def age_days(self) -> float:
        return (time.time() - self.obtained_at) / 86400


def _fernet() -> Fernet:
    if not settings.token_encryption_key:
        raise RuntimeError(
            "token_encryption_key is not set; generate one with "
            "`python -c \"from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())\"` "
            "and put it in .env, or rely on the OS keyring instead."
        )
    return Fernet(settings.token_encryption_key.encode())


def save_token(token: StoredToken) -> None:
    payload = json.dumps(token.__dict__)
    try:
        keyring.set_password(KEYRING_SERVICE, KEYRING_USERNAME, payload)
        return
    except Exception:
        pass
    encrypted = _fernet().encrypt(payload.encode())
    from app.db.session import get_connection

    with get_connection() as conn:
        conn.execute(
            "INSERT OR REPLACE INTO tokens (id, encrypted_payload) VALUES (1, ?)",
            (encrypted,),
        )
        conn.commit()


def load_token() -> StoredToken | None:
    try:
        payload = keyring.get_password(KEYRING_SERVICE, KEYRING_USERNAME)
        if payload:
            return StoredToken(**json.loads(payload))
    except Exception:
        pass

    from app.db.session import get_connection

    with get_connection() as conn:
        row = conn.execute("SELECT encrypted_payload FROM tokens WHERE id = 1").fetchone()
        if not row:
            return None
        decrypted = _fernet().decrypt(row[0])
        return StoredToken(**json.loads(decrypted))


def delete_token() -> None:
    """Remove the stored token from the keyring and from the database fallback."""
    try:
        keyring.delete_password(KEYRING_SERVICE, KEYRING_USERNAME)
    except Exception:
        pass
    from app.db.session import get_connection

    with get_connection() as conn:
        conn.execute("DELETE FROM tokens")
        conn.commit()
