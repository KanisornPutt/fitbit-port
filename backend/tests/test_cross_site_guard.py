"""The API refuses data-changing requests from other web origins (CSRF guard)."""

from fastapi.testclient import TestClient

from app.main import app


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
