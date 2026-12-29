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
                "get_insights",
                "save_coach_note",
                "get_coach_notes",
                "get_weekly_reviews",
                "get_heart_rate",
                "update_coach_note",
                "delete_coach_note",
                "set_goal",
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


async def test_log_journal_update_keeps_what_was_not_passed(tmp_db):
    day = {"date": "2026-11-23", "felt_rating": 4}
    await _call("log_journal", {**day, "caffeine": True, "gym": True, "note": "long walk"})

    kept = json.loads((await _call("log_journal", {**day, "felt_rating": 2})).content[0].text)
    assert (kept["felt_rating"], kept["caffeine"], kept["gym"], kept["note"]) == (
        2, True, True, "long walk",
    )

    cleared = json.loads(
        (await _call("log_journal", {**day, "gym": False, "note": ""})).content[0].text
    )
    assert (cleared["caffeine"], cleared["gym"], cleared["note"]) == (True, False, "")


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


# ---------------------------------------------------------- resources / prompts


async def test_lists_and_reads_resources(tmp_db):
    async with InMemoryTransport(mcp) as (read, write):
        async with ClientSession(read, write) as session:
            await session.initialize()
            listed = {str(r.uri): r for r in (await session.list_resources()).resources}
            assert set(listed) == {"profile://me", "summary://week", "guide://coaching"}

            profile = await session.read_resource("profile://me")
            week = await session.read_resource("summary://week")

    body = json.loads(profile.contents[0].text)
    assert body["goals"] == [] and "journal" in body
    assert len(profile.contents[0].text.encode()) < 1500
    lines = week.contents[0].text.splitlines()
    assert len(lines) == 8 and "not synced yet" in lines[-1]
    assert len(week.contents[0].text.encode()) < 1500


async def test_coaching_guide_resource_serves_playbook_file(tmp_db):
    from app.coach_tools.resources import PLAYBOOK_PATH

    async with InMemoryTransport(mcp) as (read, write):
        async with ClientSession(read, write) as session:
            await session.initialize()
            guide = await session.read_resource("guide://coaching")
    assert guide.contents[0].text == PLAYBOOK_PATH.read_text(encoding="utf-8").strip()
    assert "Medical boundary" in guide.contents[0].text


async def test_lists_and_gets_prompts(tmp_db):
    async with InMemoryTransport(mcp) as (read, write):
        async with ClientSession(read, write) as session:
            await session.initialize()
            listed = {p.name: p for p in (await session.list_prompts()).prompts}
            assert set(listed) == {"morning_checkin", "evening_reflection", "weekly_review"}
            assert all(p.description for p in listed.values())

            morning = await session.get_prompt("morning_checkin")
            evening = await session.get_prompt("evening_reflection")
            weekly = await session.get_prompt("weekly_review")
            older = await session.get_prompt("weekly_review", {"weeks_ago": "1"})

    def text(result) -> str:
        return "\n".join(m.content.text for m in result.messages)

    assert "get_day" in text(morning) and "get_goals" in text(morning)
    assert "log_journal" in text(evening) and "confirmation" in text(evening)
    assert "summary://week" in text(weekly)
    assert "days=14" in text(weekly) and "days=21" in text(older)
    for result in (morning, evening, weekly):
        body = text(result)
        assert "worth paying attention to" in body and "doctor" in body
        assert "Never invent a figure" in body and "at most 4 tool calls" in body
        assert "guide://coaching" in body
    assert "get_insights" in text(weekly) and 'kind "insight"' in text(weekly)
    assert "only after I say yes" in text(weekly)


async def _call(name, args):
    async with InMemoryTransport(mcp) as (read, write):
        async with ClientSession(read, write) as session:
            await session.initialize()
            return await session.call_tool(name, args)


async def test_write_tools_listed_and_require_confirmation(tmp_db):
    async with InMemoryTransport(mcp) as (read, write):
        async with ClientSession(read, write) as session:
            await session.initialize()
            tools = {t.name: t for t in (await session.list_tools()).tools}
    assert {"save_coach_note", "get_coach_notes", "delete_coach_note", "set_goal"} <= set(tools)
    for name in ("save_coach_note", "set_goal", "delete_coach_note", "update_coach_note"):
        text = tools[name].description
        assert "explicit yes" in text and "Never call it on your own initiative" in text
    assert "no diagnoses" in tools["save_coach_note"].description
    kinds = tools["save_coach_note"].description
    assert "'note'" in kinds and "'try'" in kinds and "'insight'" in kinds


async def test_get_insights_is_a_read_only_tool_with_a_when_to_use(tmp_db):
    async with InMemoryTransport(mcp) as (read, write):
        async with ClientSession(read, write) as session:
            await session.initialize()
            tools = {t.name: t for t in (await session.list_tools()).tools}
            result = await session.call_tool("get_insights", {})
    desc = tools["get_insights"].description
    assert "what improves my sleep" in desc and "not proof of cause" in desc
    assert "explicit yes" not in desc
    assert result.is_error is False
    assert "Not enough days yet" in result.content[0].text


async def test_save_and_get_coach_notes_round_trip(tmp_db):
    saved = await _call("save_coach_note", {"note": "  Walk before 6pm helped sleep.  ", "date": "yesterday"})
    assert saved.is_error is False
    data = json.loads(saved.content[0].text)
    assert data["note"] == "Walk before 6pm helped sleep."
    assert data["source"] == "desktop"
    listed = json.loads((await _call("get_coach_notes", {})).content[0].text)
    assert [n["id"] for n in listed["notes"]] == [data["id"]]
    deleted = await _call("delete_coach_note", {"id": data["id"]})
    assert deleted.is_error is False
    assert json.loads((await _call("get_coach_notes", {})).content[0].text)["notes"] == []


async def test_coach_note_validation_errors_are_clean(tmp_db):
    for args in ({"note": "   "}, {"note": "x" * 601}, {"note": "ok", "date": "not-a-date"}):
        result = await _call("save_coach_note", args)
        assert result.is_error is True
        assert "UnexpectedToolError" not in result.content[0].text
    assert (await _call("get_coach_notes", {"limit": 0})).is_error is True
    missing = await _call("delete_coach_note", {"id": 999})
    assert missing.is_error is True and "999" in missing.content[0].text


async def test_set_goal_creates_then_updates_with_before_after(tmp_db):
    created = json.loads((await _call("set_goal", {"metric": "steps", "target": 8000})).content[0].text)
    assert created["action"] == "created" and created["before"] is None
    assert created["after"]["target"] == 8000
    updated = json.loads((await _call("set_goal", {"metric": "steps", "target": 10000})).content[0].text)
    assert updated["action"] == "updated"
    assert updated["before"]["target"] == 8000 and updated["after"]["target"] == 10000
    assert updated["before"]["id"] == updated["after"]["id"]


async def test_set_goal_validation_errors_are_clean(tmp_db):
    for args in ({"metric": "nope", "target": 5}, {"metric": "steps", "target": 0}, {"metric": "steps", "target": -3}):
        result = await _call("set_goal", args)
        assert result.is_error is True
        assert "UnexpectedToolError" not in result.content[0].text


def test_main_migrates_the_database_before_serving(monkeypatch):
    """The MCP server may start before the dashboard backend ever ran on new code."""
    import mcp_server.server as server

    calls: list[str] = []
    monkeypatch.setattr("app.db.session.init_db", lambda: calls.append("init_db"))
    monkeypatch.setattr(server.mcp, "run", lambda **kw: calls.append("run"))
    server.main()
    assert calls == ["init_db", "run"]


async def test_tries_over_mcp(tmp_db):
    tools = {}
    async with InMemoryTransport(mcp) as (read, write):
        async with ClientSession(read, write) as session:
            await session.initialize()
            tools = {t.name: t for t in (await session.list_tools()).tools}
    assert "update_coach_note" in tools and "not a to-do list" in tools["save_coach_note"].description
    assert "not a failure" in tools["update_coach_note"].description

    saved = json.loads((await _call("save_coach_note", {"note": "Lights out by 12:30.", "kind": "try"})).content[0].text)
    assert saved["kind"] == "try" and saved["status"] == "open" and saved["expired"] is False
    updated = json.loads((await _call("update_coach_note", {"id": saved["id"], "status": "done"})).content[0].text)
    assert updated["status"] == "done" and updated["status_at"]
    listed = json.loads((await _call("get_coach_notes", {})).content[0].text)["notes"][0]
    assert (listed["kind"], listed["status"], listed["expired"]) == ("try", "done", False)

    assert (await _call("save_coach_note", {"note": "x", "kind": "todo"})).is_error is True
    assert (await _call("update_coach_note", {"id": saved["id"], "status": "open"})).is_error is True
    assert (await _call("update_coach_note", {"id": 999, "status": "done"})).is_error is True
    obs = json.loads((await _call("save_coach_note", {"note": "HRV is back in range."})).content[0].text)
    assert obs["kind"] == "note" and obs["status"] is None
    assert (await _call("update_coach_note", {"id": obs["id"], "status": "done"})).is_error is True
