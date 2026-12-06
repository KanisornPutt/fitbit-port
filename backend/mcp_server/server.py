"""FastMCP server, stdio transport, launched by Claude Desktop / Claude Code.

Reads/writes the local SQLite DB only — never the live Google Health API —
so it's fast, works offline, and adds no rate-limit pressure. Tools are thin
wrappers over app.coach_tools (FR-029): `log_journal` (write) and the
read-only `get_day`, `get_metric_trend`, `get_goals` (Release 0.4 phase 1),
plus the `profile://me` / `summary://week` resources and the `morning_checkin`
/ `evening_reflection` / `weekly_review` prompts (phase 2).
All read output is daily summaries, never intraday data (FR-037).
"""

from pydantic import ValidationError

from app.coach_tools import TREND_METRICS, InvalidDateError, InvalidMetricError
from app.coach_tools import get_day as _get_day
from app.coach_tools import get_goals as _get_goals
from app.coach_tools import get_metric_trend as _get_metric_trend
from app.coach_tools import prompts as _prompts
from app.coach_tools import resources as _resources
from app.coach_tools.journal import InvalidFactorError, InvalidMoodTagError
from app.coach_tools.journal import log_journal as _log_journal
from mcp.server.mcpserver import MCPServer
from mcp.server.mcpserver.exceptions import ToolError

mcp = MCPServer("fitbit-port")


# TODO (Release 0.4 phase 3) tools: set_goal, save_coach_note.


@mcp.tool()
def ping() -> str:
    """Smoke-test tool confirming the MCP server is wired up and reachable."""
    return "pong"


_MISSING_RULE = (
    "Missing values come back as null with a reason; tell the user the data is "
    "missing (or not synced yet) rather than estimating or guessing a number."
)
_METRIC_LIST = "; ".join(f"{name} ({unit}: {meaning})" for name, (unit, meaning) in TREND_METRICS.items())


@mcp.tool(
    description=(
        "Get a compact snapshot of ONE day: sleep (time asleep, stages, bed and wake times), "
        "resting HR / HRV / SpO2 / breathing rate / skin temperature each with the user's usual "
        "range, steps, active zone minutes, workouts, the journal entry (mood, feelings, factors, "
        "habits, note), the recovery score and any anomaly flags. Use it for questions about a "
        "specific day (how did I sleep last night? what happened on Tuesday?) and before giving "
        "advice about today. For patterns over many days use get_metric_trend instead. "
        "Data is a daily summary, never minute-by-minute. Dates are local; a night counts for the "
        "morning you woke up, so LAST NIGHT's sleep is get_day(\"today\"). For today and "
        "yesterday the result includes last_synced (local time of the latest sync): if it is "
        "hours old, tell the user the data may be stale. "
        + _MISSING_RULE
        + " Flags are 'worth paying attention to', not a diagnosis."
    )
)
def get_day(date: str = "today") -> dict:
    """Args:
    date: YYYY-MM-DD, or "today" / "yesterday".
    """
    try:
        return _get_day(date)
    except InvalidDateError as exc:
        raise ToolError(str(exc)) from exc


@mcp.tool(
    description=(
        "Get one metric as one value per day over the last N days, plus the user's personal baseline "
        "(mean and standard deviation over 28 days) and the days flagged as unusual. Use it for "
        "trends, comparisons and 'is this normal for me?' questions (compare two periods by "
        "calling it twice with different days, or read it across the window). Valid metrics: "
        + _METRIC_LIST
        + ". days is 1-90 (default 14). Values are daily summaries, never intraday. Days with no "
        "data are null; today's steps and active zone minutes are partial. "
        + _MISSING_RULE
    )
)
def get_metric_trend(metric: str, days: int = 14) -> dict:
    """Args:
    metric: One of the valid metric names listed in the tool description.
    days: How many days back, including today, 1-90.
    """
    try:
        return _get_metric_trend(metric, days)
    except InvalidMetricError as exc:
        raise ToolError(str(exc)) from exc


@mcp.tool(
    description=(
        "List the user's active goals (e.g. steps, sleep, active zone minutes) with today's value "
        "and this week's progress (Monday to today; days met for daily goals, week-to-date total "
        "for weekly goals). Use it when the user asks how they are doing against their goals or "
        "when coaching should reference what they are aiming for. An empty list means no goals "
        "are set. " + _MISSING_RULE
    )
)
def get_goals() -> dict:
    """Takes no arguments."""
    return _get_goals()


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


@mcp.resource(
    "profile://me",
    name="profile",
    description="The user's active goals, sleep target, usual range for each vital and the journal vocabulary (compact JSON).",
    mime_type="application/json",
)
def profile_me() -> str:
    return _resources.profile_me()


@mcp.resource(
    "summary://week",
    name="week_summary",
    description="The last 7 days, one line per day: sleep, recovery, steps, mood and flags. Missing data is spelled out, never 0.",
    mime_type="text/plain",
)
def summary_week() -> str:
    return _resources.summary_week()


@mcp.prompt(description="Short morning check-in: last night's sleep, recovery, flags and goals, with one suggestion for today.")
def morning_checkin() -> str:
    return _prompts.morning_checkin()


@mcp.prompt(description="Evening recap of today, then log the journal (asks for mood, feelings, factors and confirms before writing).")
def evening_reflection() -> str:
    return _prompts.evening_reflection()


@mcp.prompt(description="Weekly review of sleep, recovery, resting HR, HRV and goals. weeks_ago=0 is the last 7 days.")
def weekly_review(weeks_ago: int = 0) -> str:
    return _prompts.weekly_review(weeks_ago)


if __name__ == "__main__":
    mcp.run(transport="stdio")
