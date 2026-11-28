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


def test_range_query_returns_only_entries_within_inclusive_bounds(tmp_db):
    client = TestClient(app)
    client.post("/api/journal", json=dict(VALID_ENTRY, date="2026-10-31"))
    client.post("/api/journal", json=dict(VALID_ENTRY, date="2026-11-01"))
    client.post("/api/journal", json=dict(VALID_ENTRY, date="2026-11-30"))
    client.post("/api/journal", json=dict(VALID_ENTRY, date="2026-12-01"))

    response = client.get("/api/journal", params={"start": "2026-11-01", "end": "2026-11-30"})

    assert response.status_code == 200
    dates = [e["date"] for e in response.json()["entries"]]
    assert dates == ["2026-11-01", "2026-11-30"]


def test_range_query_requires_both_start_and_end(tmp_db):
    response = TestClient(app).get("/api/journal", params={"start": "2026-11-01"})

    assert response.status_code == 400


def test_post_journal_with_mood_tags_then_get_returns_them(tmp_db):
    entry = dict(VALID_ENTRY, mood_tags=["calm", "grateful"])

    response = TestClient(app).post("/api/journal", json=entry)
    assert response.status_code == 200
    assert sorted(response.json()["mood_tags"]) == ["calm", "grateful"]

    response = TestClient(app).get("/api/journal")
    entries = response.json()["entries"]
    assert sorted(entries[0]["mood_tags"]) == ["calm", "grateful"]


def test_post_journal_rejects_unknown_mood_tag(tmp_db):
    entry = dict(VALID_ENTRY, mood_tags=["euphoric"])

    response = TestClient(app).post("/api/journal", json=entry)

    assert response.status_code == 400


def test_post_journal_without_mood_tags_returns_empty_list(tmp_db):
    response = TestClient(app).post("/api/journal", json=VALID_ENTRY)

    assert response.json()["mood_tags"] == []

    response = TestClient(app).get("/api/journal")
    entries = response.json()["entries"]
    assert entries[0]["mood_tags"] == []


def test_resubmitting_date_replaces_full_mood_tag_set(tmp_db):
    client = TestClient(app)
    client.post("/api/journal", json=dict(VALID_ENTRY, mood_tags=["calm", "grateful"]))
    client.post("/api/journal", json=dict(VALID_ENTRY, mood_tags=["anxious"]))

    response = client.get("/api/journal")
    entries = response.json()["entries"]

    assert len(entries) == 1
    assert entries[0]["mood_tags"] == ["anxious"]
