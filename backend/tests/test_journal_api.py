from fastapi.testclient import TestClient

from app.main import app

VALID_ENTRY = {
    "date": "2026-11-20",
    "caffeine": True,
    "alcohol": False,
    "late_meal": True,
    "stress": False,
    "gym": True,
    "note": "felt good",
    "felt_rating": 4,
}


def test_post_journal_requires_felt_rating(tmp_db):
    entry = dict(VALID_ENTRY)
    del entry["felt_rating"]

    response = TestClient(app).post("/api/journal", json=entry)

    assert response.status_code == 422


def test_post_journal_rejects_out_of_range_felt_rating(tmp_db):
    entry = dict(VALID_ENTRY, felt_rating=6)

    response = TestClient(app).post("/api/journal", json=entry)

    assert response.status_code == 422


def test_post_journal_then_get_returns_the_entry(tmp_db):
    response = TestClient(app).post("/api/journal", json=VALID_ENTRY)
    assert response.status_code == 200

    response = TestClient(app).get("/api/journal")
    assert response.status_code == 200
    entries = response.json()["entries"]
    assert len(entries) == 1
    assert entries[0]["felt_rating"] == 4
    assert entries[0]["note"] == "felt good"


def test_resubmitting_same_date_updates_instead_of_duplicating(tmp_db):
    TestClient(app).post("/api/journal", json=VALID_ENTRY)
    TestClient(app).post("/api/journal", json=dict(VALID_ENTRY, felt_rating=2, note="rough day"))

    response = TestClient(app).get("/api/journal")
    entries = response.json()["entries"]

    assert len(entries) == 1
    assert entries[0]["felt_rating"] == 2
    assert entries[0]["note"] == "rough day"
