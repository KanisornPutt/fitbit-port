"""R8-08: choosing the backup folder. Synthetic data, throwaway database, tmp dirs only."""

import subprocess
from datetime import datetime

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app import app_settings, backup, backup_folder
from app.api import backup as backup_api
from app.config import settings
from app.db import session as db_session


@pytest.fixture
def env(tmp_path, monkeypatch):
    """Live DB in tmp/db, default backup folder tmp/default, chosen folders elsewhere in tmp."""
    (tmp_path / "db").mkdir()
    monkeypatch.setattr(db_session, "DB_PATH", tmp_path / "db" / "live.db")
    db_session.init_db()
    monkeypatch.setattr(settings, "backup_dir", tmp_path / "default")
    monkeypatch.setattr(settings, "sync_enabled", True)
    return tmp_path


@pytest.fixture
def api(env):
    app = FastAPI()
    app.include_router(backup_api.router)
    return TestClient(app)


def _touch(folder, name, data=b"x" * 10):
    folder.mkdir(parents=True, exist_ok=True)
    (folder / name).write_bytes(data)


NIGHTLY = backup.backup_filename(datetime(2026, 1, 2, 3))
KEPT = backup.backup_filename(datetime(2026, 1, 3, 3), backup.BEFORE_FREEING_PREFIX)


def test_precedence_and_missing_fallback(env):
    assert backup.effective_backup_dir() == (env / "default", "default")
    (env / "usb").mkdir()
    app_settings.set_settings({"backup_dir": str(env / "usb")})
    assert backup.effective_backup_dir() == (env / "usb", "chosen")
    (env / "usb").rmdir()
    assert backup.effective_backup_dir() == (env / "default", "chosen_missing")
    s = backup.status()
    assert s["folder_status"] == "chosen_missing" and s["chosen_path"] == str(env / "usb") and s["dir"] == str(env / "default")


def test_nightly_goes_to_default_when_chosen_missing_and_free_refuses(env):
    from app import retention

    app_settings.set_settings({"backup_dir": str(env / "gone")})
    path = backup.run_backup()
    assert path.parent == env / "default" and path.exists()
    with pytest.raises(RuntimeError, match="isn't available"):
        retention.free(1)
    assert [p.name for p in (env / "default").iterdir()] == [path.name]  # no extra backup


def test_validation(env, monkeypatch):
    ok = backup_folder.validate_folder(str(env / "a" / "b"))
    assert ok["ok"] and (env / "a" / "b").is_dir() and not list((env / "a" / "b").iterdir())
    assert not backup_folder.validate_folder("relative/dir")["ok"]
    assert not backup_folder.validate_folder("")["ok"]
    (env / "f.txt").write_text("x")
    assert "file" in backup_folder.validate_folder(str(env / "f.txt"))["error"]
    assert not backup_folder.validate_folder(str(env / "db"))["ok"]
    assert not backup_folder.validate_folder(str(env / "db" / "sub"))["ok"]
    assert not backup_folder.validate_folder(str(backup_folder.REPO_ROOT / "x"))["ok"]
    cloud = backup_folder.validate_folder(str(env / "Dropbox" / "bk"))
    assert cloud["ok"] and "cloud" in cloud["warning"]
    assert "warning" not in ok
    for part in ("Google Drive", "OneDrive", "iCloud", "Mobile Documents", "Nextcloud", "pCloud", "MEGA"):
        assert "warning" in backup_folder.validate_folder(str(env / part.lower() / "x"))


def test_unwritable_rejected(env, monkeypatch):
    from pathlib import Path

    real = Path.write_bytes

    def boom(self, data):
        if self.name.startswith(".fitbit-port-write-test"):
            raise PermissionError(13, "Permission denied")
        return real(self, data)

    monkeypatch.setattr(Path, "write_bytes", boom)
    r = backup_folder.validate_folder(str(env / "ro"))
    assert not r["ok"] and "write" in r["error"]


def test_check_counts_existing_in_current_folder(api, env):
    _touch(env / "default", NIGHTLY)
    _touch(env / "default", KEPT, b"y" * 20)
    r = api.post("/api/backup/folder/check", json={"path": str(env / "new")}).json()
    assert r["ok"] and r["existing_backups"] == {"count": 2, "bytes": 30}
    assert app_settings.get_setting("backup_dir") is None  # nothing changed


def test_apply_move_true_copies_and_deletes(api, env):
    _touch(env / "default", NIGHTLY)
    _touch(env / "default", KEPT, b"y" * 20)
    r = api.post("/api/backup/folder/apply", json={"path": str(env / "new"), "move": True})
    assert r.status_code == 200 and r.json()["moved"] == 2
    assert sorted(p.name for p in (env / "new").iterdir()) == sorted([NIGHTLY, KEPT])
    assert (env / "new" / KEPT).stat().st_size == 20
    assert not list((env / "default").iterdir())
    assert backup.effective_backup_dir() == (env / "new", "chosen")
    assert app_settings.get_setting("backup_dir_previous") is None
    assert api.get("/api/backup/folder").json()["older_backups"] is None


def test_apply_move_false_keeps_and_records_previous(api, env):
    _touch(env / "default", NIGHTLY)
    r = api.post("/api/backup/folder/apply", json={"path": str(env / "new"), "move": False})
    assert r.status_code == 200
    assert (env / "default" / NIGHTLY).exists() and not list((env / "new").iterdir())
    info = api.get("/api/backup/folder").json()
    assert info["status"] == "chosen" and not info["is_default"] and info["default_path"] == str(env / "default")
    assert info["older_backups"] == {"dir": str(env / "default"), "count": 1, "bytes": 10}


def test_apply_requires_move_flag(api, env):
    assert api.post("/api/backup/folder/apply", json={"path": str(env / "new")}).status_code == 422
    assert api.post("/api/backup/folder/reset", json={}).status_code == 422


def test_copy_failure_changes_nothing(api, env, monkeypatch):
    _touch(env / "default", NIGHTLY)
    _touch(env / "default", KEPT)
    calls = {"n": 0}
    real = backup_folder.shutil.copyfile

    def flaky(src, dst):
        calls["n"] += 1
        if calls["n"] == 2:
            raise OSError("disk full")
        return real(src, dst)

    monkeypatch.setattr(backup_folder.shutil, "copyfile", flaky)
    r = api.post("/api/backup/folder/apply", json={"path": str(env / "new"), "move": True})
    assert r.status_code == 400 and "Nothing was moved" in r.json()["detail"]
    assert sorted(p.name for p in (env / "default").iterdir()) == sorted([NIGHTLY, KEPT])
    assert not list((env / "new").iterdir())
    assert app_settings.get_setting("backup_dir") is None


def test_apply_rejects_bad_folder(api, env):
    r = api.post("/api/backup/folder/apply", json={"path": str(env / "db"), "move": False})
    assert r.status_code == 400 and app_settings.get_setting("backup_dir") is None


def test_reset_to_default_with_move(api, env):
    app_settings.set_settings({"backup_dir": str(env / "usb")})
    _touch(env / "usb", NIGHTLY)
    r = api.post("/api/backup/folder/reset", json={"move": True})
    assert r.status_code == 200
    assert (env / "default" / NIGHTLY).exists() and not (env / "usb" / NIGHTLY).exists()
    assert app_settings.get_setting("backup_dir") is None
    assert api.get("/api/backup/folder").json()["is_default"] is True


def test_demo_mode_blocks_pick_apply_reset(api, env, monkeypatch):
    monkeypatch.setattr(settings, "sync_enabled", False)
    assert api.post("/api/backup/folder/pick").status_code == 501
    assert api.post("/api/backup/minute-detail/pick-file").status_code == 501
    assert api.post("/api/backup/folder/apply", json={"path": str(env / "n"), "move": False}).status_code == 501
    assert api.post("/api/backup/folder/reset", json={"move": False}).status_code == 501


def _fake_run(returncode=0, out="/picked/dir\n", seen=None):
    def run(argv, **kw):
        if seen is not None:
            seen.append(argv)
        return subprocess.CompletedProcess(argv, returncode, out, "")

    return run


def test_picker_zenity(api, monkeypatch):
    seen = []
    monkeypatch.setattr(backup_folder.sys, "platform", "linux")
    monkeypatch.setattr(backup_folder.shutil, "which", lambda n: "/usr/bin/zenity" if n == "zenity" else None)
    monkeypatch.setattr(backup_folder.subprocess, "run", _fake_run(seen=seen))
    assert api.post("/api/backup/folder/pick").json() == {"path": "/picked/dir"}
    assert seen[0][:2] == ["zenity", "--file-selection"] and "--directory" in seen[0]
    api.post("/api/backup/minute-detail/pick-file")
    assert any("--file-filter" in a for a in seen[1])


def test_picker_kdialog_cancel_and_none(api, monkeypatch):
    monkeypatch.setattr(backup_folder.sys, "platform", "linux")
    monkeypatch.setattr(backup_folder.shutil, "which", lambda n: "/usr/bin/kdialog" if n == "kdialog" else None)
    monkeypatch.setattr(backup_folder.subprocess, "run", _fake_run(returncode=1, out=""))
    assert api.post("/api/backup/folder/pick").json() == {"cancelled": True}
    monkeypatch.setattr(backup_folder.shutil, "which", lambda n: None)
    r = api.post("/api/backup/folder/pick")
    assert r.status_code == 501 and "path" in r.json()["detail"]


def test_reveal_uses_effective_folder(api, env, monkeypatch):
    app_settings.set_settings({"backup_dir": str(env / "usb")})
    (env / "usb").mkdir()
    seen = []
    monkeypatch.setattr(backup_api, "_opener", lambda: "/usr/bin/xdg-open")
    monkeypatch.setattr(backup_api.subprocess, "Popen", lambda argv, **k: seen.append(argv))
    assert api.post("/api/backup/reveal").json() == {"opened": str(env / "usb")}
    assert seen == [["/usr/bin/xdg-open", str(env / "usb")]]


def test_takeout_pickers(env, monkeypatch):
    from app.api import takeout as takeout_api

    app = FastAPI()
    app.include_router(takeout_api.router)
    api = TestClient(app)
    seen = []
    monkeypatch.setattr(backup_folder.sys, "platform", "linux")
    monkeypatch.setattr(backup_folder.shutil, "which", lambda n: "/usr/bin/zenity" if n == "zenity" else None)
    monkeypatch.setattr(backup_folder.subprocess, "run", _fake_run(out="/home/me/takeout.zip\n", seen=seen))
    assert api.post("/api/takeout/pick/zip").json() == {"path": "/home/me/takeout.zip"}
    assert any("*.zip" in a for a in seen[0])
    api.post("/api/takeout/pick/folder")
    assert "--directory" in seen[1]
    assert api.post("/api/takeout/pick/other").status_code == 404
    monkeypatch.setattr(backup_folder.shutil, "which", lambda n: None)
    assert api.post("/api/takeout/pick/zip").status_code == 501
    monkeypatch.setattr(settings, "sync_enabled", False)
    assert api.post("/api/takeout/pick/zip").status_code == 404
