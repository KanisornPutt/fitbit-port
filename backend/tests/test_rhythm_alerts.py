"""Irregular-rhythm (AFib) alerts: docs/requirements/requirements-rhythm-alerts.md."""

import asyncio
import json
from datetime import datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from app import rhythm, wipe
from app.api._queries import TZ
from app.chat import digest
from app.coach_tools.reads import get_day
from app.main import app
from app.sync import store
from app.sync.worker import JOBS

http = TestClient(app)


def _point(start="2026-12-02T19:10:00Z", end="2026-12-02T22:40:00Z") -> dict:
    """The shape in Google's public API description (made-up data)."""
    return {
        "dataSource": {"platform": "FITBIT"},
        "irregularRhythmNotification": {
            "interval": {"startTime": start, "startUtcOffset": "25200s", "endTime": end, "endUtcOffset": "25200s"},
            "alertWindows": [{"startTime": start, "endTime": end, "positive": True, "heartBeats": [{"beatsPerMinute": 90}]}],
        },
    }


def _fetch(client, monkeypatch, points: list[dict]) -> list[dict]:
    async def fake(data_type, filter_expr, **_):
        assert (data_type, filter_expr) == ("irregular-rhythm-notification", None)
        return points

    monkeypatch.setattr(client, "_list", fake)
    now = datetime.now(TZ)
    return asyncio.run(client.get_rhythm_alerts(now, now))


def _add(db, *starts: datetime) -> None:
    store.upsert_rhythm_alerts(db, [{"start": s, "end": s + timedelta(hours=3), "payload": {}} for s in starts])
    db.commit()


def _today_at(hour: int, days_ago: int = 0) -> datetime:
    return datetime.now(TZ).replace(hour=hour, minute=10, second=0, microsecond=0) - timedelta(days=days_ago)


def test_reads_googles_format_in_local_time(client, monkeypatch):
    [alert] = _fetch(client, monkeypatch, [_point()])
    assert alert["start"].astimezone(TZ).isoformat() == datetime.fromisoformat("2026-12-02T19:10:00+00:00").astimezone(TZ).isoformat()
    assert alert["end"] - alert["start"] == timedelta(hours=3, minutes=30)
    assert alert["payload"]["alertWindows"][0]["positive"] is True


def test_one_unreadable_alert_does_not_hide_the_others(client, monkeypatch, caplog):
    bad = {"irregularRhythmNotification": {"interval": {"startTime": "private-value"}}}
    found = _fetch(client, monkeypatch, [bad, {}, _point()])
    assert len(found) == 1
    assert caplog.text.count("couldn't be read") == 2 and "private-value" not in caplog.text


def test_the_sync_job_uses_them():
    [job] = [j for j in JOBS if j.data_type == "irregular-rhythm-notification"]
    assert job.fetch_method == "get_rhythm_alerts" and job.store is store.upsert_rhythm_alerts


def test_syncing_again_keeps_one_row_its_day_and_got_it(tmp_db):
    when = _today_at(2, days_ago=9)
    _add(tmp_db, when)
    [alert] = rhythm.alerts(tmp_db)
    assert alert["start"][:10] == when.date().isoformat(), "filed under the day it happened, not the day it was fetched"
    rhythm.mark_seen(tmp_db, [alert["id"]])
    _add(tmp_db, when)
    assert [a["seen"] for a in rhythm.alerts(tmp_db)] == [True]
    assert rhythm.alerts(tmp_db, unseen_only=True) == []


def test_got_it_marks_only_the_alerts_that_were_shown(tmp_db):
    _add(tmp_db, _today_at(2, days_ago=5))
    shown = http.get("/api/summary").json()["rhythm_alerts"]
    assert len(shown) == 1
    _add(tmp_db, _today_at(3, days_ago=1))  # synced while the page was open
    res = http.post("/api/rhythm-alerts/seen", json={"ids": [shown[0]["id"]]})
    assert res.status_code == 200
    left = http.get("/api/summary").json()["rhythm_alerts"]
    assert left == res.json()["unseen"] and len(left) == 1 and left[0]["id"] != shown[0]["id"]
    # Vitals keeps every alert, newest first.
    assert [a["seen"] for a in http.get("/api/vitals").json()["rhythm"]["alerts"]] == [False, True]


class _Google:
    def __init__(self, answer):
        self.answer, self.calls = answer, 0

    async def get_irn_profile(self):
        self.calls += 1
        if isinstance(self.answer, Exception):
            raise self.answer
        return self.answer


def test_status_is_unknown_then_read_once_a_day_and_never_breaks_the_sync(tmp_db):
    assert http.get("/api/vitals").json()["rhythm"] == {"alerts": [], "status": None}
    asyncio.run(rhythm.sync_status(_Google(RuntimeError("down"))))
    assert rhythm.status() is None
    google = _Google({"on": True, "checked_until": None})
    asyncio.run(rhythm.sync_status(google))  # a failed read is tried again
    asyncio.run(rhythm.sync_status(google))
    assert google.calls == 1
    assert http.get("/api/vitals").json()["rhythm"]["status"] == {"on": True, "checked_until": None}


@pytest.mark.parametrize(
    ("raw", "on"),
    [({"onboardingStatus": True, "enrollmentStatus": True, "updateTime": "2026-12-02T19:10:00Z"}, True), ({"onboardingStatus": True, "enrollmentStatus": False}, False), ({}, False)],
)
def test_alerts_are_on_only_when_set_up_and_enrolled(client, monkeypatch, raw, on):
    async def fake(method, path, **_):
        assert (method, path) == ("GET", "users/me/irnProfile")
        return raw

    monkeypatch.setattr(client, "_request", fake)
    got = asyncio.run(client.get_irn_profile())
    assert got["on"] is on and bool(got["checked_until"]) == ("updateTime" in raw)


def test_the_coach_sees_the_days_alert_and_the_latest_one(tmp_db):
    old, new = _today_at(2, days_ago=200), _today_at(2, days_ago=3)
    _add(tmp_db, old, new)
    day = new.date().isoformat()
    block = get_day(day)["rhythm_alerts"]
    assert block == {"this_day": [{"start": "02:10", "end": "05:10"}], "latest_date": day, "last_90_days": 1, "alerts_on": None}
    assert get_day("today")["rhythm_alerts"]["this_day"] == []
    assert "heartBeats" not in json.dumps(block)


def test_the_morning_note_leads_with_an_alert_until_got_it(tmp_db):
    assert "IRREGULAR-RHYTHM" not in digest.digest_prompt()
    when = _today_at(2, days_ago=1)
    _add(tmp_db, when)
    text = digest.digest_prompt()
    assert "IRREGULAR-RHYTHM ALERT" in text and f"{when.date().isoformat()} at 02:10" in text
    assert "not a diagnosis" in text and "doctor" in text
    rhythm.mark_seen(tmp_db, [a["id"] for a in rhythm.alerts(tmp_db)])
    tmp_db.commit()
    assert "IRREGULAR-RHYTHM" not in digest.digest_prompt()


def test_a_wipe_clears_them(tmp_db):
    assert "rhythm_alerts" in wipe.PERSON_TABLES
    assert {rhythm.STATUS_KEY, rhythm.CHECKED_KEY} <= set(wipe.PERSON_SETTING_KEYS)
