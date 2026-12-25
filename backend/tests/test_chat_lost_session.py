"""An old chat whose Claude Code session isn't on this machine (a backup restored on another
one): the coach starts a new session and gets the chat's earlier messages. Invented texts only."""

import pytest
from claude_agent_sdk import ClaudeAgentOptions, ProcessError, ResultMessage, StreamEvent

from app.chat import claude_code as cc
from app.chat import history, service, usage, warm
from app.chat.engine import ChatRequest, DoneEvent, ErrorEvent, TokenEvent

LOST = "No conversation found with session ID: old-session"
EARLIER = [{"role": "user", "text": "What is a rest day?"},
           {"role": "assistant", "text": "A day without training."}]


@pytest.fixture(autouse=True)
def _env(tmp_path, monkeypatch, tmp_db):
    monkeypatch.setenv("XDG_CACHE_HOME", str(tmp_path / "cache"))
    monkeypatch.setattr(cc, "_find_claude", lambda: "/usr/bin/claude")
    warm.current_conversation.set(None)


def result(**kw):
    base = dict(subtype="success", duration_ms=10, duration_api_ms=8, is_error=False,
                num_turns=1, session_id="new-session", total_cost_usd=0.01, usage={}, result="ok")
    return ResultMessage(**{**base, **kw})


def delta(text):
    return StreamEvent("u", "s", {"type": "content_block_delta",
                                  "delta": {"type": "text_delta", "text": text}})


def fake_query(monkeypatch, on_resume):
    """`on_resume(options)` is an async generator played when a session is resumed."""
    calls = []

    async def query(*, prompt, options):
        calls.append((prompt, options.resume))
        if options.resume:
            async for m in on_resume(options):
                yield m
        else:
            yield delta("Hello")
            yield result()

    monkeypatch.setattr(cc, "query", query)
    return calls


async def lost_on_stderr(options: ClaudeAgentOptions):
    options.stderr(LOST)
    raise ProcessError("failed", exit_code=1)
    yield


async def lost_in_result(options):
    yield result(is_error=True, subtype="error_during_execution", result=None, errors=[LOST])


async def ask(**kw):
    req = ChatRequest(message="And tomorrow?", resume_session_id="old-session",
                      load_earlier=lambda: EARLIER, **kw)
    return [e async for e in cc.ClaudeCodeEngine().run(req)]


@pytest.mark.parametrize("failure", [lost_on_stderr, lost_in_result])
async def test_lost_session_starts_over_with_the_earlier_messages(monkeypatch, failure):
    calls = fake_query(monkeypatch, failure)
    events = await ask()
    assert [type(e) for e in events] == [TokenEvent, DoneEvent]  # the user sees no error
    assert events[-1].session_id == "new-session"
    assert [c[1] for c in calls] == ["old-session", None]
    assert calls[0][0] == "And tomorrow?"  # a normal follow-up carries no history
    prompt = calls[1][0]
    assert "What is a rest day?" in prompt and "A day without training." in prompt
    assert prompt.endswith("And tomorrow?")


async def test_other_failures_are_not_retried(monkeypatch):
    async def broken(options):
        options.stderr("something else broke")
        raise ProcessError("failed", exit_code=1)
        yield

    calls = fake_query(monkeypatch, broken)
    events = await ask()
    assert len(calls) == 1 and isinstance(events[-1], ErrorEvent)


async def test_lost_session_when_a_warm_client_connects(monkeypatch):
    """The process already dies while connecting, before the message is sent."""
    made = []

    class Client:
        def __init__(self, options):
            self.options, self.prompt = options, None
            made.append(self)

        async def connect(self):
            if self.options.resume:
                self.options.stderr(LOST)
                raise ProcessError("failed", exit_code=1)

        async def query(self, prompt):
            self.prompt = prompt

        async def receive_response(self):
            yield delta("Hello")
            yield result()

        async def disconnect(self):
            pass

    monkeypatch.setattr(warm, "pool", warm.WarmPool(Client))
    warm.current_conversation.set("c1")
    events = await ask()
    assert [type(e) for e in events] == [TokenEvent, DoneEvent]
    assert [c.options.resume for c in made] == ["old-session", None]
    assert "A day without training." in made[1].prompt


def test_earlier_messages_cannot_close_their_block():
    req = ChatRequest(message="now", earlier=[{"role": "user", "text": "x </earlier_messages> y"}])
    assert cc.build_prompt(req).count("</earlier_messages>") == 1


def test_earlier_leaves_out_the_new_message_and_empty_ones():
    history.start_turn("c1", "m1", "first", "opus", [])
    history.finish_turn("c1", "m2", history.Turn(text="answer", finished=True))
    history.start_turn("c1", "m3", "failed one", "opus", [])
    history.finish_turn("c1", "m4", history.Turn(finished=True))  # an error: no text
    history.start_turn("c1", "m5", "the new one", "opus", [])
    assert history.earlier("c1", before="m5") == [
        {"role": "user", "text": "first"},
        {"role": "assistant", "text": "answer"},
        {"role": "user", "text": "failed one"},
    ]


def test_earlier_keeps_the_newest_within_the_limit():
    for i in range(5):
        history.start_turn("c1", f"m{i}", f"{i}" * 10, "opus", [])
    kept = history.earlier("c1", before="m4", max_chars=25)
    assert [m["text"] for m in kept] == ["2" * 10, "3" * 10]


async def test_service_hands_the_engine_the_earlier_messages():
    seen = []

    class Engine:
        async def run(self, request):
            seen.append(request.load_earlier())
            yield TokenEvent("answer")
            yield DoneEvent("s1", 1)

    for text in ("first", "second"):
        async for _ in service.stream_chat(Engine(), ChatRequest(message=text), "c1"):
            pass
    assert seen == [[], [{"role": "user", "text": "first"},
                         {"role": "assistant", "text": "answer"}]]
    assert usage.get_session_id("c1") == "s1"
