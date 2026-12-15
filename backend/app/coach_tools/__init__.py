"""coach_tools (FR-029): the shared tools layer used by both the MCP server
(FR-030) and the in-dashboard chat (FR-033), with no MCP- or Anthropic-specific
code inside it.

Today: `log_journal`, `set_goal` and `save_coach_note` (writes; the coach asks
the user first) and the read tools `get_day`, `get_metric_trend` and
`get_goals` (R4-01..R4-03), `get_heart_rate` (0.13), `get_insights` (R4-19), plus coach-note listing/deleting (R4-07).
"""

from app.coach_tools.goal_writes import InvalidGoalError, set_goal
from app.coach_tools.insights import get_insights
from app.coach_tools.journal import JournalEntry, log_journal
from app.coach_tools.notes import (
    InvalidNoteError,
    NoteNotFoundError,
    delete_coach_note,
    get_weekly_reviews,
    list_coach_notes,
    save_coach_note,
    update_coach_note,
)
from app.coach_tools.reads import (
    TREND_METRICS,
    InvalidDateError,
    InvalidMetricError,
    InvalidRangeError,
    get_day,
    get_goals,
    get_heart_rate,
    get_metric_trend,
)

__all__ = [
    "InvalidGoalError",
    "InvalidNoteError",
    "NoteNotFoundError",
    "delete_coach_note",
    "list_coach_notes",
    "get_weekly_reviews",
    "save_coach_note",
    "update_coach_note",
    "set_goal",
    "TREND_METRICS",
    "InvalidDateError",
    "InvalidMetricError",
    "InvalidRangeError",
    "JournalEntry",
    "get_day",
    "get_goals",
    "get_heart_rate",
    "get_insights",
    "get_metric_trend",
    "log_journal",
]
