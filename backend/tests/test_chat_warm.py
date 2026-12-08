"""Warm coach pool (R8-05) with a fake client: nothing is spawned, Claude is never called."""

import asyncio

import pytest
from claude_agent_sdk import ResultMessage, StreamEvent, ToolPermissionContext

from app.chat import claude_code as cc
from app.chat import warm
from app.chat.engine import ChatRequest, DoneEvent, ErrorEvent, TokenEvent
from app.config import settings


class FakeClient:
    instances: list["FakeClient"] = []

    def __init__(self, options):
        self.options = options
        self.connected = self.closed = False
        self.prompts: list[str] = []
        self.script: list[list] = []
        FakeClient.instances.append(self)

    async def connect(self):
        self.connected = True

    async def disconnect(self):
        self.closed = True

    async def query(self, prompt):
        self.prompts.append(prompt)

    async def receive_response(self):
        for m in self.script.pop(0):
            yield m


@pytest.fixture(autouse=True)
def _pool(monkeypatch, tmp_path, tmp_db):
    FakeClient.instances = []
    monkeypatch.setenv("XDG_CACHE_HOME", str(tmp_path / "cache"))
    monkeypatch.setattr(cc, "_find_claude", lambda: "/usr/bin/claude")
    p = warm.WarmPool(FakeClient)
    monkeypatch.setattr(warm, "pool", p)
    monkeypatch.setattr(settings, "coach_warm_enabled", True)
    monkeypatch.setattr(settings, "coach_warm_max", 2)
    monkeypatch.setattr(settings, "coach_warm_idle_s", 300)
    return p


def opts(entry):
    return {"entry": entry}


async def test_reuse_when_fingerprint_matches(_pool):
    a = await _pool.checkout("c1", ("m", "d"), opts)
    _pool.release(a)
    b = await _pool.checkout("c1", ("m", "d"), opts)
    assert b is a and len(FakeClient.instances) == 1


async def test_fingerprint_mismatch_reopens(_pool):
    a = await _pool.checkout("c1", ("opus", "d"), opts)
    _pool.release(a)
    b = await _pool.checkout("c1", ("sonnet", "d"), opts)
    assert b is not a and a.client is None and FakeClient.instances[0].closed
    assert len(FakeClient.instances) == 2 and len(_pool) == 1


async def test_other_stored_session_reopens(_pool):
    a = await _pool.checkout("c1", ("m",), opts, None)
    a.session_id = "s1"
    _pool.release(a)
    b = await _pool.checkout("c1", ("m",), opts, "s2")
    assert b is not a


async def test_busy_entry_is_not_shared(_pool):
    await _pool.checkout("c1", ("m",), opts)
    assert await _pool.checkout("c1", ("m",), opts) is None


async def test_idle_expiry(_pool, monkeypatch):
    a = await _pool.checkout("c1", ("m",), opts)
    _pool.release(a)
    assert await _pool.sweep(now=a.last_used + 299) == 0
    assert await _pool.sweep(now=a.last_used + 301) == 1
    assert len(_pool) == 0 and FakeClient.instances[0].closed


async def test_busy_entry_is_never_swept(_pool):
    a = await _pool.checkout("c1", ("m",), opts)
    assert await _pool.sweep(now=a.last_used + 10_000) == 0


async def test_lru_eviction_skips_busy(_pool):
    a = await _pool.checkout("a", ("m",), opts)
    b = await _pool.checkout("b", ("m",), opts)
    _pool.release(b)  # a stays busy and is older: only b may be evicted
    c = await _pool.checkout("c", ("m",), opts)
    assert c is not None and _pool.get("b") is None and _pool.get("a") is a
    assert await _pool.checkout("d", ("m",), opts) is None  # a and c busy: no room


async def test_lru_evicts_least_recently_used(_pool):
    a = await _pool.checkout("a", ("m",), opts)
    b = await _pool.checkout("b", ("m",), opts)
    _pool.release(a)
    _pool.release(b)
    a.last_used, b.last_used = 1.0, 2.0
    await _pool.checkout("c", ("m",), opts)
    assert _pool.get("a") is None and _pool.get("b") is b


async def test_connect_failure_leaves_nothing(_pool, monkeypatch):
    async def boom(self):
        raise RuntimeError("no")

    monkeypatch.setattr(FakeClient, "connect", boom)
    with pytest.raises(RuntimeError):
        await _pool.checkout("c1", ("m",), opts)
    assert len(_pool) == 0


async def test_close_all(_pool):
    a = await _pool.checkout("a", ("m",), opts)
    _pool.release(a)
    await _pool.checkout("b", ("m",), opts)
    await _pool.close_all()
    assert len(_pool) == 0 and all(c.closed for c in FakeClient.instances)


# --- engine on a warm client --------------------------------------------------------


def result(session="s1", cost=0.01, **kw):
    base = dict(subtype="success", duration_ms=10, duration_api_ms=8, is_error=False,
                num_turns=1, session_id=session, total_cost_usd=cost,
                usage={"input_tokens": 3, "output_tokens": 5}, result="ok")
    base.update(kw)
    return ResultMessage(**base)


def delta(text):
    return StreamEvent("u", "s", {"type": "content_block_delta",
                                  "delta": {"type": "text_delta", "text": text}})


async def ask(text="hi", conv="c1", sid=None, **kw):
    warm.current_conversation.set(conv)
    req = ChatRequest(message=text, model="sonnet", resume_session_id=sid, **kw)
    return [e async for e in cc.ClaudeCodeEngine().run(req)]


def prime(monkeypatch, *passes):
    """Every client created from now on plays `passes` (one list of messages each message)."""
    orig = FakeClient.__init__

    def init(self, options):
        orig(self, options)
        self.script = [list(p) for p in passes]

    monkeypatch.setattr(FakeClient, "__init__", init)


async def test_follow_up_reuses_client_and_logs_cost_delta(monkeypatch, _pool):
    prime(monkeypatch, [delta("a"), result(cost=0.02)], [delta("b"), result(cost=0.035)])
    first = await ask("one")
    second = await ask("two", sid="s1")
    assert len(FakeClient.instances) == 1
    assert FakeClient.instances[0].prompts == ["one", "two"]
    assert isinstance(first[-1], DoneEvent) and isinstance(second[-1], DoneEvent)
    assert first[-1].stats.cost_usd == pytest.approx(0.02)
    assert second[-1].stats.cost_usd == pytest.approx(0.015)  # cumulative 0.035 - 0.02
    assert second[-1].stats.input_tokens == 3  # tokens are per message already
    assert _pool.get("c1").busy is False


async def test_first_open_resumes_the_stored_session(monkeypatch):
    prime(monkeypatch, [result()])
    await ask(sid="stored")
    assert FakeClient.instances[0].options.resume == "stored"


async def test_error_result_discards_the_client(monkeypatch, _pool):
    prime(monkeypatch, [result(is_error=True, result="boom")])
    events = await ask()
    assert isinstance(events[-1], ErrorEvent)
    assert len(_pool) == 0 and FakeClient.instances[0].closed


async def test_exception_discards_the_client(monkeypatch, _pool):
    prime(monkeypatch)  # empty script: receive_response raises IndexError
    events = await ask()
    assert isinstance(events[-1], ErrorEvent) and events[-1].code == "engine_error"
    assert len(_pool) == 0 and FakeClient.instances[0].closed


async def test_leaving_mid_answer_discards_the_client(monkeypatch, _pool):
    prime(monkeypatch, [delta("a"), delta("b"), result()])
    warm.current_conversation.set("c1")
    gen = cc.ClaudeCodeEngine().run(ChatRequest(message="hi", model="sonnet"))
    assert isinstance(await gen.__anext__(), TokenEvent)
    await gen.aclose()
    assert len(_pool) == 0 and FakeClient.instances[0].closed


async def test_cancellation_discards_the_client(monkeypatch, _pool):
    gate = asyncio.Event()

    async def slow(self):
        yield delta("a")
        await gate.wait()

    monkeypatch.setattr(FakeClient, "receive_response", slow)

    async def go():
        await ask()

    t = asyncio.create_task(go())
    for _ in range(20):
        await asyncio.sleep(0)
    t.cancel()
    with pytest.raises(asyncio.CancelledError):
        await t
    assert len(_pool) == 0 and FakeClient.instances[0].closed


async def test_turn_cap_runs_force_answer_one_shot_then_closes_warm(monkeypatch, _pool):
    prime(monkeypatch, [result(subtype="error_max_turns", is_error=True)])
    calls = []

    async def fake_query(*, prompt, options):
        calls.append((prompt, options))
        yield delta("Final.")
        yield result(session="s2")

    monkeypatch.setattr(cc, "query", fake_query)
    events = await ask()
    assert isinstance(events[-1], DoneEvent) and events[-1].cap_reached
    assert calls[0][0] == cc.FORCE_ANSWER_PROMPT and calls[0][1].tools == []
    assert calls[0][1].resume == "s1"
    assert len(_pool) == 0 and FakeClient.instances[0].closed


async def test_warm_disabled_uses_the_one_shot_path(monkeypatch, _pool):
    monkeypatch.setattr(settings, "coach_warm_enabled", False)
    calls = []

    async def fake_query(*, prompt, options):
        calls.append(prompt)
        yield result()

    monkeypatch.setattr(cc, "query", fake_query)
    await ask()
    assert calls == ["hi"] and FakeClient.instances == [] and len(_pool) == 0


async def test_no_conversation_uses_the_one_shot_path(monkeypatch, _pool):
    async def fake_query(*, prompt, options):
        yield result()

    monkeypatch.setattr(cc, "query", fake_query)
    warm.current_conversation.set(None)
    await cc.ClaudeCodeEngine().run(ChatRequest(message="hi")).__anext__()
    assert FakeClient.instances == []


async def test_busy_client_falls_back_to_one_shot(monkeypatch, _pool):
    await _pool.checkout("c1", cc.warm_fingerprint(ChatRequest(message="x", model="sonnet")), opts)
    calls = []

    async def fake_query(*, prompt, options):
        calls.append(prompt)
        yield result()

    monkeypatch.setattr(cc, "query", fake_query)
    await ask()
    assert calls == ["hi"]


async def test_callback_sees_the_current_run_and_still_denies(monkeypatch, _pool):
    seen = {}
    ctx = lambda i: ToolPermissionContext(tool_use_id=i, signal=None, suggestions=[])  # noqa: E731

    async def receive(self):
        cb = self.options.can_use_tool
        r = await cb("mcp__fitbit-port__set_goal", {"metric": "steps"}, ctx(f"t-{len(self.prompts)}"))
        seen[len(self.prompts)] = r
        yield result()

    monkeypatch.setattr(FakeClient, "receive_response", receive)
    first = await ask("one")
    second = await ask("two", sid="s1")
    for events, n in ((first, 1), (second, 2)):
        # each message got its own proposal, from ITS run, and the write was denied
        assert [type(e).__name__ for e in events].count("ConfirmEvent") == 1
        assert seen[n].message == cc.WAITING_MESSAGE
    assert len(FakeClient.instances) == 1


async def test_callback_outside_a_message_denies(_pool):
    entry = await _pool.checkout(
        "c1", ("m",), lambda e: None
    )
    # holder cleared on release: nothing to record a proposal on
    assert entry.holder.run is None
