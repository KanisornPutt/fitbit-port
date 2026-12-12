"""POST /api/chat and the usage log, against a scripted fake engine. No Claude calls."""

import asyncio
import json
import sqlite3

import pytest
from fastapi.testclient import TestClient

from app.api.chat import get_engine
from app.chat import service
from app.chat.engine import (
    ChatRequest,
    DoneEvent,
    ErrorEvent,
    RunStats,
    TokenEvent,
    ToolEvent,
)
from app.config import settings
from app.db import session as db_session
from app.main import app

SECRET = "my secret question about sleep"
ANSWER = "secret answer text"


class FakeEngine:
    def __init__(self, events=None, delay: float = 0.0, block: asyncio.Event | None = None):
        self.events = events if events is not None else self.default_events()
        self.delay = delay
        self.block = block
        self.requests: list[ChatRequest] = []
        self.closed = False

    @staticmethod
    def default_events():
        return [
            ToolEvent("get_day", "date=today"),
            TokenEvent("Hello "),
            TokenEvent(ANSWER),
            DoneEvent(
                session_id="sess-1",
                num_turns=2,
                cap_reached=False,
                terminal_reason="completed",
                stats=RunStats(
                    num_turns=2, duration_api_ms=900, cost_usd=0.05, input_tokens=10,
                    output_tokens=20, rate_limit_5h=0.4, rate_limit_7d=0.1,
                ),
            ),
        ]

    async def run(self, request):
        self.requests.append(request)
        try:
            for ev in self.events:
                if self.block is not None:
                    await self.block.wait()
                if self.delay:
                    await asyncio.sleep(self.delay)
                yield ev
        finally:
            self.closed = True


@pytest.fixture(autouse=True)
def _reset(tmp_db, monkeypatch):
    service._active = 0
    monkeypatch.setattr(settings, "coach_enabled", True)
    yield
    app.dependency_overrides.clear()


def use(engine: FakeEngine) -> TestClient:
    app.dependency_overrides[get_engine] = lambda: engine
    return TestClient(app)


def parse_sse(text: str) -> list[tuple[str, dict]]:
    out = []
    for block in text.strip().split("\n\n"):
        lines = block.split("\n")
        assert lines[0].startswith("event: ") and lines[1].startswith("data: ")
        out.append((lines[0][7:], json.loads(lines[1][6:])))
    return out


def usage_rows() -> list[dict]:
    with db_session.get_connection() as conn:
        conn.row_factory = sqlite3.Row
        return [dict(r) for r in conn.execute("SELECT * FROM chat_usage ORDER BY id")]


def test_sse_framing_and_event_order():
    engine = FakeEngine()
    resp = use(engine).post("/api/chat", json={"message": SECRET})
    assert resp.status_code == 200
    assert resp.headers["content-type"].startswith("text/event-stream")
    events = parse_sse(resp.text)
    assert [e for e, _ in events] == ["tool", "token", "token", "done"]
    assert events[0][1] == {"tool": "get_day", "summary": "date=today"}
    assert events[1][1] == {"text": "Hello "}
    done = events[-1][1]
    assert done["session_id"] == "sess-1" and done["num_turns"] == 2
    assert done["cap_reached"] is False and done["terminal_reason"] == "completed"
    assert done["tool_count"] == 1 and done["conversation_id"]
    assert "stats" not in done
    # Defaults: Opus, no resume.
    assert engine.requests[0].model == "opus" and engine.requests[0].resume_session_id is None


def test_model_sonnet_and_context_reach_engine():
    engine = FakeEngine()
    ctx = [{"label": "Sleep", "metric": "sleep", "range": "7d", "values": {"2026-12-05": "7h 15m"}}]
    use(engine).post("/api/chat", json={"message": "hi", "model": "sonnet", "context": ctx})
    assert engine.requests[0].model == "sonnet"
    assert engine.requests[0].context == ctx


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"message": ""},
        {"message": "   "},
        {"message": "x" * 4001},
        {"message": "hi", "model": "gpt-9"},
        {"message": "hi", "conversation_id": "bad id!"},
        {"message": "hi", "context": [{"label": "A", "values": {"k": "v" * 3000}}]},
        {"message": "hi", "context": [{"values": {}}]},
    ],
)
def test_validation_errors(body):
    engine = FakeEngine()
    assert use(engine).post("/api/chat", json=body).status_code == 422
    assert engine.requests == []


def test_message_at_limit_is_accepted():
    assert use(FakeEngine()).post("/api/chat", json={"message": "x" * 4000}).status_code == 200


def test_disabled_returns_503(monkeypatch):
    monkeypatch.setattr(settings, "coach_enabled", False)
    engine = FakeEngine()
    resp = use(engine).post("/api/chat", json={"message": "hi"})
    assert resp.status_code == 503 and "COACH_ENABLED" in resp.json()["detail"]
    assert engine.requests == [] and usage_rows() == []


def test_engine_error_event_is_logged():
    err = ErrorEvent("rate_limited", "Try later", RunStats(rate_limit_5h=1.0))
    resp = use(FakeEngine([err])).post("/api/chat", json={"message": "hi"})
    assert parse_sse(resp.text) == [("error", {"code": "rate_limited", "message": "Try later"})]
    row = usage_rows()[0]
    assert row["error_code"] == "rate_limited" and row["rate_limit_5h"] == 1.0


def test_engine_ending_without_final_event_is_an_error():
    resp = use(FakeEngine([TokenEvent("partial")])).post("/api/chat", json={"message": "hi"})
    events = parse_sse(resp.text)
    assert events[-1][0] == "error" and events[-1][1]["code"] == "engine_error"


def test_timeout(monkeypatch):
    monkeypatch.setattr(settings, "coach_timeout_s", 0.05)
    engine = FakeEngine(delay=1.0)
    resp = use(engine).post("/api/chat", json={"message": "hi"})
    assert parse_sse(resp.text)[-1][1]["code"] == "timeout"
    assert usage_rows()[0]["error_code"] == "timeout"
    assert engine.closed
    assert service.active_runs() == 0


async def test_busy_when_two_runs_are_active(monkeypatch):
    monkeypatch.setattr(settings, "coach_max_concurrent", 2)
    gate = asyncio.Event()
    req = ChatRequest(message="hi")
    running = [service.stream_chat(FakeEngine(block=gate), req, None) for _ in range(2)]
    tasks = [asyncio.create_task(anext(g)) for g in running]
    await asyncio.sleep(0.05)
    assert service.active_runs() == 2
    third = [f async for f in service.stream_chat(FakeEngine(), ChatRequest(message="hi"), None)]
    assert parse_sse("".join(third))[0][1]["code"] == "busy"
    assert usage_rows()[0]["error_code"] == "busy"
    gate.set()
    await asyncio.gather(*tasks)
    for g in running:
        await g.aclose()
    assert service.active_runs() == 0


async def test_client_disconnect_is_logged_as_aborted():
    gate = asyncio.Event()
    engine = FakeEngine(
        [TokenEvent("a"), TokenEvent("b"), DoneEvent("s", 1)], block=gate
    )
    gen = service.stream_chat(engine, ChatRequest(message=SECRET), None)
    gate.set()
    first = await anext(gen)
    assert first.startswith("event: token")
    await gen.aclose()  # what Starlette does when the browser hits Stop
    row = usage_rows()[0]
    assert row["aborted"] == 1 and row["error_code"] is None
    assert engine.closed and service.active_runs() == 0


async def test_cancelled_stream_is_logged_as_aborted():
    gate = asyncio.Event()
    engine = FakeEngine([TokenEvent("a"), DoneEvent("s", 1)], block=gate)

    async def consume():
        async for _ in service.stream_chat(engine, ChatRequest(message="hi"), None):
            pass

    task = asyncio.create_task(consume())
    await asyncio.sleep(0.05)
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
    assert usage_rows()[0]["aborted"] == 1 and engine.closed


def test_cap_reached_flag_is_logged_and_sent():
    events = [
        TokenEvent("best effort"),
        DoneEvent("s", 7, cap_reached=True, terminal_reason="completed", stats=RunStats(num_turns=7)),
    ]
    resp = use(FakeEngine(events)).post("/api/chat", json={"message": "hi"})
    assert parse_sse(resp.text)[-1][1]["cap_reached"] is True
    row = usage_rows()[0]
    assert row["cap_reached"] == 1 and row["num_turns"] == 7


def test_follow_up_maps_conversation_to_session():
    engine = FakeEngine()
    client = use(engine)
    first = parse_sse(client.post("/api/chat", json={"message": "one"}).text)[-1][1]
    conv = first["conversation_id"]
    client.post("/api/chat", json={"message": "two", "conversation_id": conv})
    assert engine.requests[0].resume_session_id is None
    assert engine.requests[1].resume_session_id == "sess-1"
    # An id the server hasn't seen starts fresh and is remembered afterwards.
    client.post("/api/chat", json={"message": "x", "conversation_id": "mine-1"})
    assert engine.requests[2].resume_session_id is None
    client.post("/api/chat", json={"message": "y", "conversation_id": "mine-1"})
    assert engine.requests[3].resume_session_id == "sess-1"


def test_usage_log_row_has_counts_and_no_text():
    use(FakeEngine()).post("/api/chat", json={"message": SECRET, "context": [
        {"label": "private label", "values": {"a": 1}}]})
    row = usage_rows()[0]
    assert row["model"] == "opus" and row["num_turns"] == 2 and row["tool_count"] == 1
    assert json.loads(row["tools"]) == ["get_day"]
    assert row["cost_usd"] == 0.05 and row["input_tokens"] == 10 and row["output_tokens"] == 20
    assert row["rate_limit_5h"] == 0.4 and row["rate_limit_7d"] == 0.1
    assert row["duration_ms"] is not None and row["terminal_reason"] == "completed"
    # Nothing the user wrote or the coach answered is anywhere in the database.
    dump = "\n".join(
        str(v) for table in ("chat_usage", "chat_conversations")
        for r in _all(table) for v in r
    )
    for text in (SECRET, ANSWER, "private label", "Hello"):
        assert text not in dump


def _all(table: str):
    with db_session.get_connection() as conn:
        return conn.execute(f"SELECT * FROM {table}").fetchall()


def test_usage_endpoint():
    client = use(FakeEngine())
    client.post("/api/chat", json={"message": "a"})
    client.post("/api/chat", json={"message": "b", "model": "sonnet"})
    body = client.get("/api/chat/usage", params={"days": 14}).json()
    assert body["days"] == 14 and len(body["daily"]) == 14
    assert [e["model"] for e in body["entries"]] == ["sonnet", "opus"]
    assert "message" not in body["entries"][0]
    today = body["daily"][-1]
    assert today["chats"] == 2 and today["turns"] == 4 and today["tool_calls"] == 2
    assert client.get("/api/chat/usage", params={"days": 0}).status_code == 422


def test_usage_endpoint_works_while_disabled(monkeypatch):
    monkeypatch.setattr(settings, "coach_enabled", False)
    assert TestClient(app).get("/api/chat/usage").json()["entries"] == []


def test_coach_timing_line_lands_in_the_log_file_without_the_text():
    """RL-08: one timing line per message; the question and the answer never reach the log."""
    import logging

    from app.logging_setup import setup_logging

    path = setup_logging("backend")
    use(FakeEngine()).post("/api/chat", json={"message": SECRET})
    for h in logging.getLogger("app").handlers:
        h.flush()
    text = path.read_text()
    assert "coach chat answered in" in text and "(opus, 2 turns, 1 tool)" in text
    assert SECRET not in text and ANSWER not in text
