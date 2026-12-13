"""Early-warning signal (0.12.2 Part A, REW-01).

Vitals flag each measure on its own (FR-013: >= 2 SD for 2 nights). Getting run-down or
ill usually shows first as several measures drifting a little together, so this raises
one signal when at least `min_measures` vitals sit `z_threshold` SD or more on their
worse side for `nights_watch` nights in a row. Nothing is stored: it is computed on read.

A night's usual for each measure is the same kind of baseline the flags use: the
trailing `baselines.window_days` values that come before the `exclude_recent_nights`
nights ending on that night, so a slow slide can't pull the usual toward itself.
"""

import sqlite3
from datetime import date, timedelta

from app.api._queries import get_metric_series, today_str
from app.metrics import baselines
from app.metrics.config import load_config

LEVELS = ("watch", "strong")


def _cfg(cfg: dict | None) -> dict:
    return cfg or load_config()


def _night_leans(series: dict[str, list[tuple[str, float]]], night: str, cfg: dict) -> tuple[int, list[dict]]:
    """(measures with a verdict, the measures leaning worse) for one night."""
    ew = cfg["early_warning"]
    directions: dict[str, str] = cfg["anomaly_flags_metrics"]
    cutoff = (date.fromisoformat(night) - timedelta(days=ew["exclude_recent_nights"] - 1)).isoformat()
    recorded, worse = 0, []
    for metric, direction in directions.items():
        values = series.get(metric, [])
        tonight = next((v for d, v in values if d == night), None)
        if tonight is None:
            continue
        base = baselines.compute_baseline(
            [v for d, v in values if d < cutoff],
            window_days=cfg["baselines"]["window_days"],
            min_required=cfg["baselines"]["min_nights_required"],
        )
        if not base.valid or not base.stddev:
            continue
        recorded += 1
        z = (tonight - base.mean) / base.stddev
        lean = z if direction == "above" else -z
        if lean >= ew["z_threshold"]:
            worse.append({"metric": metric, "z": round(z, 2), "direction": direction})
    return recorded, worse


def _load(conn: sqlite3.Connection, start: str, end: str, cfg: dict) -> dict[str, list[tuple[str, float]]]:
    """Every vital from far enough before `start` to build its usual, through `end`."""
    ew = cfg["early_warning"]
    span = (date.fromisoformat(today_str()) - date.fromisoformat(start)).days
    days = span + ew["exclude_recent_nights"] + cfg["baselines"]["window_days"] * 3 + 7
    return {
        m: [(d, v) for d, v in get_metric_series(conn, m, days) if d <= end]
        for m in cfg["anomaly_flags_metrics"]
    }


def early_warning_by_day(conn: sqlite3.Connection, start: str, end: str, cfg: dict | None = None) -> dict[str, dict]:
    """{night: signal} for every night in [start, end] where the signal is on.
    A signal is {level, nights, measures: [{metric, z, direction}], since}."""
    cfg = _cfg(cfg)
    ew = cfg["early_warning"]
    # Look back far enough that a streak running into `start` is counted in full.
    lead = (date.fromisoformat(start) - timedelta(days=ew["nights_strong"] + 2)).isoformat()
    series = _load(conn, lead, end, cfg)
    out: dict[str, dict] = {}
    streak: list[str] = []
    prev: date | None = None
    d = date.fromisoformat(lead)
    last = date.fromisoformat(end)
    while d <= last:
        night = d.isoformat()
        recorded, worse = _night_leans(series, night, cfg)
        leaning = recorded >= ew["min_recorded"] and len(worse) >= ew["min_measures"]
        if leaning:
            streak = streak + [night] if prev is not None and (d - prev).days == 1 and streak else [night]
            prev = d
        else:
            streak, prev = [], None
        if leaning and len(streak) >= ew["nights_watch"] and night >= start:
            strong = len(streak) >= ew["nights_strong"] or len(worse) >= ew["strong_measures"]
            out[night] = {
                "level": "strong" if strong else "watch",
                "nights": len(streak),
                "since": streak[0],
                "measures": worse,
            }
        d += timedelta(days=1)
    return out


def compute_early_warning(conn: sqlite3.Connection, cfg: dict | None = None) -> dict | None:
    """The signal for the latest night (today's wake date, or yesterday's if today's
    vitals haven't synced yet), or None when it is off."""
    today = today_str()
    yesterday = (date.fromisoformat(today) - timedelta(days=1)).isoformat()
    signals = early_warning_by_day(conn, yesterday, today, cfg)
    has_today = conn.execute("SELECT 1 FROM vitals_daily WHERE date = ? LIMIT 1", (today,)).fetchone()
    return signals.get(today) if has_today else signals.get(yesterday)
