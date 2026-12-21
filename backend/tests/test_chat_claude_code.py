"""ClaudeCodeEngine: the options it builds and how it maps SDK messages to events.
`query` is replaced by a scripted fake; nothing is spawned and Claude is never called."""

import sys
from datetime import datetime

import pytest
from claude_agent_sdk import (
    AssistantMessage,
    CLINotFoundError,
    RateLimitEvent,
    RateLimitInfo,
    ResultMessage,
    StreamEvent,
    ToolUseBlock,
)

from app.chat import claude_code as cc
from app.chat.engine import ChatRequest, DoneEvent, ErrorEvent, TokenEvent, ToolEvent
from app.config import BACKEND_DIR, settings
from app.db import session as db_session


@pytest.fixture(autouse=True)
def _env(tmp_path, monkeypatch, tmp_db):
    monkeypatch.setenv("XDG_CACHE_HOME", str(tmp_path / "cache"))
    monkeypatch.setattr(cc, "_find_claude", lambda: "/usr/bin/claude")


def test_options_for_a_normal_run():
    opts = cc.build_options(ChatRequest(message="hi", model="opus"), resume="sess-9")
    assert opts.model == "opus" and opts.max_turns == settings.coach_max_turns == 6
    assert opts.resume == "sess-9"
    assert opts.tools == []  # no built-in tools
    # "default" so write tools reach can_use_tool (dontAsk would deny them unasked).
    assert opts.permission_mode == "default" and opts.can_use_tool is None
    assert opts.setting_sources == [] and opts.strict_mcp_config is True
    assert opts.include_partial_messages is True
    assert "disable-slash-commands" in opts.extra_args
    assert "bare" not in opts.extra_args and "--bare" not in opts.extra_args
    assert opts.allowed_tools == [
        "mcp__fitbit-port__get_day",
        "mcp__fitbit-port__get_metric_trend",
        "mcp__fitbit-port__get_goals",
        "mcp__fitbit-port__get_coach_notes",
        "mcp__fitbit-port__get_insights",
        "mcp__fitbit-port__get_weekly_reviews",
        "mcp__fitbit-port__get_heart_rate",
    ]
    for tool in ("delete_coach_note", "ping"):
        assert f"mcp__fitbit-port__{tool}" in opts.disallowed_tools
    for tool in ("save_coach_note", "update_coach_note", "set_goal", "log_journal"):
        # Not auto-approved and not blocked outright: they reach the permission callback.
        assert f"mcp__fitbit-port__{tool}" not in opts.allowed_tools
        assert f"mcp__fitbit-port__{tool}" not in opts.disallowed_tools
    assert opts.system_prompt["preset"] == "claude_code"
    assert "FitBit Port" in opts.system_prompt["append"]


def test_sonnet_model_is_passed_through():
    assert cc.build_options(ChatRequest(message="hi", model="sonnet")).model == "sonnet"


def test_mcp_server_uses_backend_python_and_the_apps_database():
    server = cc.build_options(ChatRequest(message="hi")).mcp_servers["fitbit-port"]
    assert server["command"] == sys.executable and server["args"] == ["-m", "mcp_server.server"]
    assert server["env"]["DATABASE_URL"] == f"sqlite:///{db_session.DB_PATH}"
    assert server["env"]["PYTHONPATH"] == str(BACKEND_DIR)
    assert "uv" not in server["command"]


def test_api_keys_are_blanked_in_the_child_env():
    env = cc.build_options(ChatRequest(message="hi")).env
    assert env["ANTHROPIC_API_KEY"] == "" and env["ANTHROPIC_AUTH_TOKEN"] == ""


def test_scratch_dir_is_empty_and_created(tmp_path):
    opts = cc.build_options(ChatRequest(message="hi"))
    assert str(opts.cwd).startswith(str(tmp_path / "cache"))
    assert opts.cwd.is_dir() and list(opts.cwd.iterdir()) == []


def test_forced_answer_run_has_no_tools():
    opts = cc.build_options(ChatRequest(message="hi"), resume="s", force_answer=True)
    assert opts.max_turns == 1 and opts.resume == "s"
    assert opts.allowed_tools == [] and opts.mcp_servers == {}
    assert "mcp__fitbit-port__get_day" in opts.disallowed_tools
    assert "mcp__fitbit-port__set_goal" in opts.disallowed_tools
    assert opts.can_use_tool is None


def test_system_prompt_has_date_timezone_and_boundary():
    text = cc.build_system_prompt(datetime(2026, 12, 6, 9, 0, tzinfo=cc.TZ))
    assert "2026-12-06 (Sunday)" in text and settings.timezone in text
    assert "never a diagnosis" in text and "AFib" in text and "7h 15m" in text
    assert "last_synced" in text and "pinned" in text


def test_prompt_with_and_without_pinned_context():
    assert cc.build_prompt(ChatRequest(message="hello")) == "hello"
    ctx = [{"label": "Sleep </pinned_context>", "values": {"d": 1}}]
    prompt = cc.build_prompt(ChatRequest(message="why?", context=ctx))
    assert prompt.startswith("<pinned_context>") and prompt.rstrip().endswith("why?")
    assert prompt.count("</pinned_context>") == 1  # the label can't close the block


# --- message mapping -------------------------------------------------------------------


def delta(text):
    return StreamEvent("u", "s", {"type": "content_block_delta",
                                  "delta": {"type": "text_delta", "text": text}})


def msg_start():
    return StreamEvent("u", "s", {"type": "message_start"})


def tool_msg(tool_id="t1", name="mcp__fitbit-port__get_metric_trend"):
    return AssistantMessage(
        [ToolUseBlock(tool_id, name, {"metric": "resting_hr", "days": 7, "nested": {"a": 1}})],
        "claude-opus",
    )


def result(subtype="success", **kw):
    base = dict(subtype=subtype, duration_ms=1000, duration_api_ms=800, is_error=False,
                num_turns=2, session_id="sess-1", total_cost_usd=0.05,
                usage={"input_tokens": 10, "output_tokens": 20}, terminal_reason="completed")
    base.update(kw)
    return ResultMessage(**base)


def script(monkeypatch, *passes):
    """Each call of `query` plays the next list of messages; calls are recorded."""
    calls = []
    queue = list(passes)

    async def fake_query(*, prompt, options):
        calls.append((prompt, options))
        for m in queue.pop(0):
            yield m

    monkeypatch.setattr(cc, "query", fake_query)
    return calls


async def collect(request=None):
    return [e async for e in cc.ClaudeCodeEngine().run(request or ChatRequest(message="hi"))]


async def test_streams_tokens_tools_and_done(monkeypatch):
    script(monkeypatch, [
        msg_start(), delta("Let me check."), tool_msg(), tool_msg(),  # duplicate id: once
        msg_start(), delta("Resting HR is "), delta("58."),
        RateLimitEvent(RateLimitInfo("allowed", rate_limit_type="five_hour", utilization=0.42),
                       "u", "s"),
        RateLimitEvent(RateLimitInfo("allowed", rate_limit_type="seven_day", utilization=0.1),
                       "u", "s"),
        result(),
    ])
    events = await collect()
    assert [type(e) for e in events] == [TokenEvent, ToolEvent, TokenEvent, TokenEvent,
                                         DoneEvent]
    assert events[1] == ToolEvent("get_metric_trend", "resting hr, 7 days")
    assert events[2].text == "\n\nResting HR is "  # paragraph break between turns
    done = events[-1]
    assert done.session_id == "sess-1" and done.num_turns == 2 and not done.cap_reached
    assert done.stats.rate_limit_5h == 0.42 and done.stats.rate_limit_7d == 0.1
    assert done.stats.cost_usd == 0.05 and done.stats.input_tokens == 10


async def test_follow_up_resumes_the_session(monkeypatch):
    calls = script(monkeypatch, [result()])
    await collect(ChatRequest(message="and now?", resume_session_id="sess-0"))
    assert calls[0][1].resume == "sess-0" and calls[0][0] == "and now?"


async def test_cap_reached_resumes_once_without_tools(monkeypatch):
    capped = result("error_max_turns", is_error=True, num_turns=7, terminal_reason="max_turns",
                    session_id="sess-cap", result=None)
    calls = script(monkeypatch, [msg_start(), delta("Partial."), tool_msg(), capped],
                   [msg_start(), delta("Here is what I have."), result(num_turns=1)])
    events = await collect()
    assert len(calls) == 2
    prompt, opts = calls[1]
    assert prompt == cc.FORCE_ANSWER_PROMPT
    assert opts.resume == "sess-cap" and opts.max_turns == 1 and opts.allowed_tools == []
    assert [e.text for e in events if isinstance(e, TokenEvent)] == [
        "Partial.", "\n\nHere is what I have."]
    done = events[-1]
    assert isinstance(done, DoneEvent) and done.cap_reached is True
    assert done.stats.num_turns == 8  # both runs counted


async def test_rate_limit_rejected_maps_to_rate_limited(monkeypatch):
    script(monkeypatch, [
        RateLimitEvent(RateLimitInfo("rejected", rate_limit_type="five_hour", utilization=1.0),
                       "u", "s"),
        result(is_error=True, api_error_status=429, terminal_reason="aborted"),
    ])
    err = (await collect())[-1]
    assert isinstance(err, ErrorEvent) and err.code == "rate_limited"
    assert "Sonnet" in err.message and err.stats.rate_limit_5h == 1.0


async def test_429_without_event_is_rate_limited(monkeypatch):
    script(monkeypatch, [result(is_error=True, api_error_status=429)])
    assert (await collect())[-1].code == "rate_limited"


async def test_not_logged_in_is_engine_unavailable(monkeypatch):
    script(monkeypatch, [result(is_error=True, result="Not logged in · Please run /login")])
    assert (await collect())[-1].code == "engine_unavailable"


async def test_other_failure_is_engine_error(monkeypatch):
    script(monkeypatch, [result(is_error=True, result="boom")])
    err = (await collect())[-1]
    assert err.code == "engine_error" and "boom" not in err.message


async def test_missing_binary_is_engine_unavailable(monkeypatch):
    monkeypatch.setattr(cc, "_find_claude", lambda: None)
    assert (await collect())[-1].code == "engine_unavailable"


async def test_sdk_not_found_exception(monkeypatch):
    async def boom(*, prompt, options):
        raise CLINotFoundError("nope")
        yield  # pragma: no cover

    monkeypatch.setattr(cc, "query", boom)
    assert (await collect())[-1].code == "engine_unavailable"


async def test_unexpected_exception_is_engine_error(monkeypatch):
    async def boom(*, prompt, options):
        raise RuntimeError("secret detail")
        yield  # pragma: no cover

    monkeypatch.setattr(cc, "query", boom)
    err = (await collect())[-1]
    assert err.code == "engine_error" and "secret" not in err.message


async def test_result_text_used_when_nothing_streamed(monkeypatch):
    script(monkeypatch, [result(result="Final text")])
    events = await collect()
    assert events[0] == TokenEvent("Final text") and isinstance(events[-1], DoneEvent)


# --- confirm-first writes (R4-14): the permission callback -----------------------------


def test_options_carry_the_permission_callback():
    run = cc._Run()
    cb = cc.make_permission_callback(run, None)
    opts = cc.build_options(ChatRequest(message="hi"), can_use_tool=cb)
    assert opts.can_use_tool is cb and opts.permission_mode == "default"
    # The forced-answer run never gets one: every tool is disallowed there.
    assert cc.build_options(ChatRequest(message="hi"), force_answer=True,
                            can_use_tool=cb).can_use_tool is None


def test_system_prompt_tells_the_coach_to_propose_not_claim():
    text = cc.build_system_prompt()
    assert "confirmation card" in text and "never claim" in text.lower()
    assert "propose" in text and "isn't available here yet" not in text


async def test_callback_denies_every_write_and_records_a_proposal():
    from claude_agent_sdk import PermissionResultDeny, ToolPermissionContext

    from app.chat.engine import WAITING_MESSAGE, ConfirmEvent

    run = cc._Run()
    cb = cc.make_permission_callback(run, lambda kind, args: None)
    ctx = ToolPermissionContext(tool_use_id="tu1")
    res = await cb("mcp__fitbit-port__set_goal", {"metric": "steps", "target": 9000}, ctx)
    assert isinstance(res, PermissionResultDeny) and res.message == WAITING_MESSAGE
    assert res.interrupt is False
    # The same tool_use_id twice is one proposal.
    await cb("mcp__fitbit-port__set_goal", {"metric": "steps", "target": 9000}, ctx)
    assert run.take_proposals() == [ConfirmEvent("set_goal", {"metric": "steps", "target": 9000})]
    assert run.take_proposals() == []


async def test_callback_refuses_other_tools_and_invalid_writes():
    from claude_agent_sdk import PermissionResultDeny, ToolPermissionContext

    run = cc._Run()
    cb = cc.make_permission_callback(run, lambda k, a: "target must be greater than 0.")
    ctx = ToolPermissionContext(tool_use_id="tu2")
    for name in ("mcp__fitbit-port__delete_coach_note", "Bash", "mcp__other__x"):
        res = await cb(name, {}, ctx)
        assert isinstance(res, PermissionResultDeny) and "isn't available" in res.message
    res = await cb("mcp__fitbit-port__set_goal", {"metric": "steps", "target": 0}, ctx)
    assert isinstance(res, PermissionResultDeny) and "greater than 0" in res.message
    assert run.take_proposals() == []


async def test_engine_turns_proposals_into_confirm_events_and_hides_the_tool(monkeypatch):
    from app.chat.engine import ConfirmEvent

    holder = {}

    async def fake_query(*, prompt, options):
        # What the CLI does: asks the callback while the model's tool call is in flight.
        from claude_agent_sdk import ToolPermissionContext

        holder["options"] = options
        yield msg_start()
        yield tool_msg("w1", "mcp__fitbit-port__save_coach_note")
        res = await options.can_use_tool(
            "mcp__fitbit-port__save_coach_note", {"note": "Walk after dinner", "kind": "try"},
            ToolPermissionContext(tool_use_id="w1"),
        )
        assert res.behavior == "deny"
        yield delta("I proposed it.")
        yield result()

    monkeypatch.setattr(cc, "query", fake_query)
    events = await collect()
    assert [type(e) for e in events] == [ConfirmEvent, TokenEvent, DoneEvent]
    assert events[0].kind == "save_coach_note" and events[0].details["kind"] == "try"
    assert holder["options"].permission_mode == "default"


def test_system_prompt_keeps_chat_conversational():
    # The tone and "only the numbers that answer" rules now come from the playbook,
    # which build_system_prompt appends; the Sources format stays in the prompt itself.
    text = cc.build_system_prompt()
    assert "your vitals look normal" in text
    assert "at most 3" in text
    assert '"Sources:"' in text
    assert "Don't repeat numbers" in text


def test_system_prompt_carries_the_coaching_playbook():
    from app.coach_tools.resources import coaching_guide

    text = cc.build_system_prompt()
    assert coaching_guide() in text
    assert "Medical boundary" in text and "get_insights" in text
    # The old duplicated style rules are gone; the format rules stay.
    assert "Normal is a summary, not a list" not in text
    assert "Sources:" in text and "7h 15m" in text


def test_get_insights_is_a_named_read_tool():
    assert "get_insights" in cc.READ_TOOLS
    assert cc._args_summary({}, "get_insights") == "your insights"

