"""FastMCP server, stdio transport, launched by Claude Desktop / Claude Code.

Reads/writes the local SQLite DB only — never the live Google Health API —
so it's fast, works offline, and adds no rate-limit pressure. Tools are thin
wrappers over app.coach_tools (FR-029): `log_journal` (write) and the
read-only `get_day`, `get_metric_trend`, `get_goals` (Release 0.4 phase 1), `get_insights` (phase 7),
the confirm-first writes `set_goal` / `save_coach_note` plus `get_coach_notes`
and `delete_coach_note` (phase 3), `get_weekly_reviews` (0.12.2),
plus the `profile://me` / `summary://week` resources and the `morning_checkin`
/ `evening_reflection` / `weekly_review` prompts (phase 2).
Read output is daily summaries (FR-037); the one exception is `get_heart_rate` (0.13), which
returns minute or 5-minute heart-rate rows for a time range the user asked about.
"""

from pydantic import ValidationError

from app.coach_tools import (
    TREND_METRICS,
    InvalidDateError,
    InvalidGoalError,
    InvalidMetricError,
    InvalidNoteError,
    InvalidRangeError,
    NoteNotFoundError,
)
from app.coach_tools import delete_coach_note as _delete_coach_note
from app.coach_tools import get_day as _get_day
from app.coach_tools import get_goals as _get_goals
from app.coach_tools import get_heart_rate as _get_heart_rate
from app.coach_tools import get_insights as _get_insights
from app.coach_tools import get_metric_trend as _get_metric_trend
from app.coach_tools import get_weekly_reviews as _get_weekly_reviews
from app.coach_tools import list_coach_notes as _list_coach_notes
from app.coach_tools import save_coach_note as _save_coach_note
from app.coach_tools import update_coach_note as _update_coach_note
from app.coach_tools import set_goal as _set_goal
from app.coach_tools import prompts as _prompts
from app.coach_tools import resources as _resources
from app.coach_tools.journal import InvalidFactorError, InvalidMoodTagError
from app.coach_tools.journal import log_journal as _log_journal
from mcp.server.mcpserver import MCPServer
from mcp.server.mcpserver.exceptions import ToolError

mcp = MCPServer("fitbit-port")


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
        "Data is a daily summary; heart rate through the day comes as heart_rate_by_hour (hour, avg, "
        "min, max bpm, minutes covered) plus dips (up to 3 half-hours clearly below the level around "
        "them while awake) and quietest_awake; workouts carry avg_hr, max_hr and zone_minutes (Z1-Z5, below) "
        "and heart_rate_zones gives the zone bounds; heart_load is the user's own heart load (how hard the heart worked, from "
        "the minute heart rate: the day's value, and the week so far against the usual week with a status; it is not calories "
        "and not Google's Cardio Load, and the trend over weeks matters more than one day); for a specific time, a workout or intervals use "
        "get_heart_rate. Zones 1-5 come from heart-rate reserve (resting to max heart rate); max_source says how the max was set (setting = the user's own, age = 208 - 0.7 x age, reached = a higher heart rate seen in the data, fitbit = Fitbit's peak-zone maximum). Dates are local; a night counts for the "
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
        "Get the user's heart rate for part of ONE day, as rows {t, avg, min, max, zone} (local HH:MM, bpm; zone 0 = below zone 1, 1-5, null without zones): "
        "one row per minute when the range is 2 hours or less, otherwise one per 5 minutes (t is the "
        "start of the 5 minutes). Use it ONLY when the question needs detail inside the day: how heart "
        "rate looked at a specific time, during a workout or its intervals, or around a dip that get_day "
        "reported; for 'when was it lowest at work' start with get_day's heart_rate_by_hour and dips. "
        "One day only (a range over 24 hours is refused) and to_time must be after from_time; "
        "use a short range (2 hours or less) for per-minute detail. Rows are missing for minutes with no "
        "reading (watch off, charging); say so rather than guess. Zones 1-5 come from heart-rate reserve (resting to max heart rate); max_source says how the max was set (setting = the user's own, age = 208 - 0.7 x age, reached = a higher heart rate seen in the data, fitbit = Fitbit's peak-zone maximum). A lower heart rate can mean being "
        "sleepy, sitting still or just calm: describe it as a possibility, never a diagnosis."
    )
)
def get_heart_rate(date: str, from_time: str = "00:00", to_time: str = "24:00") -> dict:
    """Args:
    date: YYYY-MM-DD, or "today" / "yesterday".
    from_time: Start of the range, local HH:MM (default 00:00).
    to_time: End of the range, local HH:MM, after from_time ("24:00" = end of the day; default).
    """
    try:
        return _get_heart_rate(date, from_time, to_time)
    except (InvalidDateError, InvalidRangeError) as exc:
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


@mcp.tool(
    description=(
        "Get a compact plain-words summary of PATTERNS over many days, computed from the user's "
        "own data: which journal habits (caffeine, alcohol, late meal, stress, gym) go with higher "
        "or lower next-day HRV and resting HR (with the numbers and how many journal days they "
        "rest on), sedentary streaks, heart load (this week against their usual week, the last weeks, and load-versus-recovery "
        "findings such as a load spike with recovery dropping), and this week vs last week for "
        "sleep, resting HR, HRV and steps. Use it for questions like 'what improves my sleep?', "
        "'what affects my HRV?', 'am I overtraining?', 'am I keeping my fitness?' or 'how does this week compare?', and for "
        "weekly reviews. For one specific day use get_day; for one metric's daily values use "
        "get_metric_trend. It says so when there isn't enough data: relay that rather than "
        "guessing. Correlations are patterns, not proof of cause; say 'tends to', never 'causes'. "
        "Daily summaries only; takes no arguments. " + _MISSING_RULE
    )
)
def get_insights() -> dict:
    """Takes no arguments."""
    return _get_insights()


_CONFIRM_FIRST = (
    "BEFORE calling this, show the user exactly what will be written ({what}) and get an "
    "explicit yes. Never call it on your own initiative, and never without that yes. "
)


@mcp.tool(
    description=(
        "Save ONE short coach note to the user's dashboard (the 'Coach notes' card on Today): a "
        "one- or two-sentence observation or agreed takeaway worth remembering, such as 'Slept "
        "best on days with a walk before 6pm; try it again this week.' "
        + _CONFIRM_FIRST.format(what="the note text, and which day it is for")
        + "Max 600 characters, plain wording. Keep to what the data shows: no diagnoses, no "
        "medical claims. date is the day the note is about (YYYY-MM-DD, 'today' or 'yesterday'; "
        "default today). kind is 'note' (an observation; the default), 'try' (a suggestion for "
        "the user to try, e.g. 'Aim for lights out by 12:30 this week.') or 'insight' (a longer-term, "
        "pattern-level takeaway, e.g. 'HRV runs higher in weeks with 3+ workouts'; shown on the "
        "Insights page; save one only after a weekly review and the user's yes). A try starts open; the user "
        "marks it Done or Skip on the dashboard, and an unanswered try quietly expires after 7 days. "
        "Tries are not a to-do list: no due dates, no reminders, nothing nags."
    )
)
def save_coach_note(note: str, date: str | None = None, kind: str = "note") -> dict:
    """Args:
    note: The note text, 1-600 characters, exactly as the user approved it.
    date: The day the note is about: YYYY-MM-DD, "today" or "yesterday". Default today.
    kind: "note" (observation, default), "try" (a suggestion to try) or "insight" (a pattern-level takeaway).
    """
    try:
        return _save_coach_note(note, date, source="desktop", kind=kind)
    except (InvalidNoteError, InvalidDateError) as exc:
        raise ToolError(str(exc)) from exc


@mcp.tool(
    description=(
        "List the coach notes saved earlier (newest first), each with its id, text, the day it is "
        "about, where it came from, its kind ('note' or 'try') and, for tries, status (open, done, "
        "skipped), status_at and expired (true = an open try left unanswered for more than 7 days; "
        "treat as 'no answer', never as a failure). Read-only. Use it to recall what was agreed before, e.g. "
        "when starting a check-in or review. limit is 1-100 (default 30). An empty list means "
        "no notes yet."
    )
)
def get_coach_notes(limit: int = 30) -> dict:
    """Args:
    limit: How many of the newest notes to return, 1-100.
    """
    try:
        return _list_coach_notes(limit)
    except InvalidNoteError as exc:
        raise ToolError(str(exc)) from exc


@mcp.tool(
    description=(
        "List the automatic weekly reviews the coach wrote earlier (shown on the Insights page), "
        "newest week first, each with start and end (the 7 days covered), written_at (UTC) and text. "
        "Read-only. Use it when I ask how this week compares with an earlier review, or to follow up "
        "on last week's 'Next week:' suggestion. limit is 1-12 (default 4). An empty list means no "
        "weekly review has been written yet."
    )
)
def get_weekly_reviews(limit: int = 4) -> dict:
    """Args:
    limit: How many of the newest reviews to return, 1-12.
    """
    try:
        return _get_weekly_reviews(limit)
    except InvalidNoteError as exc:
        raise ToolError(str(exc)) from exc


@mcp.tool(
    description=(
        "Mark ONE 'try' (a coach note of kind 'try', id from get_coach_notes) as done or skipped. "
        + _CONFIRM_FIRST.format(what="which try, and the new status: done or skipped")
        + "Only when the user has told you how it went; never guess. Skipped is neutral information, "
        "not a failure: do not scold. Observations (kind 'note') have no status."
    )
)
def update_coach_note(id: int, status: str) -> dict:
    """Args:
    id: The note id from get_coach_notes (must be a try).
    status: "done" or "skipped".
    """
    try:
        return _update_coach_note(id, status)
    except (InvalidNoteError, NoteNotFoundError) as exc:
        raise ToolError(str(exc)) from exc


@mcp.tool(
    description=(
        "Delete ONE coach note by id (ids come from get_coach_notes). "
        + _CONFIRM_FIRST.format(what="the note text that will be removed")
        + "Deleting cannot be undone."
    )
)
def delete_coach_note(id: int) -> dict:
    """Args:
    id: The note id from get_coach_notes.
    """
    try:
        return _delete_coach_note(id)
    except NoteNotFoundError as exc:
        raise ToolError(str(exc)) from exc


@mcp.tool(
    description=(
        "Create or change the user's goal for ONE metric (the same goals as the dashboard's Goals "
        "card). "
        + _CONFIRM_FIRST.format(what="the goal change, from the current target to the new one, e.g. 'steps: 8,000 -> 10,000 per day'; call get_goals first to know the current value")
        + "Valid metrics are the goal names that get_goals returns (e.g. steps, "
        "sleep_minutes_per_night, active_zone_minutes (a weekly total)); target must be greater than 0 "
        "and in that metric's unit. bedtime and wake_time are habit goals: target is a clock time "
        "(\"23:00\", or minutes after midnight); each may be an every-day goal (every night judged) "
        "or a nights-a-week goal (kind nights_a_week, days_per_week = nights a week, 1-7). steps, active_energy_kcal, total_calories_kcal and "
        "sleep_minutes_per_night may be an every-day goal or a days-a-week goal (days_per_week 1-7), "
        "and active_zone_minutes a weekly total or a days-a-week goal (a daily target in minutes); "
        "a metric can have one goal of each kind. get_goals reports each goal's kind. Pass kind "
        "(every_day, days_a_week, weekly_total, nights_a_week) to say which goal to change or create; without it "
        "the metric's only goal is changed, one is created if there is none, and with two goals you "
        "are asked which kind. A goal never changes kind: to switch, set the other kind. Resting heart "
        "rate and HRV cannot be goals: they are results, not habits. Returns the goal before (null "
        "if new) and after. Targets are the user's own choice: do not set one the user did not state."
    )
)
def set_goal(metric: str, target: float | str, kind: str | None = None, days_per_week: int | None = None) -> dict:
    """Args:
    metric: The goal metric name, as returned by get_goals.
    target: The new target, greater than 0, in the metric's unit; for bedtime / wake_time an "HH:MM" time.
    kind: every_day, days_a_week or weekly_total (zone minutes only). Leave out to change the metric's only goal.
    days_per_week: Nights (bedtime, wake_time) or days (days-a-week goals) a week, 1-7. Leave out to keep it.
    """
    try:
        return _set_goal(metric, target, kind, days_per_week)
    except InvalidGoalError as exc:
        raise ToolError(str(exc)) from exc


@mcp.tool()
def log_journal(
    date: str,
    felt_rating: int,
    caffeine: bool | None = None,
    alcohol: bool | None = None,
    late_meal: bool | None = None,
    stress: bool | None = None,
    gym: bool | None = None,
    note: str | None = None,
    mood_tags: list[str] | None = None,
    factors: list[str] | None = None,
) -> dict:
    """Log (or update) today's — or any date's — journal entry.

    One entry per calendar date; calling this again for a date that already
    has an entry updates it rather than creating a duplicate. An update keeps
    whatever you leave out, so pass only what the user told you.

    Habits (booleans): caffeine, alcohol, late_meal, stress, gym. Omitting one
    keeps its saved value (false on a new day); an explicit false sets it to no.

    Args:
        date: Calendar date in YYYY-MM-DD format.
        felt_rating: Required, how the day felt overall, 1-5: 1 Unpleasant,
            2 Mildly unpleasant, 3 Neutral, 4 Mildly pleasant, 5 Pleasant.
        caffeine: Whether caffeine was consumed today.
        alcohol: Whether alcohol was consumed today.
        late_meal: Whether a meal was eaten late (close to bedtime).
        stress: Whether today was notably stressful.
        gym: Whether a gym/workout session happened today.
        note: Optional free-text note. Replaces the saved note; omitting it
            keeps the saved note, and an empty string "" clears it.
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


@mcp.resource(
    "guide://coaching",
    name="coaching_guide",
    description="The coaching playbook: how to read this user's metrics, the app's conventions, what a good suggestion and answer look like, the medical boundary, and example answers. Read it before answering questions that need judgement.",
    mime_type="text/markdown",
)
def coaching_guide() -> str:
    return _resources.coaching_guide()


@mcp.prompt(description="Short morning check-in: last night's sleep, recovery, flags and goals, with one suggestion for today.")
def morning_checkin() -> str:
    return _prompts.morning_checkin()


@mcp.prompt(description="Evening recap of today, then log the journal (asks for mood, feelings, factors and confirms before writing).")
def evening_reflection() -> str:
    return _prompts.evening_reflection()


@mcp.prompt(description="Weekly review of sleep, recovery, resting HR, HRV and goals. weeks_ago=0 is the last 7 days.")
def weekly_review(weeks_ago: int = 0) -> str:
    return _prompts.weekly_review(weeks_ago)


def main() -> None:
    # Claude Desktop/Code may start this server before the dashboard backend
    # has ever run on the current code, so apply the schema and idempotent
    # migrations here too; otherwise new columns (e.g. coach_notes.source)
    # would be missing and writes would fail.
    from app.db.session import init_db
    from app.logging_setup import setup_logging

    # RL-01/D4: its own file, plus stderr. Never stdout, which carries the MCP protocol.
    setup_logging("mcp")
    init_db()
    mcp.run(transport="stdio")


if __name__ == "__main__":
    main()
