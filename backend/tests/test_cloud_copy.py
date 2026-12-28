"""The copy on this computer (R14-D02, R14-D05): a small fake server on 127.0.0.1, temp folders
and invented data only."""

import gzip
import hashlib
import json
import sqlite3
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

from app import cloud_copy, dev_copy
from app.config import Settings, settings

KEY = "k" * 40


def name(day: int, month: int = 1) -> str:
    return f"fitbit-2026{month:02d}{day:02d}-000000.db.gz"


def backup_bytes(tmp_path, rows: int = 3) -> bytes:
    db = tmp_path / "make.db"
    db.unlink(missing_ok=True)
    conn = sqlite3.connect(db)
    conn.execute("PRAGMA journal_mode = WAL")  # like the real database
    conn.execute("CREATE TABLE daily_summary (date TEXT)")
    conn.execute("CREATE TABLE tokens (id INTEGER, encrypted_payload BLOB)")
    conn.execute("INSERT INTO tokens VALUES (1, CAST('SECRET-SIGN-IN' AS BLOB))")
    conn.executemany("INSERT INTO daily_summary VALUES (?)", [(str(i),) for i in range(rows)])
    conn.commit()
    conn.close()
    return gzip.compress(db.read_bytes())


class Server:
    """Answers like the real endpoint; `change` can break the next answers."""

    def __init__(self):
        self.name, self.data = name(1), b""
        self.sha = None
        self.cut = 0
        self.redirect = None
        self.gets, self.reported = [], []
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                outer.gets.append(self.headers.get("If-None-Match"))
                if outer.redirect:
                    self.send_response(302)
                    self.send_header("Location", outer.redirect)
                    self.end_headers()
                    return
                if self.headers.get("X-Copy-Key") != KEY:
                    self.send_error(404)
                    return
                etag = f'"{outer.name}"'
                if self.headers.get("If-None-Match") == etag:
                    self.send_response(304)
                    self.end_headers()
                    return
                self.send_response(200)
                self.send_header("ETag", etag)
                self.send_header("X-Backup-SHA256", outer.sha or hashlib.sha256(outer.data).hexdigest())
                self.send_header("Content-Length", str(len(outer.data)))
                self.end_headers()
                self.wfile.write(outer.data[: len(outer.data) - outer.cut])

            def do_POST(self):
                body = self.rfile.read(int(self.headers["Content-Length"]))
                outer.reported.append(json.loads(body)["name"])
                self.send_response(200)
                self.end_headers()

        self.http = HTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.http.serve_forever, daemon=True).start()
        self.url = f"http://127.0.0.1:{self.http.server_port}"


@pytest.fixture
def server(tmp_path, monkeypatch):
    s = Server()
    s.data = backup_bytes(tmp_path)
    monkeypatch.setattr(settings, "cloud_copy_url", s.url)
    monkeypatch.setattr(settings, "cloud_copy_key", KEY)
    monkeypatch.setattr(settings, "cloud_copy_dir", tmp_path / "copies")
    monkeypatch.setattr(cloud_copy, "RETRY_WAITS_S", ())
    yield s
    s.http.shutdown()
    s.http.server_close()


def saved(folder=None) -> list[str]:
    folder = folder or settings.cloud_copy_dir
    return sorted(p.name for p in folder.iterdir() if p.name != ".lock")


def test_off_by_default(monkeypatch, capsys, tmp_path):
    assert Settings.model_fields["cloud_copy_url"].default == ""
    monkeypatch.setattr(settings, "cloud_copy_url", "")
    monkeypatch.setattr(settings, "cloud_copy_dir", tmp_path / "copies")
    assert cloud_copy.main() == 0 and "off" in capsys.readouterr().out
    assert not (tmp_path / "copies").exists()


def test_saves_a_new_backup_once(server):
    new = cloud_copy.pull()
    assert new.read_bytes() == server.data and saved() == [name(1)]
    assert new.stat().st_mode & 0o777 == 0o600
    assert new.parent.stat().st_mode & 0o777 == 0o700
    assert cloud_copy.pull() is None  # the next hourly check downloads nothing
    assert server.gets == [None, f'"{name(1)}"'] and server.reported == [name(1)] * 2


@pytest.mark.parametrize("change", [
    {"cut": 20},
    {"sha": "0" * 64},
    {"data": b"not a gzip file"},
    {"data": gzip.compress(b"not a database")},
    {"name": "../../evil.db.gz"},
    {"name": "fitbit-20260102-000000.db"},
])
def test_a_bad_download_never_replaces_a_good_copy(server, change):
    good = cloud_copy.pull().read_bytes()
    server.name = name(2)
    for field, value in change.items():
        setattr(server, field, value)
    with pytest.raises(cloud_copy.CopyError):
        cloud_copy.pull()
    assert saved() == [name(1)]
    assert (settings.cloud_copy_dir / name(1)).read_bytes() == good
    assert server.reported == [name(1)]


def test_wrong_key(server, monkeypatch, capsys):
    monkeypatch.setattr(settings, "cloud_copy_key", "x" * 40)
    assert cloud_copy.main() == 1
    err = capsys.readouterr().err
    assert "key is wrong" in err and "x" * 40 not in err and saved() == []


def test_the_key_is_not_sent_after_a_redirect(server):
    other = Server()
    server.redirect = other.url + "/api/backup/latest"
    with pytest.raises(cloud_copy.CopyError):
        cloud_copy.pull()
    assert other.gets == []
    other.http.shutdown()
    other.http.server_close()


def test_only_https_outside_this_computer(server, monkeypatch):
    monkeypatch.setattr(settings, "cloud_copy_url", "http://vm.example.ts.net")
    with pytest.raises(cloud_copy.CopyError, match="https"):
        cloud_copy.pull()


def test_an_unreachable_server_is_tried_again(server, monkeypatch):
    waits = []
    monkeypatch.setattr(cloud_copy, "RETRY_WAITS_S", (20, 60))
    monkeypatch.setattr(cloud_copy.time, "sleep", waits.append)
    monkeypatch.setattr(settings, "cloud_copy_url", "http://127.0.0.1:1")
    assert cloud_copy.main() == 1 and waits == [20, 60]


def test_keeps_14_daily_and_6_monthly(server):
    folder = settings.cloud_copy_dir
    folder.mkdir()
    for day in range(1, 21):
        (folder / name(day, month=9)).write_bytes(b"x")
    for month in range(1, 9):
        (folder / name(15, month=month)).write_bytes(b"x")
    server.name = name(21, month=9)
    cloud_copy.pull()
    kept = saved()
    assert [n for n in kept if n.startswith("fitbit-202609")] == [name(d, 9) for d in range(8, 22)]
    assert [n for n in kept if not n.startswith("fitbit-202609")] == [name(15, m) for m in range(4, 9)]


# -- make dev-copy ----------------------------------------------------------------------------


@pytest.fixture
def scratch(tmp_path, monkeypatch):
    db = tmp_path / "dev-copy.db"
    monkeypatch.setattr(dev_copy, "DEV_COPY_DB", db)
    monkeypatch.setattr(settings, "database_url", f"sqlite:///{db}")
    monkeypatch.setattr(settings, "sync_enabled", False)
    copies = tmp_path / "copies"
    copies.mkdir()
    (copies / name(1)).write_bytes(backup_bytes(tmp_path, rows=1))
    (copies / name(2)).write_bytes(backup_bytes(tmp_path, rows=2))
    return db, copies


def test_dev_copy_unpacks_the_newest_without_the_sign_in(scratch):
    db, copies = scratch
    before = (copies / name(2)).read_bytes()
    db.write_bytes(b"last time's scratch data")
    assert dev_copy.prepare(copies).name == name(2)
    conn = sqlite3.connect(db)
    assert conn.execute("SELECT COUNT(*) FROM daily_summary").fetchone()[0] == 2
    assert conn.execute("SELECT COUNT(*) FROM tokens").fetchone()[0] == 0
    conn.close()
    assert (copies / name(2)).read_bytes() == before
    assert b"SECRET-SIGN-IN" in gzip.decompress(before)
    assert b"SECRET-SIGN-IN" not in db.read_bytes()
    assert db.stat().st_mode & 0o777 == 0o600


def test_dev_copy_refuses_the_real_database(scratch, monkeypatch, tmp_path):
    real = tmp_path / "fitbit.db"
    real.write_bytes(b"real")
    monkeypatch.setattr(settings, "database_url", f"sqlite:///{real}")
    with pytest.raises(SystemExit, match="Refused"):
        dev_copy.prepare(scratch[1])
    assert real.read_bytes() == b"real" and not scratch[0].exists()


def test_dev_copy_refuses_with_sync_on(scratch, monkeypatch):
    monkeypatch.setattr(settings, "sync_enabled", True)
    with pytest.raises(SystemExit, match="Refused"):
        dev_copy.prepare(scratch[1])
    assert not scratch[0].exists()


def test_dev_copy_without_any_copy(scratch, tmp_path):
    with pytest.raises(SystemExit, match="copy-now"):
        dev_copy.prepare(tmp_path / "none")
