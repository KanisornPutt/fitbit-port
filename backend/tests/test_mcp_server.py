"""Exercises the real MCP protocol (tool discovery + tool calls) against the
actual server instance, in-memory — the way Claude Desktop talks to it over
stdio. Complements test_coach_tools_journal.py, which only tests the
underlying function: this catches bugs in the MCP tool-wrapper layer itself
(e.g. a validation error surfacing as an opaque UnexpectedToolError instead
of a clean message the model/user can act on).
"""

from mcp.client._memory import InMemoryTransport
from mcp.client.session import ClientSession

from mcp_server.server import mcp


async def test_lists_expected_tools(tmp_db):
    async with InMemoryTransport(mcp) as (read, write):
        async with ClientSession(read, write) as session:
            await session.initialize()
            tools = await session.list_tools()
            assert {t.name for t in tools.tools} == {"ping", "log_journal"}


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
