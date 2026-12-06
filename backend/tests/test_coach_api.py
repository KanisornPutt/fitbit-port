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


def test_get_returns_try_fields(tmp_db):
    save_coach_note("obs")
    save_coach_note("try it", kind="try")
    notes = TestClient(app).get("/api/coach/notes").json()["notes"]
    assert [(n["kind"], n["status"], n["expired"]) for n in notes] == [("try", "open", False), ("note", None, False)]


def test_patch_status_and_undo(tmp_db):
    t = save_coach_note("try it", kind="try")
    client = TestClient(app)
    url = f"/api/coach/notes/{t['id']}"
    body = client.patch(url, json={"status": "done"}).json()
    assert body["status"] == "done" and body["status_at"]
    assert client.patch(url, json={"status": "skipped"}).json()["status"] == "skipped"
    undone = client.patch(url, json={"status": "open"}).json()
    assert undone["status"] == "open" and undone["status_at"] is None


def test_patch_errors(tmp_db):
    t = save_coach_note("try it", kind="try")
    obs = save_coach_note("obs")
    client = TestClient(app)
    assert client.patch("/api/coach/notes/999", json={"status": "done"}).status_code == 404
    assert client.patch(f"/api/coach/notes/{t['id']}", json={"status": "late"}).status_code == 422
    assert client.patch(f"/api/coach/notes/{t['id']}", json={}).status_code == 422
    assert client.patch(f"/api/coach/notes/{obs['id']}", json={"status": "done"}).status_code == 422
