"""FastMCP server, stdio transport, launched by Claude Desktop / Claude Code.

Reads the local SQLite DB only — never the live Google Health API — so it's
fast, works offline, and adds no rate-limit pressure. Phase 6 of the plan:
wire read tools first, then goals/journal write tools and coaching prompts,
once baselines/flags exist from the tuning phase.
"""

from mcp.server.fastmcp import FastMCP

mcp = FastMCP("fitbit-port")


# TODO (Phase 6) tools: get_today_summary, get_sleep(range), get_vitals(range),
# get_trends(metric, days), get_flags, compare_periods, get_workouts,
# get_insights, get_goals, log_journal, set_goal, save_coach_note.
#
# TODO resources: profile://me (goals, preferences), summary://week.
#
# TODO prompts: morning_checkin, evening_reflection, weekly_review.


@mcp.tool()
def ping() -> str:
    """Smoke-test tool confirming the MCP server is wired up and reachable."""
    return "pong"


if __name__ == "__main__":
    mcp.run(transport="stdio")
