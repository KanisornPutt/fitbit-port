"""The morning digest (R4-11) against a scripted fake engine. No Claude calls."""

import asyncio
import json
import sqlite3
from datetime import datetime

import pytest
from fastapi.testclient import TestClient

from app.api._queries import TZ, today_str
from app.chat import digest, service
from app.chat.engine import DoneEvent, ErrorEvent, RunStats, TokenEvent, ToolEvent
from app.coach_tools import notes as notes_mod
from app.config import settings
from app.db import session as db_session
from app.main import app


class FakeEngine:
    def __init__(self, events=None, block: asyncio.Event | None = None):
        self.events = events if events is not None else self.ok_events("Recovery is solid.")
        self.block = block
        self.requests = []

    @staticmethod
    def ok_events(text):
        return [
            ToolEvent("get_day", "date=today"),
            TokenEvent(text),
            DoneEvent("s1", 2, stats=RunStats(num_turns=2, cost_usd=0.01)),
        ]

    async def run(self, request):
        self.requests.append(request)
        if self.block is not None:
            await self.block.wait()
        for ev in self.events:
            yield ev


@pytest.fixture(autouse=True)
def _setup(tmp_db, monkeypatch):
    service._active = 0
    digest._task = None
    monkeypatch.setattr(settings, "coach_enabled", True)
    seed_sleep()
    yield
    digest._task = None


def seed_sleep(day: str | None = None):
    day = day or today_str()
    payload = {"stages": [{"type": "LIGHT", "start_time": f"{day}T01:00:00+07:00",
                           "end_time": f"{day}T06:00:00+07:00"}]}
    with db_session.get_connection() as conn:
        conn.execute(
            "INSERT OR REPLACE INTO sleep_sessions (id, start_time, end_time, payload_json) "
            "VALUES (?, ?, ?, ?)",
            (f"s-{day}", f"{day}T00:00:00+07:00", f"{day}T07:00:00+07:00", json.dumps(payload)),
        )
        conn.commit()


def notes(source="digest"):
    with db_session.get_connection() as conn:
        conn.row_factory = sqlite3.Row
        return [dict(r) for r in conn.execute("SELECT * FROM coach_notes WHERE source = ?", (source,))]


def usage_rows():
    with db_session.get_connection() as conn:
        conn.row_factory = sqlite3.Row
        return [dict(r) for r in conn.execute("SELECT * FROM chat_usage ORDER BY id")]


async def run_once(engine):
    task = digest.maybe_run_digest(engine)
    if task is not None:
        await task
    return task


async def test_default_on_and_writes_digest_note():
    assert digest.is_enabled() is True
    engine = FakeEngine()
    assert await run_once(engine) is not None
    [note] = notes()
    assert note["note"] == "Recovery is solid."
    assert note["source"] == "digest" and note["kind"] == "note"
    assert note["for_date"] == today_str()
    req = engine.requests[0]
    assert req.model == "sonnet" and "60 words" in req.message
    [row] = usage_rows()
    assert row["run_kind"] == "digest" and row["model"] == "sonnet" and row["tool_count"] == 1
    assert row["conversation_id"] is None
    with db_session.get_connection() as conn:
        assert conn.execute("SELECT COUNT(*) FROM chat_conversations").fetchone()[0] == 0


async def test_off_via_setting(monkeypatch):
    client = TestClient(app)
    assert client.put("/api/coach/settings", json={"digest_enabled": False}).json()["digest_enabled"] is False
    engine = FakeEngine()
    assert await run_once(engine) is None and engine.requests == [] and notes() == []
    client.put("/api/coach/settings", json={"digest_enabled": True})
    assert await run_once(engine) is not None


async def test_skipped_when_coach_disabled(monkeypatch):
    monkeypatch.setattr(settings, "coach_enabled", False)
    engine = FakeEngine()
    assert await run_once(engine) is None and engine.requests == []


async def test_skipped_before_last_nights_sleep_has_synced():
    with db_session.get_connection() as conn:
        conn.execute("DELETE FROM sleep_sessions")
        conn.commit()
    seed_sleep("2000-01-01")  # an old night does not count
    engine = FakeEngine()
    assert await run_once(engine) is None and engine.requests == []
    assert digest.attempts_today() == 0
    seed_sleep()
    assert await run_once(engine) is not None


async def test_one_per_day():
    engine = FakeEngine()
    await run_once(engine)
    assert await run_once(engine) is None
    assert len(engine.requests) == 1 and len(notes()) == 1
    assert digest.today_note_id() == notes()[0]["id"]


async def test_failure_is_retried_at_most_three_times_a_day():
    engine = FakeEngine([ErrorEvent("engine_error", "x", RunStats())])
    for _ in range(3):
        assert await run_once(engine) is not None
    assert notes() == []
    assert await run_once(engine) is None and len(engine.requests) == 3
    assert digest.attempts_today() == 3
    assert [r["error_code"] for r in usage_rows()] == ["engine_error"] * 3
    assert digest.settings_payload()["digest"]["last_status"] == "failed"


async def test_retry_succeeds_after_failure():
    assert await run_once(FakeEngine([ErrorEvent("timeout", "x")])) is not None
    assert notes() == []
    assert await run_once(FakeEngine()) is not None
    assert len(notes()) == 1
    payload = digest.settings_payload()["digest"]
    assert payload["last_status"] == "ok" and payload["today_note_id"] == notes()[0]["id"]


async def test_attempts_reset_on_a_new_day():
    from app import app_settings

    app_settings.set_settings({digest.ATTEMPT_DATE_KEY: "2000-01-01", digest.ATTEMPTS_KEY: "3"})
    assert digest.attempts_today() == 0
    assert await run_once(FakeEngine()) is not None


async def test_empty_answer_fails_without_a_note():
    assert await run_once(FakeEngine([DoneEvent("s", 1)])) is not None
    assert notes() == [] and digest.settings_payload()["digest"]["last_status"] == "failed"


async def test_long_recap_is_trimmed_at_a_sentence():
    sentences = ["Word " * 14 + "end." for _ in range(8)]  # 15 words each, 120 total
    await run_once(FakeEngine(FakeEngine.ok_events(" ".join(sentences))))
    [note] = notes()
    assert len(note["note"].split()) == 60 and note["note"].endswith("end.")
    assert note["note"].count("end.") == 4


def test_trim_without_sentence_end_adds_ellipsis():
    out = digest.trim_words("word " * 100)
    assert out.endswith("…") and len(out.split()) <= 60
    assert digest.trim_words("  Short one.  ") == "Short one."


def test_format_keeps_recap_blank_line_and_bullets():
    raw = "Good sleep. Take a walk today.\n\n- Recovery: 72 (usual ~70)\n- Flags: none"
    assert digest.format_digest(raw) == raw


def test_a_bullet_a_little_over_90_stays_whole():
    line = "Sleep: 6h 38m, up 25 min on your usual, with a 22 min nap at 2 PM after a short Sunday night"
    assert len(line) > 90
    assert digest.format_digest(f"Recap.\n\n- {line}") == f"Recap.\n\n- {line}"


def test_format_caps_bullets_and_their_length_and_drops_stray_lines():
    bullets = [f"- Item {i}: " + "word " * 60 for i in range(9)]
    raw = "Recap here.\n\n" + "\n".join(bullets[:3]) + "\nStray prose line.\n" + "\n".join(bullets[3:])
    out = digest.format_digest(raw)
    recap, _, rest = out.partition("\n\n")
    lines = rest.split("\n")
    assert recap == "Recap here." and len(lines) == 6
    assert all(line.startswith("- ") and len(line) <= digest.BULLET_HARD_MAX_CHARS + 2 and line.endswith("…") for line in lines)
    assert "Stray" not in out


def test_format_without_bullets_saves_the_recap_alone():
    assert digest.format_digest("Just a recap. Rest up.\n") == "Just a recap. Rest up."
    assert digest.format_digest("   ") == ""


def test_worst_case_digest_fits_the_digest_limit():
    raw = " ".join(["w" * 6 + "."] * 60) + "\n\n" + "\n".join("- " + "y" * 200 for _ in range(8))
    out = digest.format_digest(raw)
    assert len(out) <= notes_mod.DIGEST_NOTE_MAX_CHARS
    assert notes_mod.save_coach_note(out, source="digest")


def test_digest_limit_applies_to_digest_notes_only():
    long = "a" * 700
    assert notes_mod.save_coach_note(long, source="digest")
    with pytest.raises(notes_mod.InvalidNoteError):
        notes_mod.save_coach_note(long, source="desktop")


def test_prompt_asks_for_casual_recap_one_suggestion_and_bullets():
    p = digest.DIGEST_PROMPT
    assert "casual" in p and "exactly one concrete suggestion" in p and '"- "' in p
    assert "Never mention today's steps or active minutes" in p
    assert "not synced yet" in p and "Resting HR" in p and "HRV" in p
    assert "centre" not in p and "center" not in p


async def test_no_two_digests_at_once():
    gate = asyncio.Event()
    engine = FakeEngine(block=gate)
    first = digest.maybe_run_digest(engine)
    await asyncio.sleep(0.05)
    assert first is not None and digest.maybe_run_digest(engine) is None
    assert digest.attempts_today() == 1
    gate.set()
    await first
    assert len(engine.requests) == 1 and len(notes()) == 1


async def test_busy_engine_does_not_burn_an_attempt(monkeypatch):
    monkeypatch.setattr(settings, "coach_max_concurrent", 0)
    await run_once(FakeEngine())
    assert digest.attempts_today() == 0 and notes() == []


def test_settings_api_shape():
    client = TestClient(app)
    body = client.get("/api/coach/settings").json()
    assert body == {
        "digest_enabled": True,
        "coach_enabled": True,
        "digest_model": "sonnet",
        "page_notes_enabled": True,
        "digest": {"last_run_at": None, "last_status": None, "today_note_id": None},
    }
    assert client.put("/api/coach/settings", json={"digest_enabled": "nope"}).status_code == 422
    settings.coach_enabled = False
    assert client.get("/api/coach/settings").json()["coach_enabled"] is False


def test_usage_report_separates_digests():
    from app.chat import usage

    now = datetime.now(TZ).isoformat()
    usage.log_usage(usage.UsageRecord(started_at=now, model="sonnet", num_turns=2, run_kind="digest"))
    usage.log_usage(usage.UsageRecord(started_at=now, model="opus", num_turns=3))
    report = usage.usage_report(1)
    assert [e["run_kind"] for e in report["entries"]] == ["chat", "digest"] or {
        e["run_kind"] for e in report["entries"]
    } == {"chat", "digest"}
    day = report["daily"][0]
    assert day["chats"] == 1 and day["digests"] == 1 and day["page_notes"] == 0 and day["turns"] == 5


async def test_sync_hook_starts_the_digest(monkeypatch):
    from app import main as main_module
    from app.sync import status as sync_status

    calls = []
    monkeypatch.setattr(digest, "maybe_run_digest", lambda *a: calls.append(1))

    async def fake_sync():
        return []

    monkeypatch.setattr(main_module, "sync_all", fake_sync)
    monkeypatch.setattr(settings, "sync_enabled", True)
    sync_status.reset()
    await main_module._scheduled_sync()
    assert calls == [1]


async def test_sync_hooks_also_check_the_weekly_review(request, monkeypatch):
    """0.12.2 RWR-01: the scheduled sync and Sync now both check the weekly review, after the digest."""
    from app import main as main_module
    from app.sync import status as sync_status

    order = []
    monkeypatch.setattr(digest, "maybe_run_digest", lambda *a: order.append("digest"))
    from app.chat import weekly

    monkeypatch.setattr(weekly, "maybe_run_weekly", lambda *a: order.append("weekly"))

    async def fake_sync():
        return []

    monkeypatch.setattr(main_module, "sync_all", fake_sync)
    monkeypatch.setattr(settings, "sync_enabled", True)
    sync_status.reset()
    await main_module._scheduled_sync()
    assert order == ["digest", "weekly"]


# --- R4-21: the digest model setting ------------------------------------------------


async def test_digest_model_setting_defaults_to_sonnet_and_can_be_opus():
    client = TestClient(app)
    assert client.get("/api/coach/settings").json()["digest_model"] == "sonnet"
    body = client.put("/api/coach/settings", json={"digest_model": "opus"}).json()
    assert body["digest_model"] == "opus" and body["digest_enabled"] is True  # only what was sent changes
    engine = FakeEngine()
    await run_once(engine)
    assert engine.requests[0].model == "opus" and usage_rows()[0]["model"] == "opus"


def test_digest_model_rejects_unknown_and_bad_stored_value_falls_back():
    client = TestClient(app)
    assert client.put("/api/coach/settings", json={"digest_model": "haiku"}).status_code == 422
    from app import app_settings

    app_settings.set_settings({digest.MODEL_KEY: "garbage"})
    assert digest.get_model() == "sonnet"


# --- RN-03 (naps): yesterday's naps reach the next morning's digest ---

def _seed_nap(day: str, start: str = "14:10", minutes: int = 22) -> None:
    s = f"{day}T{start}:00+07:00"
    h, m = map(int, start.split(":"))
    e = f"{day}T{h + (m + minutes) // 60:02d}:{(m + minutes) % 60:02d}:00+07:00"
    with db_session.get_connection() as conn:
        conn.execute(
            "INSERT INTO sleep_sessions (id, start_time, end_time, payload_json) VALUES (?, ?, ?, ?)",
            (f"nap-{day}-{start}", s, e, json.dumps({"type": "STAGES", "stages": [{"start": s, "end": e, "type": "LIGHT"}]})),
        )
        conn.commit()


def _yesterday() -> str:
    from datetime import date, timedelta

    return (date.fromisoformat(today_str()) - timedelta(days=1)).isoformat()


def test_prompt_without_a_nap_yesterday_is_the_plain_prompt():
    assert digest.digest_prompt() == digest.DIGEST_PROMPT


def test_prompt_lists_yesterdays_nap_and_the_rule():
    seed_sleep(_yesterday())
    _seed_nap(_yesterday())
    p = digest.digest_prompt()
    assert p.startswith(digest.DIGEST_PROMPT)
    assert "Naps yesterday" in p and "22m asleep at 14:10" in p
    assert "at most once" in p and "possibility" in p and 'get_day "yesterday"' in p


def test_a_nap_today_is_not_yesterdays():
    _seed_nap(today_str(), start="05:00", minutes=20)
    assert digest.digest_prompt() == digest.DIGEST_PROMPT


async def test_digest_run_sends_the_nap_prompt():
    seed_sleep(_yesterday())
    _seed_nap(_yesterday())
    engine = FakeEngine()
    await run_once(engine)
    assert "Naps yesterday" in engine.requests[0].message
