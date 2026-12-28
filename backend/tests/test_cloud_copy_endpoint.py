"""`GET /api/backup/latest` (R14-D01): off without a key, refuses a wrong one, sends the newest
regular backup. Invented file contents only."""

import hashlib
import logging
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from app import backup, copy_share, restore
from app.config import settings
from app.main import app

KEY = "k" * 40
URL = "/api/backup/latest"
OLD, NEW = "fitbit-20260101-000000.db.gz", "fitbit-20260102-000000.db.gz"


@pytest.fixture
def web(tmp_db, tmp_path, monkeypatch):
    folder = tmp_path / "backups"
    folder.mkdir()
    (folder / OLD).write_bytes(b"old")
    (folder / NEW).write_bytes(b"new")
    (folder / "fitbit-before-restore-20260103-000000.db.gz").write_bytes(b"kept forever")
    (folder / "fitbit-20260104-000000.db.gz.tmp").write_bytes(b"unfinished")
    monkeypatch.setattr(settings, "backup_dir", folder)
    monkeypatch.setattr(settings, "copy_share_key", KEY)
    return TestClient(app)


def test_sends_the_newest_regular_backup(web):
    r = web.get(URL, headers={"X-Copy-Key": KEY})
    assert r.status_code == 200 and r.content == b"new"
    assert r.headers["etag"] == f'"{NEW}"' and NEW in r.headers["content-disposition"]
    assert r.headers["x-backup-sha256"] == hashlib.sha256(b"new").hexdigest()


def test_nothing_is_sent_again_to_a_caller_that_has_it(web):
    r = web.get(URL, headers={"X-Copy-Key": KEY, "If-None-Match": f'"{NEW}"'})
    assert r.status_code == 304 and r.content == b""
    assert web.get(URL, headers={"X-Copy-Key": KEY, "If-None-Match": f'"{OLD}"'}).content == b"new"


@pytest.mark.parametrize("sent", [None, "", "wrong", KEY + "x", "é"])
def test_a_wrong_or_missing_key_gets_404_and_a_log_line(web, caplog, sent):
    headers = {} if sent is None else {"X-Copy-Key": sent.encode()}
    with caplog.at_level(logging.WARNING):
        r = web.get(URL, headers=headers)
    assert r.status_code == 404 and r.json() == {"detail": "Not Found"}
    assert "backup copy refused" in caplog.text and KEY not in caplog.text


@pytest.mark.parametrize("key", ["", "   ", "short"])
def test_off_without_a_proper_key(web, monkeypatch, key):
    monkeypatch.setattr(settings, "copy_share_key", key)
    for sent in ("", key):
        assert web.get(URL, headers={"X-Copy-Key": sent}).status_code == 404


def test_off_by_default():
    assert type(settings).model_fields["copy_share_key"].default == ""


def test_no_backup_yet(web, monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "backup_dir", tmp_path / "none")
    assert web.get(URL, headers={"X-Copy-Key": KEY}).status_code == 409


# -- what the server's app shows (D-D6) -------------------------------------------------------

NOW = datetime(2026, 1, 10, tzinfo=UTC)


def test_the_other_computer_reports_a_saved_copy(web):
    assert backup.status()["other_computer"] == {"last_saved_at": None, "stale": False}
    r = web.post("/api/backup/copied", json={"name": NEW}, headers={"X-Copy-Key": KEY})
    assert r.status_code == 200
    assert backup.status()["other_computer"]["last_saved_at"] is not None


def test_reporting_needs_the_key_and_a_backup_name(web):
    assert web.post("/api/backup/copied", json={"name": NEW}).status_code == 404
    r = web.post("/api/backup/copied", json={"name": "../x"}, headers={"X-Copy-Key": KEY})
    assert r.status_code == 422 and copy_share.status(NEW, NOW)["last_saved_at"] is None


def test_status_is_absent_when_copies_are_off(web, monkeypatch):
    monkeypatch.setattr(settings, "copy_share_key", "")
    assert backup.status()["other_computer"] is None


def test_hourly_checks_do_not_move_the_saved_time(web):
    copy_share.record(NEW, NOW)
    copy_share.record(NEW, NOW + timedelta(hours=1))
    assert copy_share.status(NEW, NOW)["last_saved_at"] == NOW.isoformat()


def test_stale_after_two_days_only_when_a_newer_backup_waits(web):
    copy_share.record(OLD, NOW)
    later = NOW + timedelta(days=2, minutes=1)
    assert copy_share.status(NEW, later)["stale"] is True
    assert copy_share.status(OLD, later)["stale"] is False
    assert copy_share.status(NEW, NOW + timedelta(days=1))["stale"] is False


def test_a_restore_keeps_this_servers_copy_status():
    assert set(copy_share.SETTING_KEYS) <= set(restore.MACHINE_SETTING_KEYS)
