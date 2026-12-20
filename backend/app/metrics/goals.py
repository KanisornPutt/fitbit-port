"""Goal progress (R2-16/R2-17): which metrics a goal can track and how far
along each goal is. Lives in the metrics layer so the dashboard's /api/goals
and coach_tools.get_goals report identical numbers."""

import json
from datetime import UTC, date, datetime, timedelta

from app.api._queries import (
    ALL_METRICS,
    VITALS_METRICS,
    cutoff_str,
    get_metric_series,
    metric_summary,
    today_str,
)
from app.metrics import heart_load
from app.metrics.service import sleep_minutes_by_night
from app.metrics.sleep import duration_minutes, main_sleep_by_night, night_date, time_in_bed_minutes

# Goal-only metrics that aren't plain daily series in ALL_METRICS:
# `sleep_minutes_per_night` (R2-16) is derived from sleep sessions, and
# `active_zone_minutes` (R2-17) is a WEEKLY goal: the target is a per-week
# total (WHO guideline: 150), progress is the Monday-start week to date.
SLEEP_GOAL_METRIC = "sleep_minutes_per_night"
# 0.13.x: `heart_load` is a weekly total too. Its target is a number, or NULL in the goals table =
# "follow my target" (this week's target from the heart load weeks), so it needs no extra column.
HEART_LOAD = "heart_load"
WEEKLY_METRICS = {"active_zone_minutes": "active_zone_minutes_total", HEART_LOAD: HEART_LOAD}
# RG-02: habit goals judged on a clock time, N nights a week. `target` is minutes after midnight.
BEDTIME = "bedtime"
WAKE_TIME = "wake_time"
TIME_METRICS = (BEDTIME, WAKE_TIME)
# RG-04 (D-G1): results, not habits. They are refused as goals and shown as context instead.
RESULT_METRICS = {
    "resting_heart_rate_bpm": "Resting heart rate",
    "heart_rate_variability_ms": "HRV",
}
# RG-02/RG-03b: the daily goals that may be judged "on N days a week".
# RG-13 (D-G14): zone minutes too, as a daily target next to the weekly total.
DAYS_PER_WEEK_METRICS = {"steps", "active_energy_kcal", "total_calories_kcal", SLEEP_GOAL_METRIC, "active_zone_minutes"}
# RG-13 (D-G12): the kinds of goal. At most one goal of each kind per metric.
EVERY_DAY, DAYS_A_WEEK, WEEKLY_TOTAL, NIGHTS_A_WEEK = "every_day", "days_a_week", "weekly_total", "nights_a_week"
_KIND_WORDS = {
    EVERY_DAY: "an every-day",
    DAYS_A_WEEK: "a days-a-week",
    WEEKLY_TOTAL: "a weekly-total",
    NIGHTS_A_WEEK: "a nights-a-week",
}
GOAL_METRICS = (ALL_METRICS - set(RESULT_METRICS)) | {SLEEP_GOAL_METRIC} | set(WEEKLY_METRICS) | set(TIME_METRICS)


def goal_kind(metric: str, days_per_week: int | None) -> str:
    """RG-13 / D-G12: every_day, days_a_week, weekly_total (zone minutes without N) or
    nights_a_week (bedtime, wake time). Follows from days_per_week, so it is never stored."""
    if metric in TIME_METRICS:  # RD-01: every day, or nights a week
        return EVERY_DAY if days_per_week is None else NIGHTS_A_WEEK
    if days_per_week is not None:
        return DAYS_A_WEEK
    return WEEKLY_TOTAL if metric in WEEKLY_METRICS else EVERY_DAY


def week_start(day: date) -> date:
    return day - timedelta(days=day.weekday())


def goal_series(conn, metric: str, days: int) -> list[tuple[str, float]]:
    """Daily (date, value) points for any goal metric. A weekly metric returns
    its underlying daily series (the per-day progress toward the weekly total)."""
    if metric == SLEEP_GOAL_METRIC:
        cutoff = cutoff_str(days)
        return [(d, v) for d, v in sleep_minutes_by_night(conn, days) if d >= cutoff]
    cutoff = cutoff_str(days)
    if metric == HEART_LOAD:
        loads = heart_load.day_loads(conn, date.fromisoformat(cutoff), date.fromisoformat(today_str()))
        return [(d, round(v["load"], 1)) for d, v in sorted(loads.items()) if v["load"] is not None]
    metric = WEEKLY_METRICS.get(metric, metric)
    return [(d, v) for d, v in get_metric_series(conn, metric, days) if d >= cutoff]


# Metrics where a lower value is the better one; every other goal metric is
# higher-is-better. Progress and goal-met both follow the direction.
# RG-04: none today (the direction code stays for a future goal); time goals are "lower" (earlier
# is better) but are judged on their own clock, not through goal_progress.
LOWER_IS_BETTER: set[str] = set()


def goal_direction(metric: str) -> str:
    return "lower" if metric in LOWER_IS_BETTER or metric in TIME_METRICS else "higher"


def goal_progress(current: float, target: float, direction: str) -> tuple[float, bool]:
    """(progress in [0, 1], met). Higher-is-better: current / target.
    Lower-is-better: target / current, so being above target reads as
    partial progress and at/below target as met."""
    if direction == "lower":
        met = current <= target
        progress = 1.0 if met else (target / current if current > 0 else 0.0)
    else:
        met = current >= target
        progress = current / target
    return max(0.0, min(1.0, progress)), met


PAST_WEEKS = 8


def past_weeks(conn, metric: str, target: float, weeks: int = PAST_WEEKS) -> list[dict]:
    """0.12.2 RPW-01: the last `weeks` completed Monday-to-Sunday weeks, oldest first, each
    judged against today's target: {start, end, daily (7 days), total, days_with_data, met}.
    A week with no synced day has total and met None."""
    today = date.fromisoformat(today_str())
    this_start = week_start(today)
    first = this_start - timedelta(weeks=weeks)
    series = dict(goal_series(conn, metric, (today - first).days + 1))
    out = []
    for w in range(weeks):
        start = first + timedelta(weeks=w)
        days = [(start + timedelta(days=i)).isoformat() for i in range(7)]
        values = [series[d] for d in days if series.get(d) is not None]
        total = round(sum(values), 2) if values else None
        met = goal_progress(total, target, "higher")[1] if total is not None and target else None
        out.append(
            {
                "start": days[0],
                "end": days[-1],
                "daily": [{"date": d, "value": series.get(d)} for d in days],
                "total": total,
                "days_with_data": len(values),
                "met": met,
            }
        )
    return out


def weekly_progress(conn, metric: str, target: float) -> dict:
    today = date.fromisoformat(today_str())
    start = week_start(today)
    series = dict(goal_series(conn, metric, 8 + today.weekday()))
    daily = [
        {"date": (start + timedelta(days=i)).isoformat(), "value": series.get((start + timedelta(days=i)).isoformat())}
        for i in range(7)
    ]
    values = [d["value"] for d in daily if d["value"] is not None]
    current = round(sum(values), 2) if values else None
    current_date = max((d["date"] for d in daily if d["value"] is not None), default=None)
    progress, met = (None, None)
    if current is not None and target:
        progress, met = goal_progress(current, target, "higher")
    return {
        "period": "week",
        "period_start": start.isoformat(),
        "daily": daily,
        "current": current,
        "current_date": current_date,
        "progress": progress,
        "met": met,
        # The week is open until Sunday ends: reaching the target settles it.
        "in_progress": not met,
        "past_weeks": past_weeks(conn, metric, target),
    }



def heart_load_progress(conn, target: float | None) -> dict:
    """The weekly-total progress of a heart load goal. `target` None = follows this week's target
    (each past week against its own); a number is judged the same for every week. Returns the
    weekly_progress shape plus `follow_target` and `effective_target` (this week's)."""
    weeks = heart_load.weeks_payload(conn, PAST_WEEKS + 1, with_recovery=False)["weeks"]
    this, past = weeks[-1], weeks[:-1]
    follow = target is None
    effective = this["target"] if follow else target

    def met_for(week: dict) -> bool | None:
        goal = week["target"] if follow else target
        if week["days_with_data"] == 0 or not goal:
            return None
        return goal_progress(week["total"], goal, "higher")[1]

    current = this["total"] if this["days_with_data"] else None
    progress = met = None
    if current is not None and effective:
        progress, met = goal_progress(current, effective, "higher")
    return {
        "period": "week",
        "period_start": this["start"],
        "daily": [{"date": d["date"], "value": d["load"]} for d in this["days"]],
        "current": current,
        "current_date": max((d["date"] for d in this["days"] if d["load"] is not None), default=None),
        "progress": progress,
        "met": met,
        "in_progress": not met,
        "past_weeks": [
            {
                "start": w["start"],
                "end": w["end"],
                "daily": [{"date": d["date"], "value": d["load"]} for d in w["days"]],
                "total": w["total"] if w["days_with_data"] else None,
                "days_with_data": w["days_with_data"],
                "met": met_for(w),
            }
            for w in past
        ],
        "follow_target": follow,
        "effective_target": effective,
        "target": effective,  # what the card shows: the number it is judged against this week
    }


# ---------------------------------------------------------------------------
# Time goals (RG-02/RG-03) and "days a week" daily goals (RG-03b)
# ---------------------------------------------------------------------------

RECENT_NIGHTS = 14


def _clock_minutes(hhmm: str) -> int:
    hours, minutes = hhmm.split(":")
    return int(hours) * 60 + int(minutes)


def time_is_hit(metric: str, minutes: int, target: int) -> bool:
    """RG-02 / D-G6: at or before the target. Bedtime runs on a noon-to-noon clock so 00:30
    is later than 23:00; wake time uses the plain midnight-to-midnight clock."""
    if metric == BEDTIME:
        return (minutes - 720) % 1440 <= (target - 720) % 1440
    return minutes <= target


def main_nights(conn, window_days: int) -> dict[str, dict]:
    """{wake date: main sleep} for the last `window_days`: the longest session per wake date
    (FR-023, D-N6), so a nap never becomes a night. Each carries start, end and stages."""
    rows = conn.execute(
        "SELECT start_time, end_time, payload_json FROM sleep_sessions WHERE end_time >= ? ORDER BY end_time",
        (cutoff_str(window_days),),
    ).fetchall()
    sessions = [
        {
            "night_date": night_date(end),
            "duration_minutes": duration_minutes(start, end),
            "start": start,
            "end": end,
            "stages": json.loads(payload_json).get("stages", []),
        }
        for start, end, payload_json in rows
    ]
    return main_sleep_by_night(sessions)


def sleep_in_bed_by_night(conn, days: int) -> dict[str, float]:
    """RG-05b: time in bed per night (the asleep figure is sleep_minutes_by_night)."""
    cutoff = cutoff_str(days)
    out = {}
    for night, session in main_nights(conn, days).items():
        if night >= cutoff:
            out[night] = time_in_bed_minutes(session["stages"]) or session["duration_minutes"]
    return out


def _night_times(metric: str, night: dict | None) -> tuple[str | None, str | None]:
    """(time, asleep_time) as "HH:MM": settle time and first non-awake stage for bedtime
    (D-G4), the session end for wake time (D-G5)."""
    if night is None:
        return None, None
    if metric == WAKE_TIME:
        return night["end"][11:16], None
    asleep = None
    for stage in sorted(night["stages"], key=lambda st: st["start"]):
        if stage["type"] != "AWAKE":
            asleep = stage["start"][11:16]
            break
    return night["start"][11:16], asleep


def _time_entry(metric: str, target: int, day: str, night: dict | None, today: str) -> dict:
    time, asleep = _night_times(metric, night)
    if day > today:
        status = "to_come"
    elif time is None:
        status = "to_come" if day == today else "no_data"
    else:
        status = "hit" if time_is_hit(metric, _clock_minutes(time), target) else "miss"
    return {"date": day, "time": time, "asleep_time": asleep, "status": status}


def _day_status(day: str, value: float | None, target: float, direction: str, today: str, accumulating: bool) -> str:
    if day > today:
        return "to_come"
    if value is None:
        return "to_come" if day == today else "no_data"
    met = goal_progress(value, target, direction)[1]
    if met:
        return "hit"
    # Today is still filling up unless it's already a hit.
    return "to_come" if day == today and accumulating else "miss"


def _week_days(start: date) -> list[str]:
    return [(start + timedelta(days=i)).isoformat() for i in range(7)]


def _week_summary(entries: list[dict], needed: int) -> dict:
    hits = sum(1 for e in entries if e["status"] == "hit")
    return {"hits": hits, "needed": needed, "met": hits >= needed}


def _week_result(start: date, key: str, entries: list[dict], needed: int) -> dict:
    """One past week: met is None when no day of it has data (D-G8)."""
    summary = _week_summary(entries, needed)
    if not any(e["status"] in ("hit", "miss") for e in entries):
        summary["met"] = None
    days = _week_days(start)
    return {"start": days[0], "end": days[-1], key: entries, **summary}


def _weekly_shape(entries: list[dict], needed: int, current: float | None, current_date: str | None, start: date) -> dict:
    summary = _week_summary(entries, needed)
    return {
        "period": "week",
        "period_start": start.isoformat(),
        **summary,
        "in_progress": not summary["met"],
        "current": current,
        "current_date": current_date,
        "progress": min(1.0, summary["hits"] / needed),
    }


def time_progress(conn, metric: str, target: int, needed: int) -> dict:
    """RG-03: a bedtime / wake time goal, judged on N nights of the Monday-to-Sunday week."""
    today = today_str()
    start = week_start(date.fromisoformat(today))
    first = start - timedelta(weeks=PAST_WEEKS)
    nights = main_nights(conn, (date.fromisoformat(today) - first).days + 1)

    def entries_for(days: list[str]) -> list[dict]:
        return [_time_entry(metric, target, d, nights.get(d), today) for d in days]

    week = entries_for(_week_days(start))
    recent_days = [(date.fromisoformat(today) - timedelta(days=RECENT_NIGHTS - 1 - i)).isoformat() for i in range(RECENT_NIGHTS)]
    recent = entries_for(recent_days)
    latest = next((e for e in reversed(recent) if e["time"] is not None), None)
    current = _clock_minutes(latest["time"]) if latest else None
    return {
        **_weekly_shape(week, needed, current, latest["date"] if latest else None, start),
        "nights": week,
        "recent": recent,
        "past_weeks": [
            _week_result(first + timedelta(weeks=w), "nights", entries_for(_week_days(first + timedelta(weeks=w))), needed)
            for w in range(PAST_WEEKS)
        ],
    }


def time_daily_progress(conn, metric: str, target: int) -> dict:
    """RD-01 / D-G18: an every-day bedtime / wake time goal: every night judged, the last 14
    nights shown. `hits` / `judged` count those 14; `met` is the latest night's verdict."""
    today = today_str()
    nights = main_nights(conn, RECENT_NIGHTS + 1)
    recent_days = [(date.fromisoformat(today) - timedelta(days=RECENT_NIGHTS - 1 - i)).isoformat() for i in range(RECENT_NIGHTS)]
    recent = [_time_entry(metric, target, d, nights.get(d), today) for d in recent_days]
    judged = [e for e in recent if e["status"] in ("hit", "miss")]
    hits = sum(1 for e in judged if e["status"] == "hit")
    latest = judged[-1] if judged else None
    return {
        "recent": recent,
        "hits": hits,
        "judged": len(judged),
        "current": _clock_minutes(latest["time"]) if latest else None,
        "current_date": latest["date"] if latest else None,
        "met": latest["status"] == "hit" if latest else None,
        "progress": hits / len(judged) if judged else None,
        "in_progress": False,
    }


def days_per_week_progress(conn, metric: str, target: float, needed: int) -> dict:
    """RG-03b: a daily goal judged on N days of the Monday-to-Sunday week."""
    today = today_str()
    start = week_start(date.fromisoformat(today))
    first = start - timedelta(weeks=PAST_WEEKS)
    window = (date.fromisoformat(today) - first).days + 1
    series = dict(goal_series(conn, metric, window))
    in_bed = sleep_in_bed_by_night(conn, window) if metric == SLEEP_GOAL_METRIC else {}
    direction = goal_direction(metric)
    accumulating = metric not in VITALS_METRICS and metric != SLEEP_GOAL_METRIC

    def entries_for(days: list[str]) -> list[dict]:
        out = []
        for d in days:
            value = series.get(d)
            entry = {"date": d, "value": value, "status": _day_status(d, value, target, direction, today, accumulating)}
            if metric == SLEEP_GOAL_METRIC:
                entry["in_bed_minutes"] = in_bed.get(d)
            out.append(entry)
        return out

    week = entries_for(_week_days(start))
    # current: the latest day with a value, as for a plain daily goal (it may be last week's Sunday).
    latest_date = max((d for d, v in series.items() if v is not None and d <= today), default=None)
    return {
        **_weekly_shape(week, needed, series.get(latest_date), latest_date, start),
        "daily": week,
        "past_weeks": [
            _week_result(first + timedelta(weeks=w), "daily", entries_for(_week_days(first + timedelta(weeks=w))), needed)
            for w in range(PAST_WEEKS)
        ],
    }


def with_progress(
    conn, goal_id: int, metric: str, target: float, created_at: str, days_per_week: int | None = None
) -> dict:
    base = {
        "id": goal_id,
        "metric": metric,
        "target": target,
        "days_per_week": days_per_week,
        "kind": goal_kind(metric, days_per_week),
        "created_at": created_at,
        "direction": goal_direction(metric),
        "period": "day",
        "period_start": None,
        "daily": None,
    }
    if metric in TIME_METRICS:
        if days_per_week is None:
            return {**base, **time_daily_progress(conn, metric, int(target))}
        return {**base, **time_progress(conn, metric, int(target), days_per_week)}
    if days_per_week is not None and metric in DAYS_PER_WEEK_METRICS:
        return {**base, **days_per_week_progress(conn, metric, target, days_per_week)}
    if metric == HEART_LOAD:
        return {**base, **heart_load_progress(conn, target)}
    if metric in WEEKLY_METRICS:
        return {**base, **weekly_progress(conn, metric, target)}
    if metric in ALL_METRICS:
        summary = metric_summary(conn, metric, 28)
    elif metric == SLEEP_GOAL_METRIC:
        points = [{"date": d, "value": v} for d, v in goal_series(conn, metric, 28)]
        summary = {"points": points, "latest": points[-1]["value"] if points else None}
    else:
        summary = None
    current = summary["latest"] if summary else None
    current_date = summary["points"][-1]["date"] if summary and summary["points"] else None
    direction = base["direction"]
    progress = None
    met = None
    if current is not None and target:
        progress, met = goal_progress(current, target, direction)
    # Daily-accumulating metrics (steps, energy, AZM) for today are still
    # filling up, so today's value isn't a final verdict. Vitals and sleep
    # are nightly readings and are final once synced.
    in_progress = (
        current_date == today_str() and metric not in VITALS_METRICS and metric != SLEEP_GOAL_METRIC
    )
    return {
        **base,
        "current": current,
        "current_date": current_date,
        "progress": progress,
        "met": met,
        "in_progress": in_progress,
    }


# ---------------------------------------------------------------------------
# Results (RG-05, D-G3): context next to the goals, never scored against a target
# ---------------------------------------------------------------------------

_RESULTS = (
    ("sleep_score", "Sleep score", "", "higher"),
    ("resting_heart_rate", "Resting heart rate", "bpm", "lower"),
    ("hrv", "HRV", "ms", "higher"),
)
_STEADY_BELOW = 0.03
_USUAL_MIN_VALUES = 7
_USUAL_DAYS = 28


def _average(values: list[float]) -> float | None:
    return round(sum(values) / len(values), 1) if values else None


def result_word(this_week: float | None, last_week: float | None, better: str) -> str | None:
    """steady / better / worse from the relative change (under 3% reads as steady)."""
    if this_week is None or last_week is None:
        return None
    if last_week == 0:
        change = 0.0 if this_week == 0 else (1.0 if this_week > 0 else -1.0)
    else:
        change = (this_week - last_week) / abs(last_week)
    if abs(change) < _STEADY_BELOW:
        return "steady"
    up = change > 0
    return "better" if up == (better == "higher") else "worse"


def results_block(conn) -> list[dict]:
    """Sleep score, resting heart rate and HRV: this week (Monday to today) against last week
    and the usual range, with a plain word. Reuses night_qualities and the vitals anomaly
    baselines; the sleep score's usual range is the mean +/- 1 SD of the 28 days before last week."""
    from statistics import pstdev

    from app.api._vital_meta import annotate_flags
    from app.metrics.service import compute_anomaly_flags
    from app.metrics.sleep_nightly import night_qualities

    today = date.fromisoformat(today_str())
    this_start = week_start(today)
    last_start = this_start - timedelta(weeks=1)
    usual_start = last_start - timedelta(days=_USUAL_DAYS)
    this_from, last_from, last_to = this_start.isoformat(), last_start.isoformat(), (this_start - timedelta(days=1)).isoformat()

    scores = {
        night: info["quality"]["score"]
        for night, info in night_qualities(conn, usual_start.isoformat(), today).items()
        if info.get("quality") and info["quality"].get("score") is not None
    }
    series = {"sleep_score": scores}
    for key, metric in (("resting_heart_rate", "resting_heart_rate_bpm"), ("hrv", "heart_rate_variability_ms")):
        # get_metric_series, so low-quality HRV nights are left out as everywhere else (RH-05).
        series[key] = dict(get_metric_series(conn, metric, (today - usual_start).days + 1))
    flags = annotate_flags(compute_anomaly_flags(conn))

    out = []
    for key, label, unit, better in _RESULTS:
        by_day = series[key]
        this_week = _average([v for d, v in by_day.items() if this_from <= d <= today.isoformat()])
        last_week = _average([v for d, v in by_day.items() if last_from <= d <= last_to])
        low = high = None
        if key == "sleep_score":
            history = [v for d, v in by_day.items() if usual_start.isoformat() <= d < last_from]
            if len(history) >= _USUAL_MIN_VALUES:
                mean, sd = sum(history) / len(history), pstdev(history)
                low, high = round(mean - sd, 1), round(mean + sd, 1)
        else:
            usual = flags.get("resting_heart_rate_bpm" if key == "resting_heart_rate" else "heart_rate_variability_ms", {}).get(
                "usual_range"
            )
            if usual:
                low, high = round(usual["low"], 1), round(usual["high"], 1)
        out.append(
            {
                "key": key,
                "label": label,
                "unit": unit,
                "better": better,
                "this_week": this_week,
                "last_week": last_week,
                "usual_low": low,
                "usual_high": high,
                "word": result_word(this_week, last_week, better),
            }
        )
    return out


# ---------------------------------------------------------------------------
# Writes, shared by the Goals API and the coach's set_goal tool (R4-07)
# ---------------------------------------------------------------------------


class InvalidGoalError(ValueError):
    """Unknown metric, a bad target or a bad days-a-week."""


UNSET = object()  # "leave days_per_week as it is" (None means "turn it off")


def _is_whole(value) -> bool:
    return not isinstance(value, bool) and isinstance(value, int | float) and float(value).is_integer()


def validate_goal(metric: str, target: float | None, days_per_week: int | None = None, follow_target: bool = False) -> None:
    if metric in RESULT_METRICS:
        raise InvalidGoalError(f"{RESULT_METRICS[metric]} is a result, not a habit, so it can't be a goal")
    if metric not in GOAL_METRICS:
        raise InvalidGoalError(f"unknown metric: {metric}")
    if follow_target:
        if metric != HEART_LOAD:
            raise InvalidGoalError("follow_target is only for the heart_load goal")
        if target is not None:
            raise InvalidGoalError("a goal that follows your target has no number of its own")
        if days_per_week is not None:
            raise InvalidGoalError(f"days_per_week isn't available for {metric}")
        return
    if isinstance(target, bool) or not isinstance(target, int | float):
        raise InvalidGoalError("target must be a number")
    if metric in TIME_METRICS:
        if not _is_whole(target) or not 0 <= target <= 1439:
            raise InvalidGoalError("target must be a time of day: whole minutes after midnight, 0 to 1439")
    elif not target > 0:
        raise InvalidGoalError("target must be greater than 0")
    if days_per_week is not None:
        if not _is_whole(days_per_week) or not 1 <= days_per_week <= 7:
            raise InvalidGoalError("days_per_week must be a whole number from 1 to 7")
        if metric not in TIME_METRICS and metric not in DAYS_PER_WEEK_METRICS:
            raise InvalidGoalError(f"days_per_week isn't available for {metric}")


GOAL_COLUMNS = "id, metric, target, created_at, days_per_week"
GOAL_ORDER = "ORDER BY position IS NULL, position, id"


def goal_rows(conn) -> list[dict]:
    """Every goal with its progress, in the saved order."""
    rows = conn.execute(f"SELECT {GOAL_COLUMNS} FROM goals {GOAL_ORDER}").fetchall()
    return [with_progress(conn, gid, metric, target, created, dpw) for gid, metric, target, created, dpw in rows]


def reorder_goals(conn, ids: list[int]) -> None:
    """Save the goal order. `ids` must be exactly the current set of goal ids."""
    current = {row[0] for row in conn.execute("SELECT id FROM goals")}
    if len(ids) != len(set(ids)) or set(ids) != current:
        raise InvalidGoalError("ids must list every current goal exactly once")
    conn.executemany("UPDATE goals SET position = ? WHERE id = ?", [(i, goal_id) for i, goal_id in enumerate(ids)])
    conn.commit()


def insert_goal(conn, metric: str, target: float | None, days_per_week: int | None = None) -> dict:
    """Create a goal (at the end of the order) and return it with its progress.
    The goal must already be validated. A heart load goal with target None follows the weekly target."""
    created_at = datetime.now(UTC).isoformat()
    if days_per_week is not None:
        days_per_week = int(days_per_week)
    if metric in TIME_METRICS:
        target = int(target)
    if target is None:  # only a heart load goal may have no number: NULL in the table = follow
        validate_goal(metric, None, days_per_week, follow_target=True)
    check_kind_free(conn, metric, days_per_week)
    cursor = conn.execute(
        "INSERT INTO goals (metric, target, created_at, days_per_week, position) "
        "VALUES (?, ?, ?, ?, (SELECT COALESCE(MAX(position), -1) + 1 FROM goals))",
        (metric, target, created_at, days_per_week),
    )
    conn.commit()
    return with_progress(conn, cursor.lastrowid, metric, target, created_at, days_per_week)


def _metric_rows(conn, metric: str) -> list[tuple]:
    """The metric's goal rows, newest first."""
    return conn.execute(
        f"SELECT {GOAL_COLUMNS} FROM goals WHERE metric = ? ORDER BY created_at DESC, id DESC", (metric,)
    ).fetchall()


def check_kind_free(conn, metric: str, days_per_week: int | None) -> None:
    """RG-13: refuse a second goal of the same metric and kind (existing duplicates are left alone)."""
    kind = goal_kind(metric, days_per_week)
    if any(goal_kind(metric, row[4]) == kind for row in _metric_rows(conn, metric)):
        raise InvalidGoalError(f"You already have {_KIND_WORDS[kind]} {metric.replace('_', ' ')} goal; edit it instead")


def reference_goal(conn, metric: str) -> dict | None:
    """RG-15 / D-G15: the one goal that stands for a metric where a single line is shown: the
    newest every-day goal (weekly total for zone minutes), else the newest days-a-week goal, else None."""
    rows = _metric_rows(conn, metric)
    plain = (WEEKLY_TOTAL if metric in WEEKLY_METRICS else EVERY_DAY,)
    for wanted in (plain, (DAYS_A_WEEK, NIGHTS_A_WEEK)):
        for gid, m, target, created, dpw in rows:
            if goal_kind(m, dpw) in wanted:
                return {"id": gid, "metric": m, "target": target, "created_at": created,
                        "days_per_week": dpw, "kind": goal_kind(m, dpw)}
    return None


def resolve_goal(conn, metric: str, kind: str | None) -> tuple[dict | None, str | None]:
    """RG-16 / D-G16: which goal the coach changes. (goal with progress, None) when one is found;
    (None, kind to create) when not. With a kind: that kind's goal. Without: the metric's only goal;
    none means create the default kind; two or more raises InvalidGoalError asking which."""
    rows = _metric_rows(conn, metric)
    if kind is not None:
        for row in rows:
            if goal_kind(metric, row[4]) == kind:
                return with_progress(conn, *row), None
        return None, kind
    if not rows:
        return None, None
    if len(rows) == 1:
        return with_progress(conn, *rows[0]), None
    kinds = " and ".join(sorted({goal_kind(metric, r[4]) for r in rows}))
    raise InvalidGoalError(
        f"You have more than one {metric.replace('_', ' ')} goal ({kinds}); say which kind to change with kind="
    )


def update_goal(
    conn, goal_id: int, *, target: float | None = None, days_per_week=UNSET, follow_target: bool | None = None
) -> dict:
    """Change a goal's target and/or N (days a week); never its kind (RG-13). The merged
    result is validated like a new goal. Raises LookupError if the goal doesn't exist.
    A heart load goal: `follow_target=True` makes it follow the weekly target (stored as NULL);
    a `target` number (without follow_target) makes it a fixed number again."""
    row = conn.execute("SELECT metric, target, days_per_week, created_at FROM goals WHERE id = ?", (goal_id,)).fetchone()
    if row is None:
        raise LookupError("goal not found")
    metric, current_target, current_days, created_at = row
    if follow_target and metric != HEART_LOAD:
        raise InvalidGoalError("follow_target is only for the heart_load goal")
    new_days = current_days if days_per_week is UNSET else days_per_week
    if metric == HEART_LOAD and follow_target:
        if target is not None:
            raise InvalidGoalError("a goal that follows your target has no number of its own")
        new_target, follow = None, True
    else:
        new_target = current_target if target is None else target
        follow = metric == HEART_LOAD and new_target is None  # still following: nothing was changed
        if follow and follow_target is False:
            raise InvalidGoalError("give a target number to stop following your weekly target")
    validate_goal(metric, new_target, new_days, follow_target=follow)
    if goal_kind(metric, new_days) != goal_kind(metric, current_days):  # RG-13 / D-G13
        raise InvalidGoalError(
            "A goal can't change kind; add the other kind and delete this one"
        )
    if metric in TIME_METRICS:
        new_target = int(new_target)
    if new_days is not None:
        new_days = int(new_days)
    conn.execute("UPDATE goals SET target = ?, days_per_week = ? WHERE id = ?", (new_target, new_days, goal_id))
    conn.commit()
    return with_progress(conn, goal_id, metric, new_target, created_at, new_days)


def update_goal_target(conn, goal_id: int, metric: str, target: float, created_at: str) -> dict:
    return update_goal(conn, goal_id, target=target)
