"""Shared read helpers for the dashboard REST endpoints (FR-021).

Every function here reads already-synced local SQLite data only, per
NFR-010 — never the live Health API. "Trends" are intentionally simple
7/28-day averages for this phase; baselines/z-scores/anomaly flags are a
later phase (FR-012-014) and live elsewhere.
"""

import json
import sqlite3
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from app.config import settings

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


def _sleep_minutes_by_date(conn: sqlite3.Connection, cutoff: str) -> dict[str, float]:
    """Minutes of each local calendar day spent inside a sleep session
    (whole session span, naps included). A session crossing midnight is
    split across both days."""
    rows = conn.execute(
        "SELECT start_time, end_time FROM sleep_sessions WHERE end_time >= ?", (cutoff,)
    ).fetchall()
    by_date: dict[str, float] = {}
    for start_s, end_s in rows:
        start = datetime.fromisoformat(start_s).astimezone(TZ)
        end = datetime.fromisoformat(end_s).astimezone(TZ)
        cursor = start
        while cursor < end:
            next_midnight = datetime.combine(
                cursor.date() + timedelta(days=1), datetime.min.time(), tzinfo=TZ
            )
            segment_end = min(end, next_midnight)
            key = cursor.date().isoformat()
            by_date[key] = by_date.get(key, 0.0) + (segment_end - cursor).total_seconds() / 60
            cursor = segment_end
    return by_date


def _sedentary_minutes(
    date_str: str, payload: dict, sleep_minutes: dict[str, float], now: datetime
) -> float | None:
    """FR-017's daily sedentary figure: minutes of the day that are neither
    asleep nor in an active zone. Today only counts the minutes elapsed so
    far. A day with no synced sleep session can't have sleep separated out,
    so it's reported as unknown (None) rather than as ~24h sedentary."""
    azm = _azm_total(payload) or 0.0
    if date_str not in sleep_minutes:
        return None
    if date_str == now.date().isoformat():
        day_minutes = now.hour * 60 + now.minute
    else:
        day_minutes = 1440
    return round(max(0.0, day_minutes - sleep_minutes[date_str] - azm), 1)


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
    sleep_minutes = _sleep_minutes_by_date(conn, cutoff) if metric == "sedentary_minutes" else {}
    now = datetime.now(TZ)
    series = []
    for date_str, payload_json in rows:
        payload = json.loads(payload_json)
        if metric in SUMMARY_SCALAR_FIELDS:
            value = payload.get(metric)
        elif metric == "active_zone_minutes_total":
            value = _azm_total(payload)
        else:  # sedentary_minutes
            value = _sedentary_minutes(date_str, payload, sleep_minutes, now)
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
