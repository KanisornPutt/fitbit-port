"""Builders for the coach's MCP resources (R4-05, FR-031): `profile_me`,
`summary_week` and `coaching_guide` (R4-18). Plain functions over `get_day` / `get_goals` / `journal_options`
(no MCP code); mcp_server/server.py just serves their output.

Both are compact on purpose (the model reads them on every use) and, like
every coach tool, daily summaries only (FR-037). Missing data is spelled out
("no data", "not synced yet"), never shown as 0 (FR-036).
"""

import json
from datetime import timedelta
from pathlib import Path

from app.coach_tools.journal import journal_options
from app.coach_tools.reads import VITAL_KEYS, _today, get_day, get_goals
from app.metrics.goals import SLEEP_GOAL_METRIC

SUMMARY_DAYS = 7
PLAYBOOK_PATH = Path(__file__).with_name("playbook.md")


def coaching_guide() -> str:
    """The coaching playbook (R4-18), read from playbook.md. Served as the MCP
    resource `guide://coaching` and appended to the dashboard chat's system prompt."""
    return PLAYBOOK_PATH.read_text(encoding="utf-8").strip()


def hm(minutes: float | None) -> str | None:
    """Minutes as '7h 15m' text, the format coach answers use."""
    if minutes is None:
        return None
    total = round(minutes)
    return f"{total // 60}h {total % 60:02d}m"


def profile_me() -> str:
    """Compact JSON: active goals, sleep target, each vital's usual range and
    the journal vocabulary."""
    goals_out = []
    sleep_target = None
    for goal in get_goals()["goals"]:
        if goal["metric"] == SLEEP_GOAL_METRIC:
            sleep_target = hm(goal["target"])
            continue
        goals_out.append(
            {
                "metric": goal["metric"],
                "target": goal["target"],
                "unit": goal["unit"],
                "period": goal["period"],
                "direction": goal["direction"],
            }
        )
    vitals = get_day("today")["vitals"]
    options = journal_options()
    profile = {
        "goals": goals_out,
        "sleep_target": sleep_target,
        "usual_ranges": {key: vitals[key]["usual"] for key in VITAL_KEYS},
        "usual_ranges_note": "[low, high] in the user's own data; null = not enough history yet",
        "journal": {
            "mood_scale": {str(m["value"]): m["label"] for m in options["moods"]},
            "feelings": options["mood_tags"],
            "factors": [f["id"] for f in options["factors"]],
            "habits": [h["id"] for h in options["habits"]],
        },
    }
    return json.dumps(profile, separators=(",", ":"))


def _reason(day: dict, field: str) -> str:
    for item in day["missing"]:
        if item["field"] == field:
            return item["reason"]
    return "no data"


def _week_line(day: dict) -> str:
    sleep = day["sleep"]
    minutes = sleep["asleep_min"] if sleep else None
    parts = [
        f"sleep {hm(minutes)}" if minutes is not None else f"sleep {_reason(day, 'sleep')}",
    ]
    if sleep and sleep.get("score") is not None:
        parts[0] += f" (score {sleep['score']})"
    parts += [
        f"recovery {round(day['recovery'])}" if day["recovery"] is not None else f"recovery {_reason(day, 'recovery')}",
    ]
    if day["steps"] is not None:
        parts.append(f"steps {day['steps']:,}" + (" so far" if day.get("in_progress") else ""))
    else:
        parts.append(f"steps {_reason(day, 'steps')}")
    journal = day["journal"]
    parts.append(f"mood {journal['mood_label']}" if journal else "mood not logged")
    if day["flags"]:
        parts.append("flags: " + ", ".join(f"{f['metric']} {f['side']}" for f in day["flags"]))
    return f"{day['date']}: " + "; ".join(parts)


def summary_week() -> str:
    """Plain text, one line per day for the last 7 local days (oldest first)."""
    today = _today()
    lines = [
        _week_line(get_day((today - timedelta(days=offset)).isoformat()))
        for offset in range(SUMMARY_DAYS - 1, -1, -1)
    ]
    header = (
        f"Last {SUMMARY_DAYS} days up to {today.isoformat()} "
        "(daily summaries; flags = worth paying attention to, not a diagnosis):"
    )
    return "\n".join([header, *lines])
