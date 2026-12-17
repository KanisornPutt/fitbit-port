"""R4-23: the short coach note at the top of each page, against a scripted fake engine.
No Claude calls; temp database only."""

import asyncio
import sqlite3
from datetime import datetime

import pytest
from fastapi.testclient import TestClient

from app.api._queries import TZ
from app.api.chat import get_engine
from app.chat import page_notes, service
from app.chat.engine import DoneEvent, ErrorEvent, RunStats, TokenEvent, ToolEvent
from app.config import settings
from app.main import app


class FakeEngine:
    def __init__(self, text="You slept a bit less than usual. Take it easy today.", events=None, block=None):
        self.events = events or [ToolEvent("get_day"), TokenEvent(text), DoneEvent("s", 2, stats=RunStats(num_turns=2))]
        self.block, self.requests = block, []

    async def run(self, request):
        self.requests.append(request)
        if self.block is not None:
            await self.block.wait()
        for ev in self.events:
            yield ev


@pytest.fixture(autouse=True)
def _setup(tmp_db, monkeypatch):
    service._active = 0
    page_notes._inflight.clear()
    monkeypatch.setattr(settings, "coach_enabled", True)
    yield
    app.dependency_overrides.clear()


def use(engine) -> TestClient:
    app.dependency_overrides[get_engine] = lambda: engine
    return TestClient(app)


BODY = {"headline": "You slept 6h 10m", "lede": "Less than usual.", "numbers": {"asleep": "6h 10m"}}


def usage_rows():
    from app.db import session

    with session.get_connection() as conn:
        conn.row_factory = sqlite3.Row
        return [dict(r) for r in conn.execute("SELECT * FROM chat_usage")]


def at(h, m, day=5):
    return datetime(2026, 12, day, h, m, tzinfo=TZ)


def test_coach_day_boundary_is_six_local():
    assert page_notes.coach_day(at(5, 59)) == "2026-12-04"
    assert page_notes.coach_day(at(6, 0)) == "2026-12-05"
    assert page_notes.coach_day(at(23, 59)) == "2026-12-05"
    assert page_notes.coach_day(at(0, 30, day=6)) == "2026-12-05"


def test_none_then_generate_then_cache_hit():
    engine = FakeEngine()
    client = use(engine)
    assert client.get("/api/page-notes/sleep").json() == {"status": "none", "writing": False}
    first = client.post("/api/page-notes/sleep", json=BODY).json()
    assert first["status"] == "ok" and first["text"].startswith("You slept") and first["forces_left"] == 5
    again = client.post("/api/page-notes/sleep", json=BODY).json()  # same coach day: no new call
    assert again == first and len(engine.requests) == 1
    assert client.get("/api/page-notes/sleep").json() == {**first, "writing": False}
    assert client.get("/api/page-notes/vitals").json() == {"status": "none", "writing": False}  # per page


def test_old_coach_day_has_expired(monkeypatch):
    engine = FakeEngine()
    client = use(engine)
    monkeypatch.setattr(page_notes, "coach_day", lambda now=None: "2026-12-04")
    client.post("/api/page-notes/goals", json=BODY)
    monkeypatch.setattr(page_notes, "coach_day", lambda now=None: "2026-12-05")  # 06:00 passed
    assert client.get("/api/page-notes/goals").json() == {"status": "none", "writing": False}
    client.post("/api/page-notes/goals", json=BODY)
    assert len(engine.requests) == 2


def test_request_uses_sonnet_page_note_run_kind_and_page_prompt():
    engine = FakeEngine()
    use(engine).post("/api/page-notes/vitals", json={**BODY, "headline": "Vitals look normal"})
    req = engine.requests[0]
    assert req.model == "sonnet"
    assert "Vitals page" in req.message and "Vitals look normal" in req.message
    assert "No diagnosis" in req.message and "Sources list" in req.message
    [row] = usage_rows()
    assert row["run_kind"] == "page_note" and row["model"] == "sonnet" and row["conversation_id"] is None


def test_force_makes_a_fresh_note_and_is_capped_at_five():
    engine = FakeEngine()
    client = use(engine)
    client.post("/api/page-notes/journal", json=BODY)
    for i in range(5):
        r = client.post("/api/page-notes/journal", json={**BODY, "force": True})
        assert r.status_code == 200 and r.json()["forces_left"] == 4 - i
    assert len(engine.requests) == 6
    r = client.post("/api/page-notes/journal", json={**BODY, "force": True})
    assert r.status_code == 429 and "tomorrow" in r.json()["detail"]
    assert len(engine.requests) == 6
    assert client.post("/api/page-notes/journal", json=BODY).status_code == 200  # reading is still fine
    assert client.post("/api/page-notes/sleep", json={**BODY, "force": True}).status_code == 200  # other page


def test_failed_run_stores_nothing_and_costs_no_force():
    bad = FakeEngine(events=[ErrorEvent("engine_unavailable", "The coach isn't available right now.")])
    client = use(bad)
    r = client.post("/api/page-notes/activity", json=BODY)
    assert r.status_code == 503 and "isn't available" in r.json()["detail"]
    assert client.get("/api/page-notes/activity").json() == {"status": "none", "writing": False}
    use(FakeEngine())
    assert client.post("/api/page-notes/activity", json=BODY).json()["status"] == "ok"
    use(bad)
    client.post("/api/page-notes/activity", json={**BODY, "force": True})
    use(FakeEngine())
    assert client.post("/api/page-notes/activity", json={**BODY, "force": True}).json()["forces_left"] == 4


def test_switch_off_and_coach_disabled(monkeypatch):
    engine = FakeEngine()
    client = use(engine)
    assert client.get("/api/coach/settings").json()["page_notes_enabled"] is True
    client.post("/api/page-notes/sleep", json=BODY)
    assert client.put("/api/coach/settings", json={"page_notes_enabled": False}).json()["page_notes_enabled"] is False
    assert client.get("/api/page-notes/sleep").json() == {"status": "off", "writing": False}
    assert client.post("/api/page-notes/insights", json=BODY).json() == {"status": "off"}
    assert len(engine.requests) == 1
    client.put("/api/coach/settings", json={"page_notes_enabled": True})
    assert client.get("/api/page-notes/sleep").json()["status"] == "ok"
    monkeypatch.setattr(settings, "coach_enabled", False)
    assert client.get("/api/page-notes/sleep").json() == {"status": "off", "writing": False}
    assert client.post("/api/page-notes/goals", json=BODY).json() == {"status": "off"}
    assert len(engine.requests) == 1


def test_unknown_page_and_bad_body():
    client = use(FakeEngine())
    assert client.get("/api/page-notes/today").status_code == 422
    assert client.post("/api/page-notes/settings", json=BODY).status_code == 422
    assert client.post("/api/page-notes/sleep", json={"headline": ""}).status_code == 422


async def test_single_flight_joins_a_second_post():
    gate = asyncio.Event()
    engine = FakeEngine(block=gate)
    a = asyncio.create_task(page_notes.request_note(engine, "sleep", "h", "l"))
    await asyncio.sleep(0)
    b = asyncio.create_task(page_notes.request_note(engine, "sleep", "h", "l", force=True))
    await asyncio.sleep(0.01)
    gate.set()
    ra, rb = await asyncio.gather(a, b)
    assert ra == rb and len(engine.requests) == 1 and ra["forces_left"] == 5
    assert page_notes._inflight == {}


def test_text_is_cleaned_to_plain_sentences():
    text = "**Nice** night.\n- Vitals look normal.\n\nSources:\n- Sleep: 7h"
    assert page_notes.clean_text(text) == "Nice night. Vitals look normal."
    long = ("This is a sentence. " * 60).strip()
    out = page_notes.clean_text(long)
    assert len(out) <= page_notes.MAX_TEXT_CHARS and out.endswith(".")


def test_clean_text_keeps_at_most_four_sentences():
    from app.chat.page_notes import clean_text

    out = clean_text("One. Two is here. Three! Four? Five. Six.")
    assert out == "One. Two is here. Three! Four?"


def test_prompt_tells_the_coach_not_to_dispute_the_page():
    from app.chat.page_notes import build_prompt

    prompt = build_prompt("sleep", "You've averaged 7h 10m a night", "2 of 7 nights")
    assert "never dispute" in prompt and "at most 3 short sentences" in prompt
    assert "time in bed" not in prompt


async def test_writing_true_during_a_write_and_false_after():
    gate = asyncio.Event()
    engine = FakeEngine(block=gate)
    assert page_notes.get_note("sleep") == {"status": "none", "writing": False}
    t = asyncio.create_task(page_notes.request_note(engine, "sleep", "h", "l"))
    await asyncio.sleep(0.01)
    assert page_notes.get_note("sleep") == {"status": "none", "writing": True}
    assert page_notes.get_note("goals")["writing"] is False  # other pages unaffected
    gate.set()
    await t
    await asyncio.sleep(0)
    got = page_notes.get_note("sleep")
    assert got["status"] == "ok" and got["writing"] is False


async def test_writing_true_during_a_rewrite_and_false_after_a_failure():
    await page_notes.request_note(FakeEngine(), "sleep", "h", "l")
    gate = asyncio.Event()
    bad = FakeEngine(events=[ErrorEvent("engine_error", "x", RunStats())], block=gate)
    t = asyncio.create_task(page_notes.request_note(bad, "sleep", "h", "l", force=True))
    await asyncio.sleep(0.01)
    got = page_notes.get_note("sleep")
    assert got["status"] == "ok" and got["writing"] is True
    gate.set()
    with pytest.raises(page_notes.PageNoteError):
        await t
    await asyncio.sleep(0)
    assert page_notes.get_note("sleep")["writing"] is False


def test_writing_on_the_off_shape_and_over_http(monkeypatch):
    client = use(FakeEngine())
    assert client.get("/api/page-notes/sleep").json()["writing"] is False
    monkeypatch.setattr(settings, "coach_enabled", False)
    assert client.get("/api/page-notes/sleep").json() == {"status": "off", "writing": False}
