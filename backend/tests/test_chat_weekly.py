"""0.12.2 Part B (RWR-09): the automatic weekly review, against a scripted fake engine."""

import asyncio
import sqlite3
from datetime import date, timedelta

import pytest
from fastapi.testclient import TestClient

from app.api._queries import today_str
from app.chat import digest, service, weekly
from app.chat.engine import DoneEvent, ErrorEvent, RunStats, TokenEvent
from app.coach_tools.notes import list_coach_notes, save_coach_note
from app.config import settings
from app.db import session as db_session
from app.main import app
from tests.test_chat_digest import FakeEngine, seed_sleep

REVIEW = """Steadier week than the last: more sleep and recovery back near usual.

- Sleep: 7h 10m a night, up 25m; best Thu 8h 2m, worst Sat 6h 1m
- Recovery: about 72, up from 66
- Zone minutes: 140 of 150 goal
- Next week: keep the earlier bedtime on weeknights"""


def ok(text=REVIEW):
    return [TokenEvent(text), DoneEvent("s1", 2, stats=RunStats(num_turns=2, cost_usd=0.01))]


@pytest.fixture(autouse=True)
def _setup(tmp_db, monkeypatch):
    service._active = 0
    digest._task = None
    weekly._task = None
    monkeypatch.setattr(settings, "coach_enabled", True)
    seed_sleep()
    yield
    digest._task = None
    weekly._task = None


def today() -> date:
    return date.fromisoformat(today_str())


def dow(d: date) -> int:
    return (d.weekday() + 1) % 7


def reviews():
    with db_session.get_connection() as conn:
        conn.row_factory = sqlite3.Row
        return [dict(r) for r in conn.execute("SELECT * FROM coach_notes WHERE kind = 'review' ORDER BY id")]


async def auto(engine):
    task = weekly.maybe_run_weekly(engine)
    if task is not None:
        await task
    return task


def test_periods():
    sun = date(2026, 12, 13)  # a Sunday
    assert weekly.review_anchor(sun, 0) == sun
    assert weekly.review_anchor(sun + timedelta(days=3), 0) == sun  # Wednesday catches up
    assert weekly.period_ending(sun - timedelta(days=1)) == ("2026-12-06", "2026-12-12")
    assert weekly.review_anchor(sun, 1) == sun - timedelta(days=6)  # Monday review day


async def test_due_on_the_review_day_and_saved_as_a_review():
    weekly.set_day(dow(today()))
    engine = FakeEngine(ok())
    assert await auto(engine) is not None
    [r] = reviews()
    end = (today() - timedelta(days=1)).isoformat()
    assert (r["source"], r["for_date"]) == ("weekly", end)
    assert r["note"].endswith("- Next week: keep the earlier bedtime on weeknights")
    req = engine.requests[0]
    assert f"{(today() - timedelta(days=7)).isoformat()} to {end}" in req.message
    assert req.model == "sonnet"
    # stays out of the normal notes list (Today's card, get_coach_notes)
    assert list_coach_notes()["notes"] == []


async def test_never_twice_for_one_week():
    weekly.set_day(dow(today()))
    assert await auto(FakeEngine(ok())) is not None
    assert await auto(FakeEngine(ok())) is None
    assert len(reviews()) == 1


async def test_catches_up_later_in_the_week():
    weekly.set_day(dow(today() - timedelta(days=2)))
    assert await auto(FakeEngine(ok())) is not None
    assert reviews()[0]["for_date"] == (today() - timedelta(days=3)).isoformat()


async def test_follows_a_changed_review_day():
    weekly.set_day(dow(today() - timedelta(days=1)))
    assert await auto(FakeEngine(ok())) is not None
    weekly.set_day(dow(today()))  # now today: a different 7 days, so it's due again
    assert await auto(FakeEngine(ok())) is not None
    assert [r["for_date"] for r in reviews()] == [
        (today() - timedelta(days=2)).isoformat(),
        (today() - timedelta(days=1)).isoformat(),
    ]


async def test_off_or_coach_off_or_no_sleep_yet(monkeypatch):
    weekly.set_day(dow(today()))
    weekly.set_enabled(False)
    assert await auto(FakeEngine(ok())) is None
    weekly.set_enabled(True)
    monkeypatch.setattr(settings, "coach_enabled", False)
    assert await auto(FakeEngine(ok())) is None
    monkeypatch.setattr(settings, "coach_enabled", True)
    with db_session.get_connection() as conn:
        conn.execute("DELETE FROM sleep_sessions")
        conn.commit()
    assert await auto(FakeEngine(ok())) is None


async def test_stops_after_three_failed_attempts():
    weekly.set_day(dow(today()))
    for _ in range(3):
        assert await auto(FakeEngine([ErrorEvent("engine_error", "x", RunStats())])) is not None
    assert await auto(FakeEngine(ok())) is None
    assert reviews() == []


async def test_never_at_the_same_time_as_the_digest():
    weekly.set_day(dow(today()))
    gate = asyncio.Event()
    digest_task = digest.maybe_run_digest(FakeEngine(FakeEngine.ok_events("Fine."), block=gate))
    assert digest_task is not None
    assert weekly.maybe_run_weekly(FakeEngine(ok())) is None
    gate.set()
    await digest_task
    weekly_gate = asyncio.Event()
    w = weekly.maybe_run_weekly(FakeEngine(ok(), block=weekly_gate))
    assert w is not None
    digest._task = None
    assert digest.maybe_run_digest(FakeEngine(FakeEngine.ok_events("Again."))) is None
    weekly_gate.set()
    await w


async def test_run_now_any_day_replaces_the_same_period_and_keeps_others():
    weekly.set_day(dow(today() + timedelta(days=3)))  # not today
    old = (today() - timedelta(days=8)).isoformat()
    from app.coach_tools.notes import save_weekly_review

    save_weekly_review("An older week.", old)
    await weekly.run_now(FakeEngine(ok("First take.")))
    await weekly.run_now(FakeEngine(ok("Second take.")))
    got = {r["for_date"]: r["note"] for r in reviews()}
    assert got == {old: "An older week.", (today() - timedelta(days=1)).isoformat(): "Second take."}


async def test_run_now_limit_and_busy(monkeypatch):
    for _ in range(3):
        await weekly.run_now(FakeEngine(ok()))
    with pytest.raises(weekly.WeeklyUnavailable) as exc:
        weekly.run_now(FakeEngine(ok()))
    assert exc.value.code == "limit"
    monkeypatch.setattr(weekly, "manual_runs_today", lambda: 0)
    gate = asyncio.Event()
    t = weekly.run_now(FakeEngine(ok(), block=gate))
    with pytest.raises(weekly.WeeklyUnavailable) as exc:
        weekly.run_now(FakeEngine(ok()))
    assert exc.value.code == "busy"
    gate.set()
    await t


async def test_a_busy_refusal_gives_the_run_back():
    await weekly.run_now(FakeEngine([ErrorEvent("busy", "x", RunStats())]))
    assert weekly.manual_runs_today() == 0


def test_format_keeps_next_week_last_and_trims():
    text = "Recap " + "word " * 120 + ".\n" + "\n".join(f"- line {i}" for i in range(10)) + "\n- Next week: rest"
    out = weekly.format_review(text)
    recap, lines = out.split("\n\n")
    assert len(recap.split()) <= weekly.RECAP_MAX_WORDS
    rows = lines.splitlines()
    assert len(rows) == weekly.MAX_LINES and rows[-1] == "- Next week: rest"


def test_lines_a_little_long_are_kept_whole_and_next_week_is_never_cut():
    long_line = "Steps: 8,920 a day, up from 7,400, with the goal met on 5 of 7 days and two long walks on the weekend"
    nxt = "Next week: keep the weekday bedtime near 10:30 PM, and take a lighter day after your hardest workout. " * 3
    out = weekly.format_review(f"Recap.\n- {long_line}\n- {nxt.strip()}")
    rows = out.split("\n\n")[1].splitlines()
    assert rows == [f"- {long_line}", f"- {nxt.strip()}"]
    assert "…" not in out


def test_a_far_too_long_line_is_cut_at_a_sentence_end():
    line = "First point about sleep that runs on for a while. " * 4 + "Then a clause with no end " * 10
    out = digest.cap_line(line.strip(), weekly.LINE_MAX_CHARS)
    assert len(out) <= weekly.LINE_MAX_CHARS and out.endswith(".") and "…" not in out


def test_worst_case_review_is_saved_whole():
    """0.12.2 review: a review at every format limit must not be cut when it is saved."""
    raw = " ".join(["w" * 6 + "."] * 120) + "\n\n" + "\n".join("- " + "y" * 300 for _ in range(9)) + "\n- Next week: " + "z" * 300
    out = weekly.format_review(raw)
    assert out.endswith("z" * 300)  # "Next week:" is never cut by the formatter
    note = weekly.save_weekly_review(out, "2026-12-12")
    assert note["note"] == out


def test_api_settings_and_payload():
    client = TestClient(app)
    body = client.get("/api/coach/weekly").json()
    assert (body["enabled"], body["day"], body["day_name"], body["latest"]) == (True, 0, "Sunday", None)
    body = client.put("/api/coach/weekly/settings", json={"day": 3, "enabled": False}).json()
    assert (body["enabled"], body["day"], body["day_name"]) == (False, 3, "Wednesday")
    assert client.put("/api/coach/weekly/settings", json={"day": 7}).status_code == 422
    from app.coach_tools.notes import save_weekly_review

    for back in (15, 8, 1):
        save_weekly_review(f"Review ending {back} days ago.", (today() - timedelta(days=back)).isoformat())
    body = client.get("/api/coach/weekly").json()
    assert body["latest"]["text"] == "Review ending 1 days ago."
    assert body["latest"]["start"] == (today() - timedelta(days=7)).isoformat()
    assert [p["end"] for p in body["previous"]] == [(today() - timedelta(days=b)).isoformat() for b in (8, 15)]


def test_api_run_refused_when_coach_off(monkeypatch):
    monkeypatch.setattr(settings, "coach_enabled", False)
    assert TestClient(app).post("/api/coach/weekly/run").status_code == 409


def test_the_coach_cannot_save_a_review_itself():
    from app.coach_tools.notes import InvalidNoteError

    with pytest.raises(InvalidNoteError):
        save_coach_note("Sneaky review", kind="review")


def test_the_coach_can_read_past_reviews_newest_first():
    from app.coach_tools import get_weekly_reviews
    from app.coach_tools.notes import InvalidNoteError, list_coach_notes, save_weekly_review

    assert get_weekly_reviews() == {"reviews": []}
    save_weekly_review("Older week.\n\n- Next week: earlier bedtime", "2026-12-05")
    save_weekly_review("Last week.\n\n- Sleep: steady", "2026-12-12")
    out = get_weekly_reviews(limit=2)["reviews"]
    assert [(r["start"], r["end"]) for r in out] == [("2026-12-06", "2026-12-12"), ("2026-11-29", "2026-12-05")]
    assert out[1]["text"].endswith("earlier bedtime") and out[0]["written_at"]
    assert len(get_weekly_reviews(limit=1)["reviews"]) == 1
    assert all(n["kind"] != "review" for n in list_coach_notes(50)["notes"])  # still apart from notes
    for bad in (0, 13, True, "2"):
        with pytest.raises(InvalidNoteError):
            get_weekly_reviews(limit=bad)  # type: ignore[arg-type]


def test_both_weekly_prompts_read_the_last_review():
    from app.coach_tools import prompts

    assert "get_weekly_reviews with limit=1" in prompts.weekly_auto_prompt("2026-12-06", "2026-12-12")
    assert "get_weekly_reviews with limit=1" in prompts.weekly_review()


# -- 0.13 coach-writing: running_since, usual_seconds -----------------------------


def test_payload_idle_has_no_running_since_or_usual():
    p = weekly.payload()
    assert p["running_since"] is None and p["usual_seconds"] is None


@pytest.mark.parametrize("events,good", [(None, True), ([ErrorEvent("engine_error", "x", RunStats())], False)])
async def test_running_since_set_while_running_and_null_after(events, good):
    weekly.set_day(dow(today()))
    gate = asyncio.Event()
    engine = FakeEngine(events if events is not None else ok(), block=gate)
    task = weekly.maybe_run_weekly(engine)
    await asyncio.sleep(0)
    p = weekly.payload()
    assert p["running"] is True
    assert p["running_since"] is not None and p["running_since"].endswith("+00:00")
    gate.set()
    await task
    p = weekly.payload()
    assert p["running"] is False and p["running_since"] is None
    assert len(weekly.run_durations()) == (1 if good else 0)


async def test_run_now_sets_running_since():
    gate = asyncio.Event()
    task = weekly.run_now(FakeEngine(ok(), block=gate))
    await asyncio.sleep(0)
    assert weekly.payload()["running_since"] is not None
    gate.set()
    await task
    assert weekly.payload()["running_since"] is None
    assert len(weekly.run_durations()) == 1


def test_usual_is_the_median_of_the_last_five():
    assert weekly.usual_seconds() is None
    for s in (10, 200, 30, 40, 50, 60, 70):
        weekly._record_duration(s)
    assert weekly.run_durations() == [30, 40, 50, 60, 70]  # capped at 5
    assert weekly.usual_seconds() == 50
    assert weekly.payload()["usual_seconds"] == 50
    weekly.run_durations()  # still a plain list
    weekly._record_duration(80)
    assert weekly.usual_seconds() == 60  # [40, 50, 60, 70, 80]


async def test_failed_run_records_nothing():
    weekly.set_day(dow(today()))
    weekly._record_duration(42)
    await auto(FakeEngine([ErrorEvent("engine_error", "x", RunStats())]))
    assert weekly.run_durations() == [42]
