"""`get_insights` (R4-19, FR-029): what the Insights page computes, as one
compact plain-words summary for the coach, plus a week-vs-week comparison.

Read-only, daily summaries only (FR-037). Reuses `metrics.service.compute_insights`
so the coach and the Insights page never disagree. Output stays under ~2 KB.
"""

from app.coach_tools.reads import _today, get_metric_trend
from app.db.session import get_connection
from app.metrics.config import load_config
from app.metrics.service import compute_insights

_FACTOR_WORDS = {
    "caffeine": "caffeine",
    "alcohol": "alcohol",
    "late_meal": "a late meal",
    "stress": "a stressful day",
    "gym": "a gym day",
}
_METRIC_WORDS = {
    "heart_rate_variability_ms": "HRV",
    "resting_heart_rate_bpm": "resting HR",
}
# Below this |r| a correlation is too weak to bring up.
MIN_ABS_R = 0.2
MAX_CORRELATIONS = 4
# metric key, label, unit, decimals, accumulates through the day
_WEEK_METRICS = (
    ("sleep", "sleep", "h", 1, False),
    ("rhr", "resting HR", "bpm", 1, False),
    ("hrv", "HRV", "ms", 0, False),
    ("steps", "steps", "", 0, True),
)


def _mean(values: list[float]) -> float | None:
    return sum(values) / len(values) if values else None


def week_vs_week() -> list[dict]:
    """Average of the last 7 days vs the 7 before, for sleep, resting HR, HRV and
    steps. A week with no data gives null; today's partial steps are left out."""
    out = []
    today = _today().isoformat()
    for key, label, unit, digits, accumulates in _WEEK_METRICS:
        trend = get_metric_trend(key, 14)
        days = sorted(trend["values"].items())
        if accumulates:  # drop today (partial) so both weeks are complete days
            days = [(d, v) for d, v in days if d != today]
        this_week = [v for _, v in days[-7:] if v is not None]
        last_week = [v for _, v in days[-14:-7] if v is not None]
        a, b = _mean(this_week), _mean(last_week)
        out.append(
            {
                "metric": label,
                "unit": unit,
                "digits": digits,
                "this_week": a,
                "last_week": b,
                "days_this_week": len(this_week),
                "days_last_week": len(last_week),
            }
        )
    return out


def _fmt(value: float, digits: int, unit: str) -> str:
    if unit == "h":
        total = round(value * 60)
        return f"{total // 60}h {total % 60:02d}m"
    text = f"{value:,.{digits}f}"
    return f"{text} {unit}".strip()


def _week_line(item: dict) -> str:
    a, b = item["this_week"], item["last_week"]
    label, unit, digits = item["metric"], item["unit"], item["digits"]
    if a is None or b is None or item["days_this_week"] < 3 or item["days_last_week"] < 3:
        return f"{label}: not enough days with data to compare the two weeks."
    return (
        f"{label}: {_fmt(a, digits, unit)} avg this week ({item['days_this_week']} days) vs "
        f"{_fmt(b, digits, unit)} the week before ({item['days_last_week']} days)."
    )


def _correlation_lines(rows: list[dict], min_n: int) -> list[str]:
    usable = [r for r in rows if r["sufficient"] and r["r"] is not None and abs(r["r"]) >= MIN_ABS_R]
    usable.sort(key=lambda r: -abs(r["r"]))
    lines = []
    for row in usable[:MAX_CORRELATIONS]:
        higher = row["r"] > 0
        strength = "clearly" if abs(row["r"]) >= 0.5 else "somewhat"
        lines.append(
            f"- After {_FACTOR_WORDS.get(row['factor'], row['factor'])}, next-day "
            f"{_METRIC_WORDS.get(row['metric'], row['metric'])} tends to be {strength} "
            f"{'higher' if higher else 'lower'} (r={row['r']:+.2f}, {row['n']} journal days). "
            "A pattern, not proof of cause."
        )
    if not lines:
        enough = [r for r in rows if r["sufficient"]]
        if enough:
            lines.append(f"- No journal habit shows a clear link yet ({enough[0]['n']} journal days checked).")
        else:
            n = max((r["n"] for r in rows), default=0)
            lines.append(f"- Not enough journal days yet to compare habits ({n} so far, need {min_n}).")
    return lines


def _training_line(load: dict) -> str:
    if not load["valid"]:
        return "Training load vs recovery: not enough data yet."
    text = f"Training load is {load['load_trend']} and recovery is {load['recovery_trend']}."
    if load["overreaching"]:
        text += " Load up with recovery down: worth paying attention to (more rest or easier days)."
    return "Training load vs recovery: " + text


def _sedentary_line(sed: dict) -> str:
    days = sed["current_streak_days"]
    limit = sed["threshold_minutes"]
    if sed["flagged"]:
        return f"Sedentary: {days} days in a row above {limit} sedentary minutes a day (worth paying attention to)."
    return f"Sedentary: no streak of long sedentary days (current run: {days}; the limit is {limit} min a day)."


def get_insights() -> dict:
    """Plain-words summary of patterns across many days. Returns {"summary": str}."""
    cfg = load_config()
    with get_connection() as conn:
        data = compute_insights(conn, cfg)
    min_n = cfg["journal_correlation"]["min_sample_size"]
    lines = ["Habits and next-day metrics (from the journal):"]
    lines += _correlation_lines(data["journal_correlations"], min_n)
    lines.append(_sedentary_line(data["sedentary"]))
    lines.append(_training_line(data["training_load"]))
    lines.append("This week vs last week (daily averages):")
    lines += ["- " + _week_line(item) for item in week_vs_week()]
    lines.append("Daily summaries only; flags and patterns are not a diagnosis.")
    return {"summary": "\n".join(lines)}
