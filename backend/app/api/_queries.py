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


def _sedentary_by_date(
    conn: sqlite3.Connection, cutoff: str, now: datetime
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

    intervals = [
        (datetime.fromisoformat(s), datetime.fromisoformat(e), src, n)
        for s, e, src, n in conn.execute(
            "SELECT start_time, end_time, source, count FROM steps_intervals WHERE start_time >= ?",
            (lo,),
        )
    ]
    steps = sedentary.steps_by_minute(
        (s.astimezone(TZ), e.astimezone(TZ), src, n) for s, e, src, n in intervals
    )
    dates_with_steps = {s.astimezone(TZ).date().isoformat() for s, _, _, _ in intervals}

    # heart_rate timestamps are stored as local ISO strings, so the first 16
    # chars are already the local minute key.
    max_bpm = dict(
        conn.execute(
            "SELECT substr(timestamp, 1, 16), MAX(bpm) FROM heart_rate WHERE timestamp >= ? GROUP BY 1",
            (lo,),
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
    while day <= today:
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
