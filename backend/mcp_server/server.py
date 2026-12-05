"""FastMCP server, stdio transport, launched by Claude Desktop / Claude Code.

Reads/writes the local SQLite DB only — never the live Google Health API —
so it's fast, works offline, and adds no rate-limit pressure. Phase 4 pulls
forward a minimal slice of Phase 6: just `log_journal`, wrapped here, so the
daily journal can be logged without opening the dashboard. The remaining
Phase 6 tools (get_day, get_metric_trend, etc. — see FR-029) land once
baselines/flags exist from the tuning phase.
"""

from pydantic import ValidationError

from app.coach_tools.journal import InvalidFactorError, InvalidMoodTagError
from app.coach_tools.journal import log_journal as _log_journal
from mcp.server.mcpserver import MCPServer
from mcp.server.mcpserver.exceptions import ToolError

mcp = MCPServer("fitbit-port")


# TODO (Phase 6) tools: get_day(date), get_metric_trend(metric, days),
# get_goals, set_goal, save_coach_note.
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
    mood_tags: list[str] | None = None,
    factors: list[str] | None = None,
) -> dict:
    """Log (or update) today's — or any date's — journal entry.

    One entry per calendar date; calling this again for a date that already
    has an entry updates it rather than creating a duplicate.

    Habits (booleans): caffeine, alcohol, late_meal, stress, gym.

    Args:
        date: Calendar date in YYYY-MM-DD format.
        felt_rating: Required, how the day felt overall, 1-5: 1 Unpleasant,
            2 Mildly unpleasant, 3 Neutral, 4 Mildly pleasant, 5 Pleasant.
        caffeine: Whether caffeine was consumed today.
        alcohol: Whether alcohol was consumed today.
        late_meal: Whether a meal was eaten late (close to bedtime).
        stress: Whether today was notably stressful.
        gym: Whether a gym/workout session happened today.
        note: Optional free-text note.
        mood_tags: Optional named mood tags (lowercase ids), from the fixed
            preset list only. Pleasant: content, calm, grateful, energized,
            happy, relaxed, hopeful, proud, confident, focused, motivated,
            peaceful. Unpleasant: anxious, stressed, tired, irritable,
            overwhelmed, sad, lonely, frustrated, worried, restless, bored,
            drained. Replaces the full tag set for that date; omitting it
            keeps the existing tags, and an empty list [] clears them.
        factors: Optional "what is influencing the day" ids, from the fixed
            preset list only: health, sleep, fitness, food_drink, work, money,
            partner, family, friends, social_life, self_care, hobbies,
            weather, travel. Replaces the full set for that date; omitting it
            keeps the existing factors, and an empty list [] clears them.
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
            mood_tags=mood_tags,
            factors=factors,
        )
    except ValidationError as exc:
        messages = "; ".join(f"{'.'.join(map(str, e['loc']))}: {e['msg']}" for e in exc.errors())
        raise ToolError(f"Invalid journal entry — {messages}") from exc
    except (InvalidMoodTagError, InvalidFactorError) as exc:
        raise ToolError(str(exc)) from exc


if __name__ == "__main__":
    mcp.run(transport="stdio")
