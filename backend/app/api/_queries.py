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
    series = []
    for date_str, payload_json in rows:
        payload = json.loads(payload_json)
        if metric in SUMMARY_SCALAR_FIELDS:
            value = payload.get(metric)
        elif metric == "active_zone_minutes_total":
            value = _azm_total(payload)
        else:  # sedentary_minutes
            azm = _azm_total(payload)
            value = max(0.0, 1440 - azm) if azm is not None else None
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
