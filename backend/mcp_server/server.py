"""FastMCP server, stdio transport, launched by Claude Desktop / Claude Code.

Reads/writes the local SQLite DB only — never the live Google Health API —
so it's fast, works offline, and adds no rate-limit pressure. Phase 4 pulls
forward a minimal slice of Phase 6: just `log_journal`, wrapped here, so the
daily journal can be logged without opening the dashboard. The remaining
Phase 6 tools (get_today_summary, get_sleep, etc.) land once baselines/flags
exist from the tuning phase.
"""

from pydantic import ValidationError

from app.coach_tools.journal import log_journal as _log_journal
from mcp.server.mcpserver import MCPServer
from mcp.server.mcpserver.exceptions import ToolError

mcp = MCPServer("fitbit-port")


# TODO (Phase 6) tools: get_today_summary, get_sleep(range), get_vitals(range),
# get_trends(metric, days), get_flags, compare_periods, get_workouts,
# get_insights, get_goals, set_goal, save_coach_note.
#
# TODO resources: profile://me (goals, preferences), summary://week.
#
# TODO prompts: morning_checkin, evening_reflection, weekly_review.


@mcp.tool()
def ping() -> str:
    """Smoke-test tool confirming the MCP server is wired up and reachable."""
    return "pong"


@mcp.tool()
def log_journal(
    date: str,
    felt_rating: int,
    caffeine: bool = False,
    alcohol: bool = False,
    late_meal: bool = False,
    stress: bool = False,
    gym: bool = False,
    note: str = "",
) -> dict:
    """Log (or update) today's — or any date's — journal entry.

    One entry per calendar date; calling this again for a date that already
    has an entry updates it rather than creating a duplicate.

    Args:
        date: Calendar date in YYYY-MM-DD format.
        felt_rating: Required subjective rating of how the day felt, 1 (worst)
            to 5 (best).
        caffeine: Whether caffeine was consumed today.
        alcohol: Whether alcohol was consumed today.
        late_meal: Whether a meal was eaten late (close to bedtime).
        stress: Whether today was notably stressful.
        gym: Whether a gym/workout session happened today.
        note: Optional free-text note.
    """
    try:
        return _log_journal(
            date=date,
            felt_rating=felt_rating,
            caffeine=caffeine,
            alcohol=alcohol,
            late_meal=late_meal,
            stress=stress,
            gym=gym,
            note=note,
        )
    except ValidationError as exc:
        messages = "; ".join(f"{'.'.join(map(str, e['loc']))}: {e['msg']}" for e in exc.errors())
        raise ToolError(f"Invalid journal entry — {messages}") from exc


if __name__ == "__main__":
    mcp.run(transport="stdio")
