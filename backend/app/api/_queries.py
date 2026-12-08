"""Shared read helpers for the dashboard REST endpoints (FR-021).

Every function here reads already-synced local SQLite data only, per
NFR-010 — never the live Health API. "Trends" are intentionally simple
7/28-day averages for this phase; baselines/z-scores/anomaly flags are a
later phase (FR-012-014) and live elsewhere.
"""

import json
import sqlite3
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from app.config import settings
from app.metrics import sedentary
from app.metrics.config import load_config

TZ = ZoneInfo(settings.timezone)

SUMMARY_SCALAR_FIELDS = {
    "steps",
    "distance_mm",
    "active_energy_kcal",
    "total_calories_kcal",
}

VITALS_METRICS = {
    "resting_heart_rate_bpm",
    "heart_rate_variability_ms",
    "oxygen_saturation_avg_pct",
    "respiratory_rate_breaths_per_min",
    "skin_temp_nightly_celsius",
    "skin_temp_baseline_celsius",
}

DERIVED_SUMMARY_FIELDS = {"active_zone_minutes_total", "sedentary_minutes"}

ALL_METRICS = SUMMARY_SCALAR_FIELDS | VITALS_METRICS | DERIVED_SUMMARY_FIELDS


def today_str() -> str:
    return datetime.now(TZ).date().isoformat()


def cutoff_str(days: int) -> str:
    return (datetime.now(TZ).date() - timedelta(days=days - 1)).isoformat()


def _azm_total(payload: dict) -> float | None:
    zones = payload.get("active_zone_minutes_by_zone")
    if not zones:
        return None
    return sum(zones.values())


def compute_sedentary_by_date(
    conn: sqlite3.Connection, cutoff: str, now: datetime, last_day: str | None = None
) -> dict[str, float | None]:
    """FR-017's daily sedentary figure for every date from `cutoff` to today
    (see app.metrics.sedentary for the per-minute rule). A date is unknown
    (None) when it has no intraday step data yet (not synced since the
    steps_intervals table was added) or no synced sleep session to separate
    sleep out — rather than reported as a huge sedentary day."""
    cfg = load_config()["sedentary"]
    moving_steps = cfg["moving_steps_per_minute"]

    # Pad a day each side: a sleep session or phone step interval that starts
    # the evening before can still cover minutes of the first day.
    lo = (date.fromisoformat(cutoff) - timedelta(days=1)).isoformat()
    # `last_day` bounds the range (R8-07 derives old days in month-sized windows).
    end_day = min(date.fromisoformat(last_day), now.date()) if last_day else now.date()
    hi = (end_day + timedelta(days=2)).isoformat()

    intervals = [
        (datetime.fromisoformat(s), datetime.fromisoformat(e), src, n)
        for s, e, src, n in conn.execute(
            "SELECT start_time, end_time, source, count FROM steps_intervals"
            " WHERE start_time >= ? AND start_time < ?",
            (lo, hi),
        )
    ]
    steps = sedentary.steps_by_minute(
        (s.astimezone(TZ), e.astimezone(TZ), src, n) for s, e, src, n in intervals
    )
    dates_with_steps = {s.astimezone(TZ).date().isoformat() for s, _, _, _ in intervals}

    # heart_rate_minutes is keyed by the local minute ("YYYY-MM-DDTHH:MM").
    max_bpm = dict(
        conn.execute(
            "SELECT minute, max_bpm FROM heart_rate_minutes WHERE minute >= ? AND minute < ?",
            (lo, hi),
        ).fetchall()
    )

    sessions = [
        (datetime.fromisoformat(s).astimezone(TZ), datetime.fromisoformat(e).astimezone(TZ))
        for s, e in conn.execute(
            "SELECT start_time, end_time FROM sleep_sessions WHERE end_time >= ?", (cutoff,)
        )
    ]
    asleep = sedentary.sleep_minute_keys(sessions)
    dates_with_sleep = {k[:10] for k in asleep}

    active_floor = dict(
        conn.execute(
            "SELECT date, value FROM vitals_daily WHERE metric = 'heart_rate_zone_moderate_min_bpm' AND date >= ?",
            (cutoff,),
        ).fetchall()
    )

    out: dict[str, float | None] = {}
    day = date.fromisoformat(cutoff)
    today = now.date()
    while day <= end_day:
        key = day.isoformat()
        if key not in dates_with_steps or key not in dates_with_sleep:
            out[key] = None
        else:
            day_start = datetime.combine(day, datetime.min.time(), tzinfo=TZ)
            n_minutes = now.hour * 60 + now.minute if day == today else 1440
            minutes = (
                sedentary.minute_key(day_start + timedelta(minutes=i)) for i in range(n_minutes)
            )
            out[key] = float(
                sedentary.count_sedentary_minutes(
                    minutes,
                    steps=steps,
                    max_bpm=max_bpm,
                    asleep=asleep,
                    moving_steps_per_minute=moving_steps,
                    active_bpm=active_floor.get(key),
                )
            )
        day += timedelta(days=1)
    return out


def _sedentary_by_date(
    conn: sqlite3.Connection, cutoff: str, now: datetime
) -> dict[str, float | None]:
    """`compute_sedentary_by_date`, with the values saved in `daily_derived` (R8-07)
    standing in for days whose minute-level rows were removed: every day up to the
    applied retention cutoff, and any day that cannot be computed but has a saved value."""
    out = compute_sedentary_by_date(conn, cutoff, now)
    derived = dict(
        conn.execute(
            "SELECT date, sedentary_minutes FROM daily_derived WHERE date >= ?", (cutoff,)
        ).fetchall()
    )
    if not derived:
        return out
    row = conn.execute("SELECT value FROM app_settings WHERE key = 'minute_detail_cutoff'").fetchone()
    stored_cutoff = row[0] if row and row[0] else None
    for key, value in derived.items():
        if key in out and value is not None and (out[key] is None or (stored_cutoff and key <= stored_cutoff)):
            out[key] = float(value)
    return out


def get_metric_series(
    conn: sqlite3.Connection, metric: str, days: int
) -> list[tuple[str, float]]:
    """Return `[(date, value), ...]` for `metric` over the last `days` days, ascending by date."""
    if metric not in ALL_METRICS:
        raise ValueError(f"unknown metric: {metric}")

    cutoff = cutoff_str(days)

    if metric in VITALS_METRICS:
        rows = conn.execute(
            "SELECT date, value FROM vitals_daily WHERE metric = ? AND date >= ? ORDER BY date",
            (metric, cutoff),
        ).fetchall()
        return [(r[0], r[1]) for r in rows if r[1] is not None]

    rows = conn.execute(
        "SELECT date, payload_json FROM daily_summary WHERE date >= ? ORDER BY date",
        (cutoff,),
    ).fetchall()
    sedentary_by_date = (
        _sedentary_by_date(conn, cutoff, datetime.now(TZ)) if metric == "sedentary_minutes" else {}
    )
    series = []
    for date_str, payload_json in rows:
        payload = json.loads(payload_json)
        if metric in SUMMARY_SCALAR_FIELDS:
            value = payload.get(metric)
        elif metric == "active_zone_minutes_total":
            value = _azm_total(payload)
        else:  # sedentary_minutes
            value = sedentary_by_date.get(date_str)
        if value is not None:
            series.append((date_str, value))
    return series


def rolling_average(series: list[tuple[str, float]], days: int) -> float | None:
    cutoff = cutoff_str(days)
    values = [v for d, v in series if d >= cutoff]
    if not values:
        return None
    return round(sum(values) / len(values), 2)


def metric_summary(conn: sqlite3.Connection, metric: str, days: int) -> dict:
    """A metric's recent points plus simple 7/28-day averages (FR-022-025)."""
    series = get_metric_series(conn, metric, max(days, 28))
    cutoff = cutoff_str(days)
    points = [{"date": d, "value": v} for d, v in series if d >= cutoff]
    return {
        "metric": metric,
        "points": points,
        "latest": points[-1]["value"] if points else None,
        "avg_7d": rolling_average(series, 7),
        "avg_28d": rolling_average(series, 28),
    }
