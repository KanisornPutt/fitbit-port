from datetime import datetime, timedelta

from fastapi.testclient import TestClient

from app.api._queries import TZ
from app.main import app

# Recent, so the default 30-day journal listing always includes it.
RECENT = (datetime.now(TZ).date() - timedelta(days=2)).isoformat()

VALID_ENTRY = {
    "date": RECENT,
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


def test_post_still_replaces_the_full_form(tmp_db):
    """The dashboard sends the whole form: an unticked habit or emptied note is cleared,
    and a habit left out of the request is still a "no" (unlike the log_journal tool)."""
    client = TestClient(app)
    client.post("/api/journal", json=VALID_ENTRY)
    client.post("/api/journal", json={"date": RECENT, "felt_rating": 3, "gym": False, "note": ""})

    (entry,) = client.get("/api/journal").json()["entries"]
    assert not any(entry[h] for h in ("caffeine", "alcohol", "late_meal", "stress", "gym"))
    assert entry["note"] == ""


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


# ---- Release 0.2: options, 24 tags, factors ----

PLEASANT = ["content", "calm", "grateful", "energized", "happy", "relaxed",
            "hopeful", "proud", "confident", "focused", "motivated", "peaceful"]
UNPLEASANT = ["anxious", "stressed", "tired", "irritable", "overwhelmed", "sad",
              "lonely", "frustrated", "worried", "restless", "bored", "drained"]
FACTOR_IDS = ["health", "sleep", "fitness", "food_drink", "work", "money", "partner",
              "family", "friends", "social_life", "self_care", "hobbies", "weather", "travel"]


def test_options_shape_and_order(tmp_db):
    response = TestClient(app).get("/api/journal/options")
    assert response.status_code == 200
    body = response.json()
    assert list(body) == ["moods", "mood_tags", "factors", "habits"]
    assert body["moods"] == [
        {"value": 1, "label": "Unpleasant"},
        {"value": 2, "label": "Mildly unpleasant"},
        {"value": 3, "label": "Neutral"},
        {"value": 4, "label": "Mildly pleasant"},
        {"value": 5, "label": "Pleasant"},
    ]
    assert body["mood_tags"] == {"pleasant": PLEASANT, "unpleasant": UNPLEASANT}
    assert [f["id"] for f in body["factors"]] == FACTOR_IDS
    assert body["factors"][3] == {"id": "food_drink", "label": "Food & drink"}
    assert body["factors"][9]["label"] == "Social life"
    assert body["factors"][10]["label"] == "Self-care"
    assert body["habits"] == [
        {"id": "caffeine", "label": "Caffeine"},
        {"id": "alcohol", "label": "Alcohol"},
        {"id": "late_meal", "label": "Late meal"},
        {"id": "stress", "label": "Stress"},
        {"id": "gym", "label": "Gym"},
    ]


def test_all_24_tags_and_14_factors_accepted(tmp_db):
    payload = dict(VALID_ENTRY, mood_tags=PLEASANT + UNPLEASANT, factors=FACTOR_IDS)
    response = TestClient(app).post("/api/journal", json=payload)
    assert response.status_code == 200
    saved = response.json()
    assert sorted(saved["mood_tags"]) == sorted(PLEASANT + UNPLEASANT)
    assert sorted(saved["factors"]) == sorted(FACTOR_IDS)
    entry = TestClient(app).get("/api/journal").json()["entries"][0]
    assert len(entry["mood_tags"]) == 24
    assert len(entry["factors"]) == 14


def test_unknown_tag_and_factor_give_400_naming_the_value(tmp_db):
    r = TestClient(app).post("/api/journal", json=dict(VALID_ENTRY, mood_tags=["euphoric"]))
    assert r.status_code == 400
    assert "euphoric" in r.json()["detail"]
    r = TestClient(app).post("/api/journal", json=dict(VALID_ENTRY, factors=["astrology"]))
    assert r.status_code == 400
    assert "astrology" in r.json()["detail"]
    assert TestClient(app).get("/api/journal").json()["entries"] == []


def test_get_returns_empty_arrays_and_field_order(tmp_db):
    TestClient(app).post("/api/journal", json=VALID_ENTRY)
    entry = TestClient(app).get("/api/journal").json()["entries"][0]
    assert entry["mood_tags"] == []
    assert entry["factors"] == []
    assert list(entry) == [
        "date", "caffeine", "alcohol", "late_meal", "stress", "gym", "note",
        "felt_rating", "logged_at", "updated_at", "mood_tags", "factors",
    ]


def test_upsert_replaces_factors_omitted_keeps_empty_clears(tmp_db):
    client = TestClient(app)
    client.post("/api/journal", json=dict(VALID_ENTRY, mood_tags=["calm"], factors=["work", "sleep"]))
    client.post("/api/journal", json=dict(VALID_ENTRY, mood_tags=["calm"], factors=["travel"]))
    entry = client.get("/api/journal").json()["entries"][0]
    assert entry["factors"] == ["travel"]
    # Omitted arrays keep the stored sets (R3-06).
    client.post("/api/journal", json=VALID_ENTRY)
    entry = client.get("/api/journal").json()["entries"][0]
    assert entry["factors"] == ["travel"]
    assert entry["mood_tags"] == ["calm"]
    # One array omitted, the other explicitly empty: only the empty one clears.
    client.post("/api/journal", json=dict(VALID_ENTRY, factors=[]))
    entry = client.get("/api/journal").json()["entries"][0]
    assert entry["factors"] == []
    assert entry["mood_tags"] == ["calm"]
    client.post("/api/journal", json=dict(VALID_ENTRY, mood_tags=[], factors=[]))
    entry = client.get("/api/journal").json()["entries"][0]
    assert entry["mood_tags"] == []
