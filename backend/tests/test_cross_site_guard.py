"""The API refuses data-changing requests from other web origins (CSRF guard)."""

import logging

import pytest
from fastapi.testclient import TestClient

import app.main as main_module
from app.main import app
from app.origins import DEFAULT_ALLOWED_ORIGINS, parse_allowed_origins


def test_cross_origin_write_is_refused(tmp_db):
    client = TestClient(app)
    res = client.post("/sync/history/stop", headers={"Origin": "https://evil.example"})
    assert res.status_code == 403


def test_cross_site_fetch_metadata_is_refused(tmp_db):
    client = TestClient(app)
    res = client.post("/sync/history/stop", headers={"Sec-Fetch-Site": "cross-site"})
    assert res.status_code == 403


def test_same_app_origin_and_no_origin_are_allowed(tmp_db):
    client = TestClient(app)
    for headers in ({"Origin": "http://localhost:5173"}, {}):
        res = client.post("/sync/history/stop", headers=headers)
        assert res.status_code != 403


def test_reads_are_not_affected(tmp_db):
    client = TestClient(app)
    assert client.get("/sync/history", headers={"Origin": "https://evil.example"}).status_code != 403


def test_takeout_writes_are_under_the_guard(tmp_db):
    client = TestClient(app)
    for path in ("pick", "check", "import", "stop"):
        res = client.post(f"/api/takeout/{path}", headers={"Origin": "https://evil.example"}, json={"paths": []})
        assert res.status_code == 403, path


# --- ALLOWED_ORIGINS (release 0.12.1, RA-01/RA-02/RA-04) ---

FRONTEND = "http://localhost:5173"


@pytest.mark.parametrize("raw", ["", "   ", " , ,"])
def test_blank_means_the_default_list(raw):
    assert parse_allowed_origins(raw, FRONTEND) == frozenset(DEFAULT_ALLOWED_ORIGINS)


def test_default_list_covers_dev_demo_demo_check_and_backend():
    for port in (5173, 5174, 5175, 8000):
        for host in ("localhost", "127.0.0.1"):
            assert f"http://{host}:{port}" in DEFAULT_ALLOWED_ORIGINS


def test_custom_list_replaces_the_default_and_keeps_frontend_url():
    allowed = parse_allowed_origins(" https://box.tail1234.ts.net/ , http://localhost:8080", "http://localhost:9999")
    assert allowed == {"https://box.tail1234.ts.net", "http://localhost:8080", "http://localhost:9999"}
    assert "http://localhost:5174" not in allowed


def test_malformed_items_are_skipped_with_a_warning(caplog):
    with caplog.at_level(logging.WARNING, logger="app.origins"):
        allowed = parse_allowed_origins("localhost:5173,ftp://x,http://ok:1,http://bad/path,http://[::1]:8000", FRONTEND)
    assert allowed == {"http://ok:1", "http://[::1]:8000", FRONTEND}
    assert caplog.text.count("skipped") == 3


def test_guard_uses_the_configured_list(tmp_db, monkeypatch):
    monkeypatch.setattr(main_module, "_LOCAL_ORIGINS", parse_allowed_origins("http://localhost:5173", FRONTEND))
    client = TestClient(app)
    assert client.post("/sync/history/stop", headers={"Origin": "http://localhost:5174"}).status_code == 403
    assert client.post("/sync/history/stop", headers={"Origin": "http://localhost:5173"}).status_code != 403
    assert client.post("/sync/history/stop").status_code != 403


def test_demo_check_port_is_allowed_by_default(tmp_db):
    client = TestClient(app)
    assert client.post("/sync/history/stop", headers={"Origin": "http://localhost:5175"}).status_code != 403
