"""Release 0.14.0 Part A backend: .env.example, PUBLIC_URL, DEPLOY_MODE, localhost guard,
app-info, server-mode 404s and uploads."""

import re
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app import uploads
from app.config import BACKEND_DIR, Settings, settings
from app.main import app
from app.origins import parse_allowed_origins

REPO = BACKEND_DIR.parent
NOT_ON_SERVER = "Not available when running on a server."


@pytest.fixture(autouse=True)
def _clean_env(monkeypatch):
    for name in ("PUBLIC_URL", "DEPLOY_MODE", "TIMEZONE", "UPLOAD_MAX_MB", "FRONTEND_URL",
                 "GOOGLE_OAUTH_REDIRECT_URI"):
        monkeypatch.delenv(name, raising=False)


def make(**kw) -> Settings:
    return Settings(_env_file=None, **kw)


# --- .env.example (R14-A02) ---

def test_every_setting_is_in_env_example():
    text = (BACKEND_DIR / ".env.example").read_text()
    for name in Settings.model_fields:
        assert re.search(rf"^#?\s*{name.upper()}=", text, re.MULTILINE), name
    assert "CLAUDE_CODE_OAUTH_TOKEN" in text


# --- PUBLIC_URL (R14-A03) ---

def test_local_defaults_unchanged():
    s = make()
    assert s.google_oauth_redirect_uri == "http://localhost:8000/auth/callback"
    assert s.frontend_url == "http://localhost:5173"
    assert s.timezone == "Asia/Bangkok"
    assert s.deploy_mode == "local"
    assert s.upload_max_mb == 2048


def test_public_url_derives_urls():
    s = make(public_url="https://vm.tail.ts.net/")
    assert s.public_url == "https://vm.tail.ts.net"
    assert s.google_oauth_redirect_uri == "https://vm.tail.ts.net/auth/callback"
    assert s.frontend_url == "https://vm.tail.ts.net"


def test_explicit_values_win_over_public_url():
    s = make(public_url="https://vm.tail.ts.net", frontend_url="http://x:1",
             google_oauth_redirect_uri="http://x:2/cb")
    assert s.frontend_url == "http://x:1"
    assert s.google_oauth_redirect_uri == "http://x:2/cb"


def test_public_url_from_env(monkeypatch):
    monkeypatch.setenv("PUBLIC_URL", "https://vm.tail.ts.net")
    assert make().frontend_url == "https://vm.tail.ts.net"


def test_public_url_added_to_origins():
    allowed = parse_allowed_origins("", "http://localhost:5173", "https://vm.tail.ts.net/")
    assert "https://vm.tail.ts.net" in allowed
    assert "http://localhost:5174" in allowed


# --- DEPLOY_MODE (R14-A05) ---

def test_server_mode_needs_timezone():
    with pytest.raises(ValueError, match="TIMEZONE must be set when DEPLOY_MODE=server"):
        make(deploy_mode="server")


def test_server_mode_rejects_bad_timezone():
    with pytest.raises(ValueError, match="not a valid time zone"):
        make(deploy_mode="server", timezone="Mars/Olympus")


def test_server_mode_with_timezone_ok(monkeypatch):
    assert make(deploy_mode="server", timezone="Europe/London").deploy_mode == "server"
    monkeypatch.setenv("DEPLOY_MODE", "server")
    monkeypatch.setenv("TIMEZONE", "UTC")
    assert make().timezone == "UTC"


# --- localhost guard (R14-A04) ---

def test_no_hard_coded_localhost_outside_defaults():
    allowed = {BACKEND_DIR / "app" / "config.py", BACKEND_DIR / "app" / "origins.py"}
    files = list((BACKEND_DIR / "app").rglob("*.py"))
    for ext in ("ts", "tsx"):
        files += list((REPO / "frontend" / "src").rglob(f"*.{ext}"))
    offenders = []
    for f in files:
        if f in allowed or ".test." in f.name:
            continue
        text = f.read_text(errors="ignore")
        if "localhost" in text or "127.0.0.1" in text:
            offenders.append(str(f.relative_to(REPO)))
    assert not offenders, offenders


# --- app-info and server-mode 404s ---

@pytest.fixture
def client(tmp_db):
    return TestClient(app)


@pytest.fixture
def server(monkeypatch):
    monkeypatch.setattr(settings, "deploy_mode", "server")


SERVER_404 = [
    ("get", "/api/service", None),
    ("put", "/api/service", {"enabled": True}),
    ("post", "/api/backup/folder/pick", None),
    ("post", "/api/backup/folder/check", {"path": "/x"}),
    ("post", "/api/backup/folder/apply", {"path": "/x", "move": False}),
    ("post", "/api/backup/folder/reset", {"move": False}),
    ("post", "/api/backup/reveal", None),
    ("post", "/api/backup/minute-detail/pick-file", None),
    ("post", "/api/backup/restore/pick-file", None),
    ("post", "/api/takeout/pick", None),
    ("post", "/api/logs/reveal", None),
]


def test_app_info(client, server):
    body = client.get("/api/app-info").json()
    assert body["deploy_mode"] == "server"
    assert isinstance(body["version"], str) and body["version"]


def test_app_info_local(client):
    assert client.get("/api/app-info").json()["deploy_mode"] == "local"


@pytest.mark.parametrize("method,path,body", SERVER_404)
def test_server_mode_404(client, server, method, path, body):
    res = getattr(client, method)(path, **({"json": body} if body is not None else {}))
    assert res.status_code == 404
    assert res.json()["detail"] == NOT_ON_SERVER


@pytest.fixture
def no_desktop_side_effects(monkeypatch):
    """Local-mode calls must never open a real picker, file manager or system service."""
    from app import backup_folder, service_control

    def unavailable(*a, **k):
        raise backup_folder.PickerUnavailable("no picker in tests")

    monkeypatch.setattr(backup_folder, "pick_path", unavailable)
    monkeypatch.setattr(backup_folder, "pick_paths", unavailable)
    monkeypatch.setattr(backup_folder, "apply_folder", lambda path, move: {"applied": True})
    monkeypatch.setattr(backup_folder, "check_folder", lambda path: {"ok": True})
    monkeypatch.setattr("app.api.backup._opener", lambda: None)
    monkeypatch.setattr("app.api.logs._opener", lambda: None)
    monkeypatch.setattr(service_control, "status", lambda: {"enabled": False})
    monkeypatch.setattr(service_control, "enable", lambda: {"enabled": True})
    monkeypatch.setattr(service_control, "disable", lambda: {"enabled": False})


@pytest.mark.parametrize("method,path,body", SERVER_404)
def test_local_mode_still_answers(client, no_desktop_side_effects, method, path, body):
    res = getattr(client, method)(path, **({"json": body} if body is not None else {}))
    assert res.status_code != 404 or res.json().get("detail") != NOT_ON_SERVER


def test_backup_folder_info_still_answers_on_server(client, server):
    assert client.get("/api/backup/folder").status_code == 200


def test_logs_report_on_server(client, server):
    body = client.get("/api/logs").json()
    assert body["can_reveal"] is False
    assert body["reveal_unavailable_reason"] == NOT_ON_SERVER


# --- uploads (R14-A06) ---

@pytest.fixture
def data_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "database_url", f"sqlite:///{tmp_path / 'data' / 'fitbit.db'}")
    return tmp_path / "data"


def test_restore_upload_saves_and_replaces(client, data_dir):
    res = client.post("/api/backup/restore/upload?name=my.db.gz", content=b"abc")
    assert res.status_code == 200
    path = Path(res.json()["path"])
    assert path == data_dir / "uploads" / "restore.db.gz"
    assert path.read_bytes() == b"abc"
    res = client.post("/api/backup/restore/upload?name=x.db", content=b"new")
    assert Path(res.json()["path"]) == data_dir / "uploads" / "restore.db"
    assert not path.exists()
    assert not list((data_dir / "uploads").glob("*.part"))


def test_takeout_upload(client, data_dir):
    res = client.post("/api/takeout/upload?name=takeout-1.zip", content=b"PK")
    assert res.status_code == 200
    assert res.json() == {"paths": [str(data_dir / "uploads" / "takeout.zip")]}


@pytest.mark.parametrize("url", [
    "/api/backup/restore/upload?name=evil.zip",
    "/api/backup/restore/upload?name=../../x.txt",
    "/api/takeout/upload?name=a.db",
])
def test_upload_bad_name(client, data_dir, url):
    assert client.post(url, content=b"abc").status_code == 422
    assert not list((data_dir / "uploads").glob("*")) if (data_dir / "uploads").exists() else True


def test_upload_too_big(client, data_dir, monkeypatch):
    monkeypatch.setattr(settings, "upload_max_mb", 1)
    ok = client.post("/api/takeout/upload?name=a.zip", content=b"x" * 100)
    assert ok.status_code == 200
    res = client.post("/api/takeout/upload?name=b.zip", content=b"x" * (1024 * 1024 + 1))
    assert res.status_code == 413
    assert list((data_dir / "uploads").glob("*.part")) == []
    assert (data_dir / "uploads" / "takeout.zip").read_bytes() == b"x" * 100  # old one kept


def test_upload_refused_in_demo(client, data_dir, monkeypatch):
    monkeypatch.setattr(settings, "sync_enabled", False)
    assert client.post("/api/backup/restore/upload?name=a.db", content=b"x").status_code == 409
    assert client.post("/api/takeout/upload?name=a.zip", content=b"x").status_code == 409


def test_upload_works_in_server_mode(client, data_dir, server):
    assert client.post("/api/takeout/upload?name=a.zip", content=b"x").status_code == 200


def test_uploaded_restore_file_is_accepted_by_check(client, data_dir):
    path = client.post("/api/backup/restore/upload?name=junk.db", content=b"not a db").json()["path"]
    res = client.post("/api/backup/restore/check", json={"path": path})
    assert res.status_code == 200  # reached the real check (it refuses the content, not the path)
    assert uploads.uploads_dir() == data_dir / "uploads"
