"""`get_insights` (R4-19, FR-029): what the Insights page computes, as one
compact plain-words summary for the coach, plus a week-vs-week comparison.

Read-only, daily summaries only (FR-037). Reuses `metrics.service.compute_insights`
so the coach and the Insights page never disagree. Output stays under ~2 KB.
"""

from app.coach_tools.reads import _today, get_metric_trend
from app.db.session import get_connection
from app.metrics.config import load_config
from app.metrics.service import compute_hrv_trend, compute_insights

# Journal factors: "After <words>". Automatic factors say how they pair with the metric.
_FACTOR_WORDS = {
    "caffeine": "caffeine",
    "alcohol": "alcohol",
    "late_meal": "a late meal",
    "stress": "a stressful day",
    "gym": "a gym day",
    "workout_day": "workout days",
    "very_active_day": "very active days",
}
_SLEEP_FACTOR_WORDS = {"short_sleep": "nights with short sleep", "late_bedtime": "nights with a late bedtime"}
_METRIC_WORDS = {
    "heart_rate_variability_ms": ("HRV", "ms"),
    "resting_heart_rate_bpm": ("resting HR", "bpm"),
}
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


def _finding_line(row: dict) -> str:
    label, unit = _METRIC_WORDS.get(row["metric"], (row["metric"], ""))
    size = abs(row["diff"])
    amount = f"{size:.0f}" if size >= 10 else f"{size:.1f}"
    direction = "higher" if row["diff"] > 0 else "lower"
    counts = f"({row['n_yes']} vs {row['n_no']} nights)"
    if row["factor"] in _SLEEP_FACTOR_WORDS:
        return (
            f"- On {_SLEEP_FACTOR_WORDS[row['factor']]}, {label} tends to be {amount} {unit} "
            f"{direction} that night {counts}."
        )
    words = _FACTOR_WORDS.get(row["factor"], row["factor"])
    tail = " (from the journal)" if row.get("source") == "journal" else ""
    return f"- After {words}, next-night {label} tends to be {amount} {unit} {direction} {counts}{tail}."


def _correlation_lines(rows: list[dict], min_n: int, min_group: int) -> list[str]:
    # RH-06: the same "clear" rule as the Insights card (beats chance, big enough).
    usable = [r for r in rows if r.get("clear")]
    usable.sort(key=lambda r: -abs(r["r"] or 0))
    unclear = sum(1 for r in rows if r["sufficient"] and not r.get("clear"))
    lines = [_finding_line(r) for r in usable[:MAX_CORRELATIONS]]
    if lines:
        if unclear:
            lines.append(f"- {unclear} other habit/metric pairs were checked with no clear link yet (don't mention them as findings).")
        lines.append(
            "- Patterns in their own data, not proof of cause. Many habits are checked, so treat a "
            "single finding as worth watching."
        )
        return lines
    if any(r["sufficient"] for r in rows):
        return [f"- No habit or routine shows a clear link yet ({unclear} checked; none beats chance)."]
    n = max((r["n"] for r in rows), default=0)
    return [
        f"- Not enough days yet to compare habits ({n} days with a next-night value so far; "
        f"need {min_n} and at least {min_group} yes days and {min_group} no days for each habit)."
    ]


_STEADINESS_WORDS = {
    "steady": "steady (this week's swings are within their usual)",
    "less_steady": "less steady than usual (nightly HRV swinging more than their usual; often goes with "
    "stress, poor sleep or getting ill; information, not an alarm)",
    "not_enough_nights": "not enough nights this week to say (needs 5 of the last 7)",
    "not_enough_history": "not enough history yet to say what is usual (needs about 30 nights)",
}


# The same verdict the Vitals page shows (RV-06), so chat and page agree.
HRV_VERDICT_WORDS = {
    "bouncing_back": "bouncing back: the last 3 nights are back in or above their normal range and the "
    "7-day average is still catching up (don't call their HRV low)",
    "still_low": "still low: both the last 3 nights and the 7-day average are below their normal range",
    "dipping": "dipping: the last 3 nights are below their normal range while the 7-day average isn't "
    "(a quiet heads-up that is often chance, not a warning)",
    "normal": "normal: the 7-day average is inside their normal range and the last 3 nights are not below it",
    "above_usual": "above usual: the 7-day average is above their normal range (higher isn't always better)",
}


def _hrv_lines(trend: dict) -> list[str]:
    lines = []
    if trend["verdict"]:
        lines.append(
            f"HRV verdict (as on the Vitals page): {HRV_VERDICT_WORDS[trend['verdict']]}. "
            f"Last 3 nights average {trend['recent']['avg_ms']:.0f} ms."
        )
    if trend["avg_7d_ms"] is None:
        lines.append("HRV trend: not enough recent nights for a 7-day average (needs 3 of the last 7).")
    else:
        text = f"HRV trend: 7-day average {trend['avg_7d_ms']:.0f} ms"
        if trend["position"]:
            text += (
                f", {trend['position']} their normal range "
                f"({trend['range_low_ms']:.0f}-{trend['range_high_ms']:.0f} ms)"
                if trend["position"] != "inside"
                else f", inside their normal range ({trend['range_low_ms']:.0f}-{trend['range_high_ms']:.0f} ms)"
            )
        if trend["position"] == "below" and trend["days_below"] > 1:
            text += f", for {trend['days_below']} days"
        lines.append(text + ".")
    lines.append("HRV steadiness: " + _STEADINESS_WORDS[trend["steadiness"]["status"]] + ".")
    return lines


_NAP_METRIC_WORDS = {  # metric: (what, when, unit)
    "asleep_minutes": ("time asleep", "the night before", "min"),
    "sleep_score": ("sleep score", "the night before", "points"),
    "recovery": ("recovery", "that morning", "points"),
}


def _nap_lines(naps: dict) -> list[str]:
    """RN-04: naps against the night before and that morning's recovery, clear findings only."""
    head = f"Naps: {naps['nap_days']} days with a nap out of {naps['days']} recent days with sleep data (naps are never counted in sleep figures)."
    clear = [r for r in naps["rows"] if r.get("clear")]
    if not clear:
        if any(r["sufficient"] for r in naps["rows"]):
            return [head, "- No clear link yet between naps and the night before or recovery (don't present one)."]
        return [head, "- Not enough nap days yet to compare (needs at least 5 nap days and 5 without)."]
    lines = [head]
    for r in clear:
        what, when, unit = _NAP_METRIC_WORDS[r["metric"]]
        size = abs(r["diff"])
        lower = r["diff"] < 0
        lines.append(
            f"- On nap days, {what} {when} tends to be {size:.0f} {unit} {'lower' if lower else 'higher'} "
            f"({r['n_yes']} nap days vs {r['n_no']} without): a nap may be catching up."
        )
    lines.append("- A pattern in their own data, not proof of cause; a single nap is not a problem.")
    return lines


_STATUS_WORDS = {
    "under": "under their usual",
    "maintaining": "maintaining (about their usual)",
    "building": "building fitness (above their usual)",
    "too_much": "too much too fast (well above their usual)",
}


def _finding_text(finding: dict, normal: float) -> str:
    pct, scores = finding["pct"], finding["recovery"]
    shown = ", ".join(str(s) for s in scores)
    if finding["kind"] == "spike_recovery_dropping":
        return (
            f"Load spike with recovery dropping: {pct}% of their usual week, and recovery below their normal "
            f"(about {normal:.0f}) on most of the last {len(scores)} scored days ({shown}). Worth paying attention "
            "to: the risk of overdoing it goes up, so easier days are worth suggesting."
        )
    if finding["kind"] == "high_recovering_well":
        return (
            f"Load high but recovering well: {pct}% of their usual week, with recovery at or above normal "
            f"(last scores {shown}). Good news: they are coping with the extra work."
        )
    weeks = ", ".join(f"{p}%" for p in finding["weeks_pct"])
    return f"Below their usual for 3 weeks in a row ({weeks}): their fitness may be slipping if that is not on purpose."


def _training_lines(load: dict, normal: float = 70) -> list[str]:
    """Heart load (our own, from the heart rate; not calories, not Google's Cardio Load): this week
    against the usual week, the last weeks, and any finding."""
    weeks = load["weeks"]
    if not weeks:
        return ["Heart load: not available."]
    cur = weeks[-1]
    lines = []
    if cur["target"] is None:
        lines.append(
            "Heart load: no usual week yet (it needs 3 earlier weeks with heart rate on 4 or more days each); "
            f"this week so far {cur['total']:.0f}."
        )
    else:
        lines.append(
            f"Heart load this week so far: {cur['total']:.0f} of a usual {cur['target']:.0f} ({cur['pct']}%), "
            f"heading for {_STATUS_WORDS[cur['status']]}; {cur['days_left']} days left after today."
        )
    done = [w for w in weeks[:-1] if w["pct"] is not None][-4:]
    if done:
        lines.append("- Last weeks, as % of their usual (oldest first): " + ", ".join(f"{w['pct']}%" for w in done) + ".")
    shown = [(w, w["finding"]) for w in weeks if w["finding"]]
    for w, finding in shown[-2:]:
        lines.append(f"- Week of {w['start']}: " + _finding_text(finding, load.get("recovery_normal", normal)))
    if not shown:
        lines.append("- No load-versus-recovery finding in the last 8 weeks.")
    return lines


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
        hrv_trend = compute_hrv_trend(conn, 1, cfg)
    jc = cfg["journal_correlation"]
    lines = _hrv_lines(hrv_trend)
    lines.append("What moves HRV and resting HR (habits and routines from their own data):")
    lines += _correlation_lines(data["journal_correlations"], jc["min_sample_size"], jc["min_per_group"])
    lines += _nap_lines(data["naps"])
    lines.append(_sedentary_line(data["sedentary"]))
    lines += _training_lines(data["training_load"], cfg["recovery_score"]["centre"])
    lines.append("This week vs last week (daily averages):")
    lines += ["- " + _week_line(item) for item in week_vs_week()]
    lines.append("Daily summaries only; flags and patterns are not a diagnosis.")
    return {"summary": "\n".join(lines)}
