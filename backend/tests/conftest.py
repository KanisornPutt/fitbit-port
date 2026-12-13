import json
import sqlite3
from pathlib import Path

import pytest

from app.auth.token_store import StoredToken
from app.db import session as db_session
from app.health_api.client import HealthApiClient

FIXTURES_DIR = Path(__file__).parent / "fixtures" / "health_api"


def load_fixture(name: str) -> dict:
    return json.loads((FIXTURES_DIR / f"{name}.json").read_text())


@pytest.fixture
def fake_token() -> StoredToken:
    return StoredToken(
        access_token="fake-access-token",
        refresh_token="fake-refresh-token",
        expires_at=9999999999.0,
        obtained_at=0.0,
    )


@pytest.fixture
def client(fake_token) -> HealthApiClient:
    return HealthApiClient(token=fake_token)


@pytest.fixture
def expired_client() -> HealthApiClient:
    expired_token = StoredToken(
        access_token="stale-access-token",
        refresh_token="fake-refresh-token",
        expires_at=0.0,
        obtained_at=0.0,
    )
    return HealthApiClient(token=expired_token)


@pytest.fixture(autouse=True)
def _never_the_real_database(tmp_path, monkeypatch):
    """Safety net: every test starts pointed at a throwaway database file, so a test
    that forgets `tmp_db` can never read or write the real backend/data/fitbit.db.
    (It is empty and schema-less; tests that need tables use `tmp_db`.)"""
    monkeypatch.setattr(db_session, "DB_PATH", tmp_path / "unconfigured-test.db")
    # Same for backups: a test that forgets to pick a folder must never write into the real
    # ~/.local/share/fitbit-port/backups (one did on 2026-12-10).
    from app.config import settings

    monkeypatch.setattr(settings, "backup_dir", tmp_path / "unconfigured-backups")
    # And logs: a test that runs the lifespan must never write into the real backend/data/logs.
    monkeypatch.setattr(settings, "log_dir", tmp_path / "logs")


@pytest.fixture
def tmp_db(tmp_path, monkeypatch) -> sqlite3.Connection:
    db_path = tmp_path / "fitbit-test.db"
    monkeypatch.setattr(db_session, "DB_PATH", db_path)
    db_session.init_db()
    with db_session.get_connection() as conn:
        yield conn


@pytest.fixture(autouse=True)
def _no_real_coach(monkeypatch):
    """Tests never start Claude Code (not even via the morning digest's sync hook);
    the tests that need the coach switch it on and pass a fake engine."""
    from app.config import settings

    monkeypatch.setattr(settings, "coach_enabled", False)


@pytest.fixture(autouse=True)
def _no_steps_distance_repair(request, monkeypatch):
    """The one-off steps/distance re-check (backlog item 9) stays out of sync tests that fake
    only some client methods; its own tests opt in with @pytest.mark.real_repair."""
    if request.node.get_closest_marker("real_repair"):
        return
    from app.sync import steps_distance_repair

    async def _skip(client=None):
        return None

    monkeypatch.setattr(steps_distance_repair, "run_if_needed", _skip)


@pytest.fixture(autouse=True)
def _no_real_weekly_review(request, monkeypatch):
    """0.12.2: the sync hooks also start the weekly review, which builds the real coach
    engine when none is passed. Outside its own tests it is a no-op, so no test can start a
    real coach run just because today falls in the review week."""
    if request.module.__name__.endswith("test_chat_weekly"):
        yield
        return
    from app.chat import weekly

    calls: list[int] = []
    monkeypatch.setattr(weekly, "maybe_run_weekly", lambda *a, **k: calls.append(1))
    request.node.weekly_calls = calls
    yield
