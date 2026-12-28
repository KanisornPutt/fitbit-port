"""`GET /api/backup/latest` (R14-D01): off without a key, refuses a wrong one, sends the newest
regular backup. Invented file contents only."""

import hashlib
import logging

import pytest
from fastapi.testclient import TestClient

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
