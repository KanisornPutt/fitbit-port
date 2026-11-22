"""coach_tools (FR-029): the shared tools layer used by both the MCP server
(FR-030) and the in-dashboard chat (FR-033), with no MCP- or Anthropic-specific
code inside it.

Only `log_journal` exists today (Phase 4's pulled-forward slice of Phase 6).
The rest of FR-029's functions (get_today_summary, get_sleep, get_vitals,
get_trends, get_flags, compare_periods, get_workouts, get_insights, get_goals,
set_goal, save_coach_note) land in Phase 6, once baselines/flags exist.
"""

from app.coach_tools.journal import JournalEntry, log_journal

__all__ = ["JournalEntry", "log_journal"]
