from fastapi.testclient import TestClient

from app.coach_tools import save_coach_note
from app.main import app


def test_list_empty(tmp_db):
    assert TestClient(app).get("/api/coach/notes").json() == {"notes": []}


def test_list_newest_first_with_limit(tmp_db):
    for i in range(4):
        save_coach_note(f"n{i}", "2026-12-01")
    body = TestClient(app).get("/api/coach/notes", params={"limit": 2}).json()
    assert [n["note"] for n in body["notes"]] == ["n3", "n2"]
    assert body["notes"][0]["for_date"] == "2026-12-01" and body["notes"][0]["source"] == "desktop"


def test_limit_validation(tmp_db):
    client = TestClient(app)
    assert client.get("/api/coach/notes", params={"limit": 0}).status_code == 422
    assert client.get("/api/coach/notes", params={"limit": 101}).status_code == 422


def test_delete(tmp_db):
    note = save_coach_note("gone")
    client = TestClient(app)
    assert client.delete(f"/api/coach/notes/{note['id']}").status_code == 204
    assert client.get("/api/coach/notes").json() == {"notes": []}
    assert client.delete(f"/api/coach/notes/{note['id']}").status_code == 404
