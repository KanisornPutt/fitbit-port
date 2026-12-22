"""Server-owned chat runs (backlog 31, RB-09): leaving never stops an answer, a watcher
can re-attach mid-answer, only Stop (or shutdown) stops it. Fake engine, no Claude calls."""

import asyncio

import httpx
import pytest

from app.api.chat import get_engine
from app.chat import history, runs, service
from app.chat.engine import ChatRequest
from app.config import settings
from app.main import app
from tests.test_chat_api import ANSWER, SECRET, FakeEngine, parse_sse, usage_rows


@pytest.fixture(autouse=True)
def _reset(tmp_db, monkeypatch):
    service._active = 0
    runs._runs.clear()
    monkeypatch.setattr(settings, "coach_enabled", True)
    yield
    app.dependency_overrides.clear()
    runs._runs.clear()


def client(engine: FakeEngine) -> httpx.AsyncClient:
    app.dependency_overrides[get_engine] = lambda: engine
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")


async def drain(run: runs.ChatRun, after: int = 0) -> str:
    return "".join([f async for f in runs.watch(run, after)])


async def until(cond, timeout=2.0):
    async with asyncio.timeout(timeout):
        while not cond():
            await asyncio.sleep(0.005)


async def test_leaving_the_stream_does_not_stop_the_run():
    gate = asyncio.Event()
    engine = FakeEngine(block=gate)
    run = runs.start(engine, ChatRequest(message=SECRET), "conv-leave")
    watcher = runs.watch(run)
    await asyncio.sleep(0.02)
    await watcher.aclose()  # the browser left (New chat, reload, closed tab)
    gate.set()
    await until(lambda: run.done)
    names = [n for n, _ in parse_sse("".join(run.frames))]
    assert names[-1] == "done"
    msgs = history.get_conversation("conv-leave")["messages"]
    assert msgs[1]["text"] == "Hello " + ANSWER and "aborted" not in msgs[1]
    assert usage_rows()[0]["aborted"] == 0


async def test_reattach_mid_answer_gets_every_frame_once():
    gate = asyncio.Event()
    engine = FakeEngine(block=gate)
    run = runs.start(engine, ChatRequest(message="hi"), "conv-re")
    first = runs.watch(run)
    gate.set()
    got = [await anext(first)]
    await first.aclose()
    rest = await drain(run, after=len(got))
    full = got[0] + rest
    assert full == "".join(run.frames)
    assert [n for n, _ in parse_sse(full)] == ["tool", "token", "token", "done"]


async def test_stop_ends_the_run_and_keeps_the_partial_answer():
    gate = asyncio.Event()
    engine = FakeEngine(events=FakeEngine.default_events(), block=None)
    engine.events = engine.events[:2] + [None]  # tool, "Hello ", then hang

    async def hang_run(request):
        engine.requests.append(request)
        try:
            for ev in engine.events:
                if ev is None:
                    await gate.wait()
                else:
                    yield ev
        finally:
            engine.closed = True

    engine.run = hang_run
    run = runs.start(engine, ChatRequest(message="a question"), "conv-stop")
    await until(lambda: len(run.frames) >= 2)
    await runs.stop(run)
    assert run.done and engine.closed
    msgs = history.get_conversation("conv-stop")["messages"]
    assert msgs[1]["text"] == "Hello " and msgs[1]["aborted"] is True
    assert usage_rows()[0]["aborted"] == 1


async def test_stop_before_the_task_starts_still_ends_the_run():
    run = runs.start(FakeEngine(), ChatRequest(message="hi"), "conv-early")
    await runs.stop(run)
    assert run.done
    assert await drain(run) == ""


async def test_one_answer_at_a_time_per_chat():
    gate = asyncio.Event()
    runs.start(FakeEngine(block=gate), ChatRequest(message="hi"), "conv-one")
    with pytest.raises(runs.RunInProgressError):
        runs.start(FakeEngine(), ChatRequest(message="again"), "conv-one")
    gate.set()


async def test_limit_of_two_counts_runs_nobody_watches():
    gate = asyncio.Event()
    a = runs.start(FakeEngine(block=gate), ChatRequest(message="a"), "conv-a")
    b = runs.start(FakeEngine(block=gate), ChatRequest(message="b"), "conv-b")
    await until(lambda: service.active_runs() == 2)
    c = runs.start(FakeEngine(), ChatRequest(message="c"), "conv-c")
    text = await drain(c)
    assert parse_sse(text)[0] == ("error", {"code": "busy", "message": parse_sse(text)[0][1]["message"]})
    gate.set()
    await until(lambda: a.done and b.done)


async def test_shutdown_saves_running_answers_as_stopped():
    gate = asyncio.Event()
    run = runs.start(FakeEngine(block=gate), ChatRequest(message="hi"), "conv-down")
    await until(lambda: service.active_runs() == 1)
    await runs.stop_all()
    assert run.done
    msgs = history.get_conversation("conv-down")["messages"]
    assert msgs[-1]["role"] == "assistant" and msgs[-1]["aborted"] is True


async def test_api_headers_running_flags_reattach_and_stop():
    gate = asyncio.Event()
    engine = FakeEngine(block=gate)
    async with client(engine) as c:
        run = runs.start(engine, ChatRequest(message=SECRET), "conv-api")
        await until(lambda: service.active_runs() == 1)
        listed = (await c.get("/api/chat/conversations")).json()["conversations"]
        assert listed[0]["id"] == "conv-api" and listed[0]["running"] is True
        assert (await c.get("/api/chat/conversations/conv-api")).json()["running"] is True
        busy = await c.post("/api/chat", json={"message": "again", "conversation_id": "conv-api"})
        assert busy.status_code == 409
        assert (await c.post("/api/chat/conversations/conv-api/stop")).status_code == 204
        assert run.done
        assert (await c.get("/api/chat/conversations/conv-api")).json()["running"] is False
        # A finished run can still be read for a while (watcher arriving as it ends).
        resp = await c.get("/api/chat/conversations/conv-api/run")
        assert resp.status_code == 200 and resp.headers["x-run-id"] == run.run_id
        assert (await c.get("/api/chat/conversations/nope/run")).status_code == 404
        # The POST stream itself names the conversation and run.
        gate.set()
        new = await c.post("/api/chat", json={"message": "hi", "conversation_id": "conv-new"})
        assert new.headers["x-conversation-id"] == "conv-new" and new.headers["x-run-id"]


async def test_delete_stops_the_run_first():
    gate = asyncio.Event()
    engine = FakeEngine(block=gate)
    async with client(engine) as c:
        run = runs.start(engine, ChatRequest(message="hi"), "conv-del")
        await until(lambda: service.active_runs() == 1)
        assert (await c.delete("/api/chat/conversations/conv-del")).status_code == 204
        assert run.done and history.get_conversation("conv-del") is None
    gate.set()


async def test_deleted_chat_text_is_not_readable_through_run():
    engine = FakeEngine()
    async with client(engine) as c:
        run = runs.start(engine, ChatRequest(message=SECRET), "conv-gone")
        await until(lambda: run.done)
        assert (await c.get("/api/chat/conversations/conv-gone/run")).status_code == 200
        assert (await c.delete("/api/chat/conversations/conv-gone")).status_code == 204
        assert (await c.get("/api/chat/conversations/conv-gone/run")).status_code == 404
        assert run.frames == []


async def test_delete_all_forgets_finished_and_running_answers():
    gate = asyncio.Event()
    engine = FakeEngine(block=gate)
    async with client(engine) as c:
        done = runs.start(FakeEngine(), ChatRequest(message=SECRET), "conv-x")
        await until(lambda: done.done)
        live = runs.start(engine, ChatRequest(message="hi"), "conv-y")
        await until(lambda: service.active_runs() == 1)
        assert (await c.delete("/api/chat/conversations")).status_code == 204
        assert runs._runs == {} and done.frames == [] and live.done
    gate.set()


async def test_maintenance_pause_stops_and_forgets_answers():
    from app import maintenance

    gate = asyncio.Event()
    run = runs.start(FakeEngine(block=gate), ChatRequest(message=SECRET), "conv-wipe")
    await until(lambda: service.active_runs() == 1)
    async with maintenance.paused("test"):
        assert run.done and runs._runs == {} and run.frames == []
    gate.set()


async def test_maintenance_pause_stops_coach_notes_being_written(monkeypatch):
    from app import maintenance
    from app.chat import digest, page_notes, weekly

    async def forever():
        await asyncio.Event().wait()

    note = asyncio.create_task(forever())
    review = asyncio.create_task(forever())
    monkeypatch.setitem(page_notes._inflight, "vitals", note)
    monkeypatch.setattr(weekly, "_task", review)
    monkeypatch.setattr(digest, "_task", None)
    async with maintenance.paused("test"):
        assert note.cancelled() and review.cancelled()
