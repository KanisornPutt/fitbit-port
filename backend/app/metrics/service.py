"""Glue between the SQLite-backed query helpers (app.api._queries) and the
pure functions in app.metrics.* — produces API-ready dicts. Unlike its
sibling modules this one reads the database and config.yaml, but it still
only knows about the metrics domain (not HTTP), so app.api.summary/vitals/
insights import from here rather than reaching into app.metrics.* directly."""

import json
import sqlite3
from datetime import date, datetime, timedelta

from app.api._queries import cutoff_str, get_metric_series, today_str
from app.metrics import anomaly, baselines, recovery, sedentary, training_load
from app.metrics.config import load_config
from app.metrics.journal_correlation import correlate_journal_factor
from app.metrics.sleep import main_sleep_by_night, night_date

# How many recent nights to look back over when counting an anomaly streak.
# Independent of the baseline window (FR-012) and at least as long as any
# reasonable `consecutive_nights_before_flag` config value.
_ANOMALY_LOOKBACK_NIGHTS = 14


def _series_values(conn: sqlite3.Connection, metric: str, days: int) -> list[float]:
    return [v for _, v in get_metric_series(conn, metric, days)]


def sleep_minutes_by_night(conn: sqlite3.Connection, window_days: int) -> list[tuple[str, float]]:
    """(night date, duration minutes) per night, oldest first. Nightly sleep
    duration isn't one of app.api._queries's ALL_METRICS (it's derived from
    sleep_sessions' start/end, not a stored scalar), so it's pulled directly
    here. Same rule as /api/sleep (backlog C8): nights keyed by wake date
    (FR-023), main sleep only (a nap never becomes the "latest night" nor
    drags the baseline down), and a night with no synced session is simply
    absent, never 0."""
    cutoff = cutoff_str(window_days)
    rows = conn.execute(
        "SELECT start_time, end_time FROM sleep_sessions WHERE end_time >= ? ORDER BY end_time",
        (cutoff,),
    ).fetchall()
    sessions = [
        {
            "night_date": night_date(end),
            "duration_minutes": (datetime.fromisoformat(end) - datetime.fromisoformat(start)).total_seconds() / 60,
        }
        for start, end in rows
    ]
    by_night = main_sleep_by_night(sessions)
    return [(night, by_night[night]["duration_minutes"]) for night in sorted(by_night)]


def _sleep_durations_minutes(conn: sqlite3.Connection, window_days: int) -> list[float]:
    """One duration per night (oldest first), for the FR-014 sleep input."""
    return [minutes for _, minutes in sleep_minutes_by_night(conn, window_days)]


def effective_sleep_goal(conn: sqlite3.Connection) -> int | float:
    """Nightly sleep goal in minutes (R2-16): the user's newest
    `sleep_minutes_per_night` goal, else the config.yaml default."""
    row = conn.execute(
        "SELECT target FROM goals WHERE metric = 'sleep_minutes_per_night' "
        "ORDER BY created_at DESC, id DESC LIMIT 1"
    ).fetchone()
    if row is not None and row[0] and row[0] > 0:
        return row[0]
    return load_config()["sleep"]["goal_minutes_per_night"]


def recovery_scale(cfg: dict | None = None) -> dict:
    """The score's centre and word bands (FR-014), so clients never hard-code
    what "usual" or "go easy" mean on the 0-100 scale."""
    rcfg = (cfg or load_config())["recovery_score"]
    return {"centre": rcfg["centre"], **rcfg["bands"]}


def compute_recovery(conn: sqlite3.Connection, cfg: dict | None = None) -> dict:
    cfg = cfg or load_config()
    window_days = cfg["baselines"]["window_days"]
    min_required = cfg["baselines"]["min_nights_required"]
    rcfg = cfg["recovery_score"]
    min_sd = rcfg["min_sd"]

    def _latest_z(metric: str, component: str) -> float | None:
        values = _series_values(conn, metric, window_days)
        if not values:
            return None
        baseline = baselines.compute_baseline(values, window_days=window_days, min_required=min_required)
        return recovery.recovery_z(values[-1], baseline, min_sd[component])

    hrv_z = _latest_z("heart_rate_variability_ms", "hrv")
    rhr_z = _latest_z("resting_heart_rate_bpm", "resting_heart_rate")

    sleep_values = _sleep_durations_minutes(conn, window_days)
    sleep_z = None
    if sleep_values:
        sleep_baseline = baselines.compute_baseline(
            sleep_values, window_days=window_days, min_required=min_required
        )
        sleep_z = recovery.recovery_z(sleep_values[-1], sleep_baseline, min_sd["sleep"])

    result = recovery.compute_recovery_score(
        hrv_z=hrv_z,
        resting_heart_rate_z=rhr_z,
        sleep_z=sleep_z,
        weights=rcfg["weights"],
        centre=rcfg["centre"],
        slope=rcfg["slope"],
    )
    return {
        "score": result.score,
        "subscores": result.subscores,
        "valid": result.valid,
        "status": result.status,
        "scale": recovery_scale(cfg),
    }


def recovery_by_day(
    conn: sqlite3.Connection, dates: list[str], cfg: dict | None = None
) -> dict[str, float | None]:
    """Recovery score as of each local date in `dates` (None when that day
    has none of HRV / resting heart rate / sleep, or no valid baseline).

    Same rule as compute_recovery (FR-014) — z of the day's value against the
    baseline window ending that day — but evaluated per day instead of at the
    latest value, so coach tools can report a past day's score and a trend.
    A day's own reading is required: a day without a synced HRV never borrows
    an older night's value."""
    cfg = cfg or load_config()
    if not dates:
        return {}
    window_days = cfg["baselines"]["window_days"]
    min_required = cfg["baselines"]["min_nights_required"]
    rcfg = cfg["recovery_score"]
    min_sd = rcfg["min_sd"]

    today = date.fromisoformat(today_str())
    lookback = (today - date.fromisoformat(min(dates))).days + window_days + 1
    series = {
        "hrv": dict(get_metric_series(conn, "heart_rate_variability_ms", lookback)),
        "resting_heart_rate": dict(get_metric_series(conn, "resting_heart_rate_bpm", lookback)),
        "sleep": dict(sleep_minutes_by_night(conn, lookback)),
    }

    def _z(values: dict[str, float], day: str, component: str) -> float | None:
        if day not in values:
            return None
        start = (date.fromisoformat(day) - timedelta(days=window_days - 1)).isoformat()
        window = [v for d, v in sorted(values.items()) if start <= d <= day]
        baseline = baselines.compute_baseline(window, window_days=window_days, min_required=min_required)
        return recovery.recovery_z(window[-1], baseline, min_sd[component])

    out: dict[str, float | None] = {}
    for day in dates:
        result = recovery.compute_recovery_score(
            hrv_z=_z(series["hrv"], day, "hrv"),
            resting_heart_rate_z=_z(series["resting_heart_rate"], day, "resting_heart_rate"),
            sleep_z=_z(series["sleep"], day, "sleep"),
            weights=rcfg["weights"],
            centre=rcfg["centre"],
            slope=rcfg["slope"],
        )
        out[day] = result.score
    return out


def compute_anomaly_flags(conn: sqlite3.Connection, cfg: dict | None = None) -> dict[str, dict]:
    cfg = cfg or load_config()
    window_days = cfg["baselines"]["window_days"]
    min_required = cfg["baselines"]["min_nights_required"]
    z_threshold = cfg["anomaly_flags"]["z_score_threshold"]
    consecutive = cfg["anomaly_flags"]["consecutive_nights_before_flag"]
    directions: dict[str, str] = cfg["anomaly_flags_metrics"]

    # Baseline comes from history *before* the recent lookback window (by
    # calendar date, since the series can be sparse), so the nights being
    # tested for a spike don't also pull the baseline toward themselves.
    recent_cutoff = cutoff_str(_ANOMALY_LOOKBACK_NIGHTS)

    results = {}
    for metric, direction in directions.items():
        series = get_metric_series(conn, metric, window_days + _ANOMALY_LOOKBACK_NIGHTS)
        history_for_baseline = [v for d, v in series if d < recent_cutoff]
        recent = [v for d, v in series if d >= recent_cutoff]
        baseline = baselines.compute_baseline(
            history_for_baseline, window_days=window_days, min_required=min_required
        )
        result = anomaly.detect_anomaly(
            recent,
            baseline,
            z_threshold=z_threshold,
            consecutive_nights=consecutive,
            direction=direction,
        )
        results[metric] = {
            "flagged": result.flagged,
            "consecutive_count": result.consecutive_count,
            "latest_z": result.latest_z,
            "status": result.status,
            "baseline": {
                "mean": baseline.mean,
                "stddev": baseline.stddev,
                "n": baseline.n,
                "valid": baseline.valid,
            },
        }
    return results


def compute_training_load(conn: sqlite3.Connection, cfg: dict | None = None) -> dict:
    cfg = cfg or load_config()
    min_days = cfg["training_load"]["min_days"]
    load_metric = cfg["training_load"]["load_metric"]
    lookback = max(min_days, 14)

    load_series = _series_values(conn, load_metric, lookback)
    # Recovery-trend proxy: raw HRV series (higher = better recovered). A
    # true per-day recovery-score history would need a rolling baseline
    # computed as-of each day, which is more than this phase needs.
    recovery_series = _series_values(conn, "heart_rate_variability_ms", lookback)

    result = training_load.detect_overreaching(load_series, recovery_series, min_days=min_days)
    return {
        "load_trend": result.load_trend,
        "recovery_trend": result.recovery_trend,
        "overreaching": result.overreaching,
        "valid": result.valid,
        "status": result.status,
    }


def compute_sedentary(conn: sqlite3.Connection, cfg: dict | None = None) -> dict:
    cfg = cfg or load_config()
    threshold = cfg["sedentary"]["threshold_minutes"]
    min_days = cfg["sedentary"]["min_consecutive_days"]

    # Only completed days count: today is still accumulating and almost always
    # under the threshold in the morning, which would reset the streak daily.
    today = today_str()
    values = [
        v
        for d, v in get_metric_series(conn, "sedentary_minutes", max(min_days, 14) + 1)
        if d < today
    ]
    result = sedentary.detect_sedentary_pattern(
        values, threshold_minutes=threshold, min_consecutive_days=min_days
    )
    return {
        "current_streak_days": result.current_streak_days,
        "flagged": result.flagged,
        "threshold_minutes": threshold,
    }


def compute_journal_correlations(conn: sqlite3.Connection, cfg: dict | None = None) -> list[dict]:
    cfg = cfg or load_config()
    jc_cfg = cfg["journal_correlation"]
    min_sample = jc_cfg["min_sample_size"]
    factors: list[str] = jc_cfg["factors"]
    metrics: list[str] = jc_cfg["metrics"]

    rows = conn.execute("SELECT date, entry_json FROM journal ORDER BY date").fetchall()
    entries = {d: json.loads(e) for d, e in rows}

    results = []
    for metric in metrics:
        series = dict(get_metric_series(conn, metric, 3650))
        for factor in factors:
            flags: list[bool] = []
            next_values: list[float | None] = []
            for entry_date, entry in entries.items():
                next_day = (date.fromisoformat(entry_date) + timedelta(days=1)).isoformat()
                flags.append(bool(entry.get(factor)))
                next_values.append(series.get(next_day))
            result = correlate_journal_factor(
                flags, next_values, factor=factor, metric=metric, min_sample_size=min_sample
            )
            results.append(
                {
                    "factor": result.factor,
                    "metric": result.metric,
                    "r": result.r,
                    "n": result.n,
                    "sufficient": result.sufficient,
                }
            )
    return results


def compute_insights(conn: sqlite3.Connection, cfg: dict | None = None) -> dict:
    cfg = cfg or load_config()
    return {
        "recovery": compute_recovery(conn, cfg),
        "anomaly_flags": compute_anomaly_flags(conn, cfg),
        "training_load": compute_training_load(conn, cfg),
        "sedentary": compute_sedentary(conn, cfg),
        "journal_correlations": compute_journal_correlations(conn, cfg),
    }
