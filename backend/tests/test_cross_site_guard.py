"""The API refuses data-changing requests from other web origins (CSRF guard)."""

from fastapi.testclient import TestClient

from app.main import app


def test_cross_origin_write_is_refused(tmp_db):
    client = TestClient(app)
    res = client.post("/api/takeout/import", json={"path": "/tmp/x"}, headers={"Origin": "https://evil.example"})
    assert res.status_code == 403


def test_cross_site_fetch_metadata_is_refused(tmp_db):
    client = TestClient(app)
    res = client.post("/api/takeout/import", json={"path": "/tmp/x"}, headers={"Sec-Fetch-Site": "cross-site"})
    assert res.status_code == 403


def test_same_app_origin_and_no_origin_are_allowed(tmp_db):
    client = TestClient(app)
    for headers in ({"Origin": "http://localhost:5173"}, {}):
        res = client.post("/api/takeout/import", json={"path": "relative/path"}, headers=headers)
        assert res.status_code != 403


def test_reads_are_not_affected(tmp_db):
    client = TestClient(app)
    assert client.get("/api/takeout/import", headers={"Origin": "https://evil.example"}).status_code != 403
