"""Exercises the real MCP protocol (tool discovery + tool calls) against the
actual server instance, in-memory — the way Claude Desktop talks to it over
stdio. Complements test_coach_tools_journal.py, which only tests the
underlying function: this catches bugs in the MCP tool-wrapper layer itself
(e.g. a validation error surfacing as an opaque UnexpectedToolError instead
of a clean message the model/user can act on).
"""

import json

from mcp.client._memory import InMemoryTransport
from mcp.client.session import ClientSession

from mcp_server.server import mcp


async def test_lists_expected_tools(tmp_db):
    async with InMemoryTransport(mcp) as (read, write):
        async with ClientSession(read, write) as session:
            await session.initialize()
            tools = await session.list_tools()
            assert {t.name for t in tools.tools} == {
                "ping",
                "log_journal",
                "get_day",
                "get_metric_trend",
                "get_goals",
            }


async def test_log_journal_valid_entry_round_trips(tmp_db):
    async with InMemoryTransport(mcp) as (read, write):
        async with ClientSession(read, write) as session:
            await session.initialize()
            result = await session.call_tool(
                "log_journal",
                {"date": "2026-11-23", "felt_rating": 4, "caffeine": True, "gym": True},
            )
            assert result.is_error is False
            assert '"felt_rating": 4' in result.content[0].text


async def test_log_journal_invalid_felt_rating_gives_clean_error(tmp_db):
    async with InMemoryTransport(mcp) as (read, write):
        async with ClientSession(read, write) as session:
            await session.initialize()
            result = await session.call_tool(
                "log_journal", {"date": "2026-11-23", "felt_rating": 9}
            )
            assert result.is_error is True
            message = result.content[0].text
            assert "felt_rating" in message
            assert "UnexpectedToolError" not in message


async def test_log_journal_with_mood_tags_round_trips(tmp_db):
    async with InMemoryTransport(mcp) as (read, write):
        async with ClientSession(read, write) as session:
            await session.initialize()
            result = await session.call_tool(
                "log_journal",
                {"date": "2026-11-23", "felt_rating": 4, "mood_tags": ["calm", "grateful"]},
            )
            assert result.is_error is False
            assert '"calm"' in result.content[0].text
            assert '"grateful"' in result.content[0].text


async def test_log_journal_invalid_mood_tag_gives_clean_error(tmp_db):
    async with InMemoryTransport(mcp) as (read, write):
        async with ClientSession(read, write) as session:
            await session.initialize()
            result = await session.call_tool(
                "log_journal",
                {"date": "2026-11-23", "felt_rating": 4, "mood_tags": ["euphoric"]},
            )
            assert result.is_error is True
            message = result.content[0].text
            assert "euphoric" in message
            assert "UnexpectedToolError" not in message


async def _call(name: str, args: dict):
    async with InMemoryTransport(mcp) as (read, write):
        async with ClientSession(read, write) as session:
            await session.initialize()
            return await session.call_tool(name, args)


async def test_read_tool_descriptions_guide_the_model(tmp_db):
    from app.coach_tools import TREND_METRICS

    async with InMemoryTransport(mcp) as (read, write):
        async with ClientSession(read, write) as session:
            await session.initialize()
            tools = {t.name: t for t in (await session.list_tools()).tools}

    for name in ("get_day", "get_metric_trend", "get_goals"):
        description = tools[name].description
        assert "null" in description and "guess" in description  # FR-036
    assert "daily" in tools["get_metric_trend"].description
    for metric in TREND_METRICS:
        assert metric in tools["get_metric_trend"].description
    assert "Use it" in tools["get_day"].description


async def test_get_day_returns_json_with_missing_list(tmp_db):
    result = await _call("get_day", {"date": "2026-11-23"})

    assert result.is_error is False
    body = json.loads(result.content[0].text)
    assert body["date"] == "2026-11-23"
    assert body["sleep"] is None
    assert {"field": "sleep", "reason": "not recorded"} in body["missing"]


async def test_get_day_bad_date_gives_clean_error(tmp_db):
    result = await _call("get_day", {"date": "tomorrowish"})

    assert result.is_error is True
    assert "YYYY-MM-DD" in result.content[0].text
    assert "UnexpectedToolError" not in result.content[0].text


async def test_get_metric_trend_round_trips_and_validates(tmp_db):
    ok = await _call("get_metric_trend", {"metric": "steps", "days": 3})
    assert ok.is_error is False
    assert json.loads(ok.content[0].text)["days"] == 3

    bad = await _call("get_metric_trend", {"metric": "mood", "days": 3})
    assert bad.is_error is True
    assert "Valid metrics" in bad.content[0].text
    assert "UnexpectedToolError" not in bad.content[0].text


async def test_get_goals_round_trips(tmp_db):
    result = await _call("get_goals", {})

    assert result.is_error is False
    assert json.loads(result.content[0].text)["goals"] == []
