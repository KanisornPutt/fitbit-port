"""Read-only coach tools (R4-01..R4-03, FR-029): `get_day`, `get_metric_trend`
and `get_goals`.

Plain Python, no MCP- or Anthropic-specific code. Everything here is a thin
shaping layer over the same functions the dashboard uses (app.api._queries,
app.metrics.service / goals / sleep), so the coach and the dashboard never
disagree. All output is a daily summary (FR-037): no intraday steps or sleep-stage
timelines ever leave this module. Heart rate through the day comes in two sizes (0.13):
`get_day` carries an hourly summary and the day's dips; only `get_heart_rate` returns
minute or 5-minute rows, for one asked-about time range.

Conventions
- Dates are local civil dates (settings.timezone), `YYYY-MM-DD`. `get_day`
  also accepts "today" and "yesterday". A night belongs to the day you woke
  up (FR-023), so "Tuesday's sleep" is the night ending Tuesday morning.
- Missing data is `null`, never 0 (FR-036). `get_day` adds a `missing` list
  with a reason per field: "not synced yet" for today / yesterday, otherwise
  "not recorded" (and "not logged" for the journal).
- Only the longest session of a night counts as that night's sleep (naps are
  dropped), the same rule as the Sleep page.
"""

import json
import sqlite3
from datetime import date, datetime, timedelta

from app import rhythm
from app.api._queries import VITALS_METRICS, get_metric_series, hrv_quality, today_str
from app.api._vital_meta import annotate_flags
from app.coach_tools.journal import MOODS, factors_for_dates, mood_tags_for_dates
from app.db.session import get_connection
from app.metrics import anomaly, baselines
from app.metrics import goals as goal_metrics
from app.metrics.config import load_config
from app.metrics import heart_load, hr_zones
from app.metrics.daytime_hr import clock, hourly_summary, load_day, minute_detail_state, minute_rows
from app.metrics.early_warning import early_warning_by_day
from app.metrics.service import compute_anomaly_flags, compute_hrv_trend, recovery_by_day
from app.metrics.sleep import (
    asleep_minutes,
    duration_minutes,
    main_sleep_by_night,
    night_date,
    night_sleep_minutes,
    stage_minutes,
    time_in_bed_minutes,
)
from app.metrics.sleep_nightly import night_qualities

MAX_TREND_DAYS = 90
MIN_TREND_DAYS = 1
_NOTE_MAX_CHARS = 500

# Coach-facing vital names -> stored metric names.
VITAL_KEYS = {
    "rhr": "resting_heart_rate_bpm",
    "hrv": "heart_rate_variability_ms",
    "spo2": "oxygen_saturation_avg_pct",
    "breathing_rate": "respiratory_rate_breaths_per_min",
    "skin_temp": "skin_temp_nightly_celsius",
}

# Trend metrics: name -> (unit, one-line meaning). The one list the MCP tool
# description, the validation error and the docs all draw from.
TREND_METRICS: dict[str, tuple[str, str]] = {
    "sleep": ("hours", "time asleep per night (main sleep, awake time excluded)"),
    "rhr": ("bpm", "resting heart rate"),
    "hrv": ("ms", "heart rate variability"),
    "spo2": ("%", "average blood oxygen saturation during sleep"),
    "breathing_rate": ("breaths/min", "respiratory rate during sleep"),
    "skin_temp": ("celsius", "nightly skin temperature"),
    "steps": ("steps", "daily step total"),
    "azm": ("minutes", "daily active zone minutes"),
    "recovery": ("score 0-100", "locally computed recovery score (HRV, RHR, sleep vs baseline); about 70 is a normal day"),
    "sleep_score": ("score 0-100", "our own nightly sleep score (not Fitbit's): duration, continuity, restoration, depth, regularity; null for unscored nights"),
    "felt_rating": ("1-5", "how the day felt, from the journal (1 unpleasant .. 5 pleasant)"),
}
# Cumulative-through-the-day metrics: today's value is partial.
_ACCUMULATING = {"steps", "azm"}


class InvalidDateError(ValueError):
    """A date the tool can't use: unparseable or in the future."""


class InvalidMetricError(ValueError):
    """A metric name outside TREND_METRICS."""

    def __init__(self, metric: str):
        super().__init__(f"Unknown metric {metric!r}. Valid metrics: {', '.join(TREND_METRICS)}")
        self.metric = metric


def _today() -> date:
    return date.fromisoformat(today_str())


def _round(value: float | int | None, places: int = 2):
    return None if value is None else round(value, places)


def _clock(iso: str) -> str:
    """'HH:MM' of an ISO timestamp already in local time."""
    return iso[11:16]


# --------------------------------------------------------------------------
# Sleep


def _main_sleep(conn: sqlite3.Connection, day: str) -> dict | None:
    """The main sleep of the night ending `day`: the longest session with that
    wake date, with its stage list parsed."""
    rows = conn.execute(
        "SELECT start_time, end_time, payload_json FROM sleep_sessions "
        "WHERE substr(end_time, 1, 10) = ?",
        (day,),
    ).fetchall()
    sessions = []
    for start, end, payload_json in rows:
        sessions.append(
            {
                "night_date": night_date(end),
                "duration_minutes": duration_minutes(start, end),
                "start_time": start,
                "end_time": end,
                "stages": json.loads(payload_json).get("stages", []),
            }
        )
    return main_sleep_by_night(sessions).get(day)


def _sleep_score_block(entry: dict | None) -> dict:
    """The score fields of get_day's sleep block from `night_qualities` (the same figures
    /api/sleep shows): score, band, parts as "points/max", what lost most, bedtime vs usual
    and the full awakenings. Compact: no ranges, only the worst few measures."""
    if entry is None:
        return {}
    metrics, q = entry["metrics"], entry["quality"]
    out: dict = {}
    if metrics:
        awake = {"count": metrics["full_awakenings"], "min": round(metrics["full_awakening_min"])}
        out["full_awakenings"] = awake
        out["interruptions"] = awake  # alias, kept for one release
    if not q:
        return out
    out.update(
        score=q["score"],
        band=q["band"],
        parts={
            p["key"]: None if p["points"] is None else f"{round(p['points'])}/{p['max']}" for p in q["parts"]
        },
        most_lost=q["most_lost"],
        bedtime_offset_min=q["bedtime_offset_minutes"],
        bedtime_note=q["bedtime_note"],
    )
    worst = [m for m in q["measures"] if m["verdict"] in ("Low", "Fair") and m["part"]]
    worst.sort(key=lambda m: m["verdict"] != "Low")
    out["worst_measures"] = [
        {"key": m["key"], "value": m["value"], "unit": m["unit"], "verdict": m["verdict"]} for m in worst[:3]
    ]
    return out


def _asleep_hours_by_night(conn: sqlite3.Connection, lookback_days: int) -> dict[str, float]:
    cutoff = (_today() - timedelta(days=lookback_days)).isoformat()
    rows = conn.execute(
        "SELECT start_time, end_time, payload_json FROM sleep_sessions WHERE end_time >= ?",
        (cutoff,),
    ).fetchall()
    sessions = [
        {
            "night_date": night_date(end),
            "duration_minutes": duration_minutes(start, end),
            "stages": json.loads(payload_json).get("stages", []),
        }
        for start, end, payload_json in rows
    ]
    out = {}
    for night, session in main_sleep_by_night(sessions).items():
        out[night] = night_sleep_minutes(session) / 60
    return out


# --------------------------------------------------------------------------
# get_day


def _parse_day(day: str) -> date:
    key = str(day).strip().lower()
    today = _today()
    if key == "today":
        return today
    if key == "yesterday":
        return today - timedelta(days=1)
    try:
        parsed = date.fromisoformat(key)
    except ValueError as exc:
        raise InvalidDateError(
            f"Invalid date {day!r}: use YYYY-MM-DD, 'today' or 'yesterday'"
        ) from exc
    if parsed > today:
        raise InvalidDateError(f"Date {parsed.isoformat()} is in the future (today is {today.isoformat()})")
    return parsed


def _vitals_block(conn, day: str, usual: dict[str, dict], latest_dates: dict[str, str]) -> tuple[dict, list]:
    rows = dict(
        conn.execute(
            f"SELECT metric, value FROM vitals_daily WHERE date = ? AND metric IN ({','.join('?' * len(VITALS_METRICS))})",
            (day, *sorted(VITALS_METRICS)),
        ).fetchall()
    )
    block: dict[str, dict] = {}
    flags: list[dict] = []
    for key, metric in VITAL_KEYS.items():
        value = rows.get(metric)
        flag = usual.get(metric, {})
        rng = flag.get("usual_range")
        entry = {
            "value": _round(value),
            "usual": [round(rng["low"], 1), round(rng["high"], 1)] if rng else None,
        }
        block[key] = entry
        if value is None or not rng:
            continue
        side = None
        if flag["direction"] == "above" and value > rng["high"]:
            side = "high"
        elif flag["direction"] == "below" and value < rng["low"]:
            side = "low"
        if side:
            nights = flag["consecutive_count"] if latest_dates.get(metric) == day else 1
            flags.append({"metric": key, "side": side, "nights": max(1, nights)})
    return block, flags


def _workouts(conn, day: str) -> list[dict]:
    out = []
    for wid, start, end, payload_json in conn.execute(
        "SELECT id, start_time, end_time, payload_json FROM workouts "
        "WHERE substr(start_time, 1, 10) = ? ORDER BY start_time",
        (day,),
    ):
        payload = json.loads(payload_json)
        summary = payload.get("metrics_summary") or {}
        out.append(
            {
                "_id": wid,  # used to attach the minute-based heart rate, then dropped
                "type": payload.get("exercise_type"),
                "name": payload.get("display_name"),
                "start": _clock(start),
                "minutes": round(duration_minutes(start, end)),
                "avg_hr": summary.get("averageHeartRateBeatsPerMinute"),
                "max_hr": None,
                "zone_minutes": None,
            }
        )
    return out


def _attach_workout_hr(workouts: list[dict], hr_day: dict) -> None:
    """Average and highest heart rate and minutes per zone, worked out from the minutes (the same
    numbers as the Vitals page); Google's average stays when there are no minutes."""
    by_id = {w["id"]: w["hr"] for w in hr_day["workouts"]}
    for w in workouts:
        hr = by_id.get(w.pop("_id"))
        if not hr:
            continue
        w["avg_hr"], w["max_hr"] = hr["avg"], hr["max"]
        if hr["zone_minutes"] is not None:
            w["zone_minutes"] = {**{f"Z{i}": m for i, m in enumerate(hr["zone_minutes"], 1)}, "below": hr["below_minutes"]}


def _heart_load_block(conn: sqlite3.Connection, day: date, cfg: dict) -> dict:
    """`{"day", "week_total", "week_target", "week_pct", "week_status"}` for the week holding `day`
    (all null when there is no heart load for it)."""
    week = heart_load.weeks_payload(conn, 1, cfg, with_recovery=False, in_week_of=day)["weeks"][-1]
    entry = next(d for d in week["days"] if d["date"] == day.isoformat())
    return {
        "day": entry["load"],
        "week_total": week["total"] if week["days_with_data"] else None,
        "week_target": week["target"],
        "week_pct": week["pct"],
        "week_status": week["status"],
    }


def _zones_block(zones: dict | None) -> dict | None:
    """The day's zones as the coach sees them (bounds and how they were set)."""
    if zones is None:
        return None
    return {k: zones[k] for k in ("bounds", "resting", "max", "max_source")}


def _journal_block(day: str) -> dict | None:
    with get_connection() as conn:
        row = conn.execute("SELECT entry_json FROM journal WHERE date = ?", (day,)).fetchone()
    if row is None:
        return None
    entry = json.loads(row[0])
    labels = dict(MOODS)
    habits = [h for h in ("caffeine", "alcohol", "late_meal", "stress", "gym") if entry.get(h)]
    note = (entry.get("note") or "").strip()
    block = {
        "mood": entry.get("felt_rating"),
        "mood_label": labels.get(entry.get("felt_rating")),
        "feelings": mood_tags_for_dates([day]).get(day, []),
        "factors": factors_for_dates([day]).get(day, []),
        "habits": habits,
    }
    if note:
        block["note"] = note if len(note) <= _NOTE_MAX_CHARS else note[: _NOTE_MAX_CHARS - 1] + "…"
    return block


def _naps(conn: sqlite3.Connection, day: str) -> list[dict]:
    """RN-02 (naps): the naps that belong to `day` (wake date `day`, not its main sleep;
    the same rule as the Sleep page, D-N6), oldest first. Minutes per stage only: no
    stage timeline or per-minute heart rate leaves this module."""
    rows = conn.execute(
        "SELECT start_time, end_time, payload_json FROM sleep_sessions "
        "WHERE substr(end_time, 1, 10) = ? ORDER BY start_time",
        (day,),
    ).fetchall()
    sessions = [
        {
            "night_date": night_date(end),
            "duration_minutes": duration_minutes(start, end),
            "start_time": start,
            "end_time": end,
            "stages": json.loads(payload_json).get("stages", []),
        }
        for start, end, payload_json in rows
    ]
    main = main_sleep_by_night(sessions).get(day)
    out = []
    for s in sessions:
        if main is not None and s["start_time"] == main["start_time"] and s["end_time"] == main["end_time"]:
            continue
        stages = s["stages"]
        out.append(
            {
                "start": _clock(s["start_time"]),
                "end": _clock(s["end_time"]),
                "asleep_min": round(asleep_minutes(stages)) if stages else round(s["duration_minutes"]),
                # STAGES naps: deep/light/rem/awake; CLASSIC naps: asleep/restless/awake.
                "stages_min": {k.lower(): round(v) for k, v in stage_minutes(stages).items()},
            }
        )
    return out


def get_day(date: str = "today") -> dict:  # noqa: A002 - public parameter name per FR-029
    """One local day's compact snapshot. See the module docstring for the
    conventions; the shape is documented in docs/guides/mcp-server-setup.md.

    `date`: YYYY-MM-DD, "today" or "yesterday". Raises InvalidDateError for a
    bad or future date."""
    parsed = _parse_day(date)
    day = parsed.isoformat()
    today = _today()
    recent = (today - parsed).days <= 1
    reason = "not synced yet" if recent else "not recorded"
    missing: list[dict] = []

    def miss(field: str, why: str = reason) -> None:
        missing.append({"field": field, "reason": why})

    cfg = load_config()
    with get_connection() as conn:
        session = _main_sleep(conn, day)
        naps = _naps(conn, day)
        flags_now = annotate_flags(compute_anomaly_flags(conn, cfg), cfg)
        latest_dates = {
            m: d
            for m, d in conn.execute(
                "SELECT metric, MAX(date) FROM vitals_daily WHERE value IS NOT NULL GROUP BY metric"
            )
        }
        vitals, flags = _vitals_block(conn, day, flags_now, latest_dates)
        hrv_q = hrv_quality(conn, day)
        summary_row = conn.execute("SELECT payload_json FROM daily_summary WHERE date = ?", (day,)).fetchone()
        workouts = _workouts(conn, day)
        recovery = recovery_by_day(conn, [day], cfg)[day]
        warning = early_warning_by_day(conn, day, day, cfg).get(day)
        synced_row = conn.execute("SELECT MAX(last_synced_at) FROM sync_state").fetchone()
        # Our sleep score for that night (same computation as /api/sleep); saves any
        # missing sleep_nightly rows first.
        score_entry = night_qualities(conn, day, today).get(day) if session is not None else None
        hr_day = load_day(conn, parsed)
        _attach_workout_hr(workouts, hr_day)
        load_block = _heart_load_block(conn, parsed, cfg)
        rhythm_block = rhythm.day_block(conn, day)

    sleep = None
    if session is None:
        miss("sleep")
    else:
        stages = session["stages"]
        sleep = {
            "asleep_min": round(asleep_minutes(stages)) if stages else None,
            "in_bed_min": round(time_in_bed_minutes(stages)) if stages else None,
            "stages_min": {k.lower(): round(v) for k, v in stage_minutes(stages).items()},
            "bed": _clock(stages[0]["start"]) if stages else _clock(session["start_time"]),
            "wake": _clock(session["end_time"]),
            **_sleep_score_block(score_entry),
        }
        if not stages:
            miss("sleep.stages")

    # RH-05: overnight HRV coverage; a low-quality reading is left out like everywhere else.
    if "hrv" in vitals:
        vitals["hrv"]["coverage"] = hrv_q["coverage"] if hrv_q else None
        vitals["hrv"]["low_quality"] = bool(hrv_q and hrv_q["low_quality"])
        if vitals["hrv"]["low_quality"]:
            vitals["hrv"]["value"] = None
            miss("hrv", "low-quality reading (covered only part of the night)")
            flags = [f for f in flags if f["metric"] != "hrv"]
    for key, entry in vitals.items():
        if entry["value"] is None and not (key == "hrv" and entry.get("low_quality")):
            miss(key)

    payload = json.loads(summary_row[0]) if summary_row else {}
    steps = payload.get("steps")
    zones = payload.get("active_zone_minutes_by_zone")
    azm = sum(zones.values()) if zones else None
    if steps is None:
        miss("steps")
    if azm is None:
        miss("azm")

    # 0.13 RD-03: heart rate through the day, as hours (no per-minute rows) and the day's dips.
    hr_hours = hourly_summary(hr_day["rows"])
    if not hr_hours:
        miss("heart_rate_by_hour", "minute detail was freed" if hr_day["minute_detail"] == "freed" else reason)

    journal = _journal_block(day)
    if journal is None:
        miss("journal", "not logged")
    if recovery is None:
        miss("recovery", reason if recent else "not enough data to compute")

    out = {
        "date": day,
        "sleep": sleep,
        # Naps aren't part of `sleep` or any sleep figure (D-N4); empty when there were none.
        "naps": naps,
        "vitals": vitals,
        "steps": steps,
        "azm_min": _round(azm),
        "workouts": workouts,
        "journal": journal,
        "recovery": recovery,
        "flags": flags,
        # Hours with readings only: avg / min / max bpm and the minutes covered; [] without minute data.
        "heart_rate_by_hour": hr_hours,
        # Up to 3 half-hours clearly below the level around them while awake (worth mentioning with a
        # short night or low recovery; never a diagnosis), and the single quietest awake half hour.
        "dips": hr_day["dips"],
        "quietest_awake": hr_day["quietest_awake"],
        # Zones 1-5 from heart-rate reserve (resting to max); max_source says how the max was set.
        "heart_rate_zones": _zones_block(hr_day["zones"]),
        # Heart load (our own, not Google's Cardio Load): the day's, and the week it falls in
        # against its target (the average of the previous 4 full weeks) with the status.
        "heart_load": load_block,
        # 0.12.2 REW-03: several vitals drifting the worse way together; None when off.
        "early_warning": _early_warning_block(warning),
        # Google's irregular-rhythm (AFib) alerts: this day's, the latest one's date, how many in
        # 90 days, and whether alerts are on (None = not known). See a doctor, never a diagnosis.
        "rhythm_alerts": rhythm_block,
        "missing": missing,
    }
    if recent:
        # So the coach can say "last synced 9 hours ago" instead of presenting
        # stale data as current (FR-036). Local time, minute precision.
        out["last_synced"] = _last_synced(synced_row[0] if synced_row else None)
    if parsed == today:
        out["in_progress"] = True  # today's steps / azm / workouts are partial
    return out


_METRIC_TO_KEY = {v: k for k, v in VITAL_KEYS.items()}


def _early_warning_block(signal: dict | None) -> dict | None:
    if not signal:
        return None
    return {
        "level": signal["level"],  # "watch" (worth watching) or "strong" (stronger sign)
        "nights": signal["nights"],
        "since": signal["since"],
        "measures": [
            {"vital": _METRIC_TO_KEY.get(m["metric"], m["metric"]), "side": "high" if m["direction"] == "above" else "low", "z": m["z"]}
            for m in signal["measures"]
        ],
    }


def _last_synced(raw: str | None) -> str | None:
    if not raw:
        return None
    try:
        return datetime.fromisoformat(raw).astimezone().strftime("%Y-%m-%d %H:%M")
    except ValueError:
        return None


# --------------------------------------------------------------------------
# get_heart_rate (0.13 RD-04)

HR_DETAIL_MAX_MIN = 120  # up to this long a range: one row per minute; longer: 5-minute rows
HR_BUCKET_MIN = 5


class InvalidRangeError(ValueError):
    """A time range get_heart_rate can't use."""


def _hr_time(value: str, name: str) -> int:
    text = str(value).strip()
    try:
        if len(text) != 5 or text[2] != ":":
            raise ValueError
        h, m = int(text[:2]), int(text[3:])
    except ValueError:
        raise InvalidRangeError(f"Invalid {name} {value!r}: use HH:MM (24:00 allowed for the end)") from None
    if not (0 <= m < 60 and (0 <= h < 24 or (h == 24 and m == 0))):
        raise InvalidRangeError(f"Invalid {name} {value!r}: use HH:MM between 00:00 and 24:00")
    return h * 60 + m


def get_heart_rate(date: str, from_time: str = "00:00", to_time: str = "24:00") -> dict:  # noqa: A002
    """Heart rate for part of ONE local day: rows `{t, avg, min, max, zone}` (local HH:MM, bpm; zone 0 = below zone 1,
    1-5 from heart-rate reserve, None when the day has no zones).

    `date`: YYYY-MM-DD, "today" or "yesterday". `from_time` / `to_time`: HH:MM, the range is
    [from_time, to_time) on that day (to_time "24:00" = midnight). One row per minute when the
    range is 2 hours or less, else one per 5 minutes (avg = mean of the minute averages, min = lowest
    minimum, max = highest maximum). Raises InvalidDateError (bad or future date) or
    InvalidRangeError (bad times, to_time not after from_time, a range over 24 hours)."""
    parsed = _parse_day(date)
    start, end = _hr_time(from_time, "from_time"), _hr_time(to_time, "to_time")
    if end <= start:
        raise InvalidRangeError(f"to_time {to_time} must be after from_time {from_time} (one day only)")
    if end - start > 24 * 60:
        raise InvalidRangeError("The range can be at most 24 hours")
    with get_connection() as conn:
        day_rows = minute_rows(conn, parsed)
        zones = hr_zones.zones_for_day(conn, parsed)
        detail = minute_detail_state(conn, parsed, bool(day_rows))
    rows = [r for r in day_rows if start <= r[0] < end]
    step = 1 if end - start <= HR_DETAIL_MAX_MIN else HR_BUCKET_MIN
    bounds = zones["bounds"] if zones else None

    def zone(avg: float) -> int | None:
        return None if bounds is None else hr_zones.zone_of(avg, bounds)

    out = []
    if step == 1:
        out = [{"t": clock(t), "avg": round(a, 1), "min": mn, "max": mx, "zone": zone(a)} for t, a, mn, mx in rows]
    else:
        buckets: dict[int, list] = {}
        for r in rows:
            buckets.setdefault(r[0] // step * step, []).append(r)
        out = [
            {
                "t": clock(b),
                "avg": round(sum(r[1] for r in rs) / len(rs), 1),
                "min": min(r[2] for r in rs),
                "max": max(r[3] for r in rs),
                "zone": zone(sum(r[1] for r in rs) / len(rs)),
            }
            for b, rs in sorted(buckets.items())
        ]
    result = {
        "date": parsed.isoformat(),
        "from": clock(start),
        "to": clock(end),
        "step_min": step,
        "rows": out,
    }
    if not out:
        result["note"] = (
            "minute detail was freed for this day" if detail == "freed" else "no heart-rate readings in this range"
        )
    return result


# --------------------------------------------------------------------------
# get_metric_trend


def _daily_values(conn, metric: str, dates: list[str]) -> dict[str, float]:
    """{date: value} for the dates that have data, for one trend metric."""
    lookback = (_today() - date.fromisoformat(dates[0])).days + 1
    if metric in VITAL_KEYS:
        return dict(get_metric_series(conn, VITAL_KEYS[metric], lookback))
    if metric == "steps":
        return dict(get_metric_series(conn, "steps", lookback))
    if metric == "azm":
        return dict(get_metric_series(conn, "active_zone_minutes_total", lookback))
    if metric == "sleep":
        return _asleep_hours_by_night(conn, lookback)
    if metric == "sleep_score":
        return {
            n: e["quality"]["score"]
            for n, e in night_qualities(conn, dates[0], _today()).items()
            if e["quality"] and e["quality"]["score"] is not None
        }
    if metric == "recovery":
        return {d: v for d, v in recovery_by_day(conn, dates).items() if v is not None}
    # felt_rating
    out = {}
    for d, entry_json in conn.execute("SELECT date, entry_json FROM journal WHERE date >= ?", (dates[0],)):
        rating = json.loads(entry_json).get("felt_rating")
        if rating is not None:
            out[d] = rating
    return out


def get_metric_trend(metric: str, days: int = 14) -> dict:
    """One value per local day for `metric` over the last `days` days (today
    included), the personal baseline (mean and sd over the 28 days up to the
    latest settled day) and the days flagged as unusual.

    `days` is clamped to 1..90. Days without data are `null`. Raises
    InvalidMetricError for a metric outside TREND_METRICS."""
    key = str(metric).strip().lower()
    if key not in TREND_METRICS:
        raise InvalidMetricError(metric)
    cfg = load_config()
    window = cfg["baselines"]["window_days"]
    requested = days
    days = max(MIN_TREND_DAYS, min(MAX_TREND_DAYS, int(days)))

    today = _today()
    # Fetch enough history for the baseline as well as the shown days.
    fetch_dates = [(today - timedelta(days=i)).isoformat() for i in range(days + window - 1, -1, -1)]
    shown = fetch_dates[-days:]
    with get_connection() as conn:
        values = _daily_values(conn, key, fetch_dates)

    # Today's total is still accumulating for steps / azm: keep it out of the
    # baseline and out of the flags.
    settled = {d: v for d, v in values.items() if not (key in _ACCUMULATING and d == today.isoformat())}
    base_window = [v for d, v in sorted(settled.items()) if d >= fetch_dates[-window]]
    base = baselines.compute_baseline(
        base_window, window_days=window, min_required=cfg["baselines"]["min_nights_required"]
    )

    flagged: list[str] = []
    raw = VITAL_KEYS.get(key)
    direction = cfg["anomaly_flags_metrics"].get(raw) if raw else None
    if direction and base.valid:
        threshold = cfg["anomaly_flags"]["z_score_threshold"]
        for d in shown:
            z = anomaly.z_score(values[d], base) if d in values else None
            if z is None:
                continue
            if (direction == "above" and z >= threshold) or (direction == "below" and z <= -threshold):
                flagged.append(d)

    unit, meaning = TREND_METRICS[key]
    out = {
        "metric": key,
        "unit": unit,
        "days": days,
        "from": shown[0],
        "to": shown[-1],
        "values": {d: _round(values.get(d)) for d in shown},
        "days_with_data": sum(1 for d in shown if d in values),
        "baseline": {
            "mean": _round(base.mean),
            "sd": _round(base.stddev),
            "n": base.n,
            "window_days": window,
            "valid": base.valid,
        },
        "flagged_days": flagged,
    }
    if key == "hrv":
        with get_connection() as conn:
            trend = compute_hrv_trend(conn, 1, cfg)
        out["trend_7d"] = {
            k: trend[k]
            for k in ("avg_7d_ms", "range_low_ms", "range_high_ms", "position", "days_below", "nights_in_7", "recent", "verdict")
        }
        out["trend_7d"]["note"] = (
            "7-day average of nightly HRV (log scale) against the normal range "
            "(your 28-day usual +/- half an SD). verdict combines it with recent (the last 3 nights) and is "
            "what the Vitals page shows: lead with it, not with single nights or the 7-day average alone. "
            "bouncing_back = nights recovered, average still catching up; dipping = a quiet heads-up, often chance; "
            "null = not enough recent nights to say"
        )
    if days != requested:
        out["note"] = f"days={requested} is outside {MIN_TREND_DAYS}..{MAX_TREND_DAYS}; used {days}"
    if key in _ACCUMULATING:
        out["note_today"] = "today's value is partial (day in progress) and excluded from the baseline"
    return out


# --------------------------------------------------------------------------
# get_goals

_GOAL_UNITS = {
    "steps": "steps",
    "distance_mm": "mm",
    "active_energy_kcal": "kcal",
    "total_calories_kcal": "kcal",
    "active_zone_minutes_total": "minutes",
    "active_zone_minutes": "minutes per week",
    "sedentary_minutes": "minutes",
    "sleep_minutes_per_night": "minutes",
    "bedtime": "clock time",
    "wake_time": "clock time",
    "oxygen_saturation_avg_pct": "%",
    "respiratory_rate_breaths_per_min": "breaths/min",
    "skin_temp_nightly_celsius": "celsius",
    "skin_temp_baseline_celsius": "celsius",
    "heart_load": "heart load per week",
}


def _goal_clock(minutes: float) -> str:
    return f"{int(minutes) // 60:02d}:{int(minutes) % 60:02d}"


def _past_week_counts(info: dict) -> list[dict]:
    return [{"start": w["start"], "hits": w["hits"], "needed": w["needed"], "met": w["met"]} for w in info["past_weeks"]]


def _time_goal(goal_id: int, metric: str, target: float, days_per_week: int | None, info: dict) -> dict:
    """RG-06 / D-G11(a): a bedtime or wake time goal with this week's nights and 8 past weeks
    (nights a week), or the last 14 nights (every day, RD-01). `time` is when you settled
    (bedtime) or woke; `asleep_time` is the first non-awake stage."""
    if days_per_week is None:
        return {
            "id": goal_id,
            "metric": metric,
            "unit": _GOAL_UNITS[metric],
            "target": _goal_clock(target),
            "target_minutes": int(target),
            "kind": info["kind"],
            "period": "day",
            "direction": "lower",
            "judged_on": "when you settle down" if metric == goal_metrics.BEDTIME else "your final wake-up",
            "last_14_nights": {
                "nights": [{k: n[k] for k in ("date", "time", "asleep_time", "status")} for n in info["recent"]],
                "hits": info["hits"],
                "judged": info["judged"],
            },
        }
    return {
        "id": goal_id,
        "metric": metric,
        "unit": _GOAL_UNITS[metric],
        "target": _goal_clock(target),
        "target_minutes": int(target),
        "kind": info["kind"],
        "days_per_week": days_per_week,
        "period": "week",
        "direction": "lower",
        "judged_on": "when you settle down" if metric == goal_metrics.BEDTIME else "your final wake-up",
        "this_week": {
            "start": info["period_start"],
            "nights": [
                {k: n[k] for k in ("date", "time", "asleep_time", "status")} for n in info["nights"]
            ],
            "hits": info["hits"],
            "needed": info["needed"],
            "met": info["met"],
        },
        "past_weeks": _past_week_counts(info),
    }


def _days_per_week_goal(goal_id: int, metric: str, target: float, days_per_week: int, info: dict) -> dict:
    """RG-06 / RG-03b: a daily goal judged on N days a week."""
    return {
        "id": goal_id,
        "metric": metric,
        "unit": "minutes per day" if metric == "active_zone_minutes" else _GOAL_UNITS.get(metric),
        "target": target,
        "kind": info["kind"],
        "days_per_week": days_per_week,
        "period": "week",
        "direction": info["direction"],
        "this_week": {
            "start": info["period_start"],
            "days": [{**d, "value": _round(d["value"])} for d in info["daily"]],
            "hits": info["hits"],
            "needed": info["needed"],
            "met": info["met"],
            "note": "today's status is to_come until the day ends, unless it is already a hit",
        },
        "past_weeks": _past_week_counts(info),
    }


def get_goals() -> dict:
    """Active goals, each with today's value and this week's (Monday to
    today) progress. Daily goals report each day's value and how many days met
    the target; the weekly active-zone-minutes goal reports the week-to-date
    total against its per-week target."""
    today = _today()
    start = goal_metrics.week_start(today)
    week_days = [(start + timedelta(days=i)).isoformat() for i in range((today - start).days + 1)]
    out = []
    with get_connection() as conn:
        rows = conn.execute(f"SELECT {goal_metrics.GOAL_COLUMNS} FROM goals {goal_metrics.GOAL_ORDER}").fetchall()
        for goal_id, metric, target, created_at, days_per_week in rows:
            info = goal_metrics.with_progress(conn, goal_id, metric, target, created_at, days_per_week)
            if metric == goal_metrics.HEART_LOAD:
                target = info["effective_target"]  # a goal that follows the weekly target has no number of its own
            if metric in goal_metrics.TIME_METRICS:
                out.append(_time_goal(goal_id, metric, target, days_per_week, info))
                continue
            if days_per_week is not None:
                out.append(_days_per_week_goal(goal_id, metric, target, days_per_week, info))
                continue
            direction = info["direction"]
            series = dict(goal_metrics.goal_series(conn, metric, len(week_days)))
            weekly = info["period"] == "week"
            today_value = series.get(today.isoformat())
            accumulating = metric not in VITALS_METRICS and metric != goal_metrics.SLEEP_GOAL_METRIC
            goal = {
                "id": goal_id,
                "metric": metric,
                "unit": _GOAL_UNITS.get(metric),
                "target": target,
                "kind": info["kind"],
                **({"follow_target": info["follow_target"]} if metric == goal_metrics.HEART_LOAD else {}),
                "period": "week" if weekly else "day",
                "direction": direction,
                "today": {
                    "value": _round(today_value),
                    "in_progress": bool(accumulating and today_value is not None),
                },
            }
            if today_value is None:
                goal["today"]["missing"] = "not synced yet"
                if info["current"] is not None:
                    goal["today"]["latest"] = {"date": info["current_date"], "value": _round(info["current"])}
            week_values = {d: _round(series.get(d)) for d in week_days}
            if weekly:
                goal["this_week"] = {
                    "start": start.isoformat(),
                    "total": info["current"],
                    "progress": _round(info["progress"], 3),
                    "met": info["met"],
                    "daily": week_values,
                }
                # 0.12.2 RPW-03: the last 8 completed weeks, oldest first, against today's target.
                goal["past_weeks"] = [
                    {"start": w["start"], "total": _round(w["total"]), "met": w["met"]} for w in info["past_weeks"]
                ]
            else:
                met_days = [
                    d
                    for d in week_days
                    if d in series and goal_metrics.goal_progress(series[d], target, direction)[1]
                ]
                if today_value is not None:
                    progress, met = goal_metrics.goal_progress(today_value, target, direction)
                    goal["today"]["progress"] = _round(progress, 3)
                    goal["today"]["met"] = met
                goal["this_week"] = {
                    "start": start.isoformat(),
                    "daily": week_values,
                    "days_met": len(met_days),
                    "days_with_data": len(series),
                }
                if metric == goal_metrics.SLEEP_GOAL_METRIC:
                    # RG-05b / D-G10: time in bed next to time asleep (the goal is judged on asleep).
                    in_bed = goal_metrics.sleep_in_bed_by_night(conn, len(week_days))
                    goal["today"]["in_bed_minutes"] = _round(in_bed.get(today.isoformat()))
                    goal["this_week"]["in_bed_minutes"] = {d: _round(in_bed.get(d)) for d in week_days}
            out.append(goal)
    return {"as_of": today.isoformat(), "goals": out}
