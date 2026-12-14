"""Glue between the SQLite-backed query helpers (app.api._queries) and the
pure functions in app.metrics.* — produces API-ready dicts. Unlike its
sibling modules this one reads the database and config.yaml, but it still
only knows about the metrics domain (not HTTP), so app.api.summary/vitals/
insights import from here rather than reaching into app.metrics.* directly."""

import json
import math
import sqlite3
import statistics
from datetime import date, datetime, timedelta

from app.api._queries import TZ, cutoff_str, get_metric_series, today_str
from app.metrics import anomaly, baselines, hrv, recovery, sedentary, training_load
from app.metrics.config import load_config
from app.metrics.journal_correlation import correlate_journal_factor
from app.metrics.sleep import asleep_minutes, main_sleep_by_night, night_date, night_sleep_minutes

# How many recent nights to look back over when counting an anomaly streak.
# Independent of the baseline window (FR-012) and at least as long as any
# reasonable `consecutive_nights_before_flag` config value.
_ANOMALY_LOOKBACK_NIGHTS = 14


def _series_values(conn: sqlite3.Connection, metric: str, days: int) -> list[float]:
    return [v for _, v in get_metric_series(conn, metric, days)]


def sleep_minutes_by_night(conn: sqlite3.Connection, window_days: int) -> list[tuple[str, float]]:
    """(night date, minutes asleep) per night, oldest first; a night with no
    stages falls back to time in bed (night_sleep_minutes). Nightly sleep
    isn't one of app.api._queries's ALL_METRICS (it's derived from
    sleep_sessions, not a stored scalar), so it's pulled directly here.
    Same rule as /api/sleep (backlog C8): nights keyed by wake date
    (FR-023), main sleep only (the longest session by time in bed; a nap
    never becomes the "latest night" nor drags the baseline down), and a
    night with no synced session is simply absent, never 0."""
    cutoff = cutoff_str(window_days)
    rows = conn.execute(
        "SELECT start_time, end_time, payload_json FROM sleep_sessions WHERE end_time >= ? ORDER BY end_time",
        (cutoff,),
    ).fetchall()
    sessions = [
        {
            "night_date": night_date(end),
            "duration_minutes": (datetime.fromisoformat(end) - datetime.fromisoformat(start)).total_seconds() / 60,
            "stages": json.loads(payload_json).get("stages", []),
        }
        for start, end, payload_json in rows
    ]
    by_night = main_sleep_by_night(sessions)
    return [(night, night_sleep_minutes(by_night[night])) for night in sorted(by_night)]


def _sleep_durations_minutes(conn: sqlite3.Connection, window_days: int) -> list[float]:
    """One minutes-asleep figure per night (oldest first), for the FR-014 sleep input."""
    return [minutes for _, minutes in sleep_minutes_by_night(conn, window_days)]


def effective_sleep_goal(conn: sqlite3.Connection) -> int | float:
    """Nightly sleep goal in minutes (R2-16, RG-15): the reference sleep goal (newest every-day
    goal, else newest days-a-week goal), else the config.yaml default."""
    from app.metrics.goals import reference_goal

    goal = reference_goal(conn, "sleep_minutes_per_night")
    if goal is not None and goal["target"] and goal["target"] > 0:
        return goal["target"]
    return load_config()["sleep"]["goal_minutes_per_night"]


def recovery_scale(cfg: dict | None = None) -> dict:
    """The score's centre and word bands (FR-014), so clients never hard-code
    what "usual" or "go easy" mean on the 0-100 scale."""
    rcfg = (cfg or load_config())["recovery_score"]
    return {"centre": rcfg["centre"], **rcfg["bands"]}


def _hrv_zs(ln: dict[str, float], day: str, cfg: dict) -> tuple[float | None, float | None]:
    """(last-night z, 7-day-trend z) of ln RMSSD for `day`, both against the same
    baseline window ending that day. A day without its own reading has neither: the
    trend never stands in for a missing night. The trend z is None under 3 nights."""
    if day not in ln:
        return None, None
    window_days = cfg["baselines"]["window_days"]
    rcfg = cfg["recovery_score"]
    base = hrv.baseline_as_of(ln, day, window_days=window_days, min_required=cfg["baselines"]["min_nights_required"])
    min_sd = rcfg["min_sd"]["hrv"]
    last_z = recovery.recovery_z(ln[day], base, min_sd)
    trend = hrv.trend_mean_ln(ln, day)
    trend_z = recovery.recovery_z(trend, base, min_sd) if trend is not None else None
    return last_z, trend_z


def compute_recovery(conn: sqlite3.Connection, cfg: dict | None = None) -> dict:
    cfg = cfg or load_config()
    window_days = cfg["baselines"]["window_days"]
    min_required = cfg["baselines"]["min_nights_required"]
    rcfg = cfg["recovery_score"]
    min_sd = rcfg["min_sd"]

    rhr_values = _series_values(conn, "resting_heart_rate_bpm", window_days)
    rhr_z = None
    if rhr_values:
        baseline = baselines.compute_baseline(rhr_values, window_days=window_days, min_required=min_required)
        rhr_z = recovery.recovery_z(rhr_values[-1], baseline, min_sd["resting_heart_rate"])

    # HRV: the latest reading, on the ln scale, blended with the 7-day trend ending
    # on that reading's date (same math as recovery_by_day for that day).
    hrv_series = dict(get_metric_series(conn, "heart_rate_variability_ms", window_days + 30))
    ln = hrv.to_ln(hrv_series)
    hrv_z = hrv_trend_z = None
    if ln:
        hrv_z, hrv_trend_z = _hrv_zs(ln, max(ln), cfg)

    sleep_values = _sleep_durations_minutes(conn, window_days)
    sleep_z = None
    if sleep_values:
        sleep_baseline = baselines.compute_baseline(
            sleep_values, window_days=window_days, min_required=min_required
        )
        sleep_z = recovery.recovery_z(sleep_values[-1], sleep_baseline, min_sd["sleep"])

    result = recovery.compute_recovery_score(
        hrv_z=hrv_z,
        hrv_trend_z=hrv_trend_z,
        hrv_blend=rcfg["hrv_trend_blend"],
        resting_heart_rate_z=rhr_z,
        sleep_z=sleep_z,
        weights=rcfg["weights"],
        centre=rcfg["centre"],
        slope=rcfg["slope"],
    )
    return {
        "score": result.score,
        "subscores": result.subscores,
        "hrv_parts": result.hrv_parts,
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
    ln = hrv.to_ln(dict(get_metric_series(conn, "heart_rate_variability_ms", lookback + 7)))
    series = {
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
        hrv_z, hrv_trend_z = _hrv_zs(ln, day, cfg)
        result = recovery.compute_recovery_score(
            hrv_z=hrv_z,
            hrv_trend_z=hrv_trend_z,
            hrv_blend=rcfg["hrv_trend_blend"],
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


def compute_hrv_trend(conn: sqlite3.Connection, days: int, cfg: dict | None = None) -> dict:
    """The `hrv_trend` block of /api/vitals: 7-day average, normal range, position,
    steadiness and the two chart lines for the last `days` days (RH-02, RH-03)."""
    cfg = cfg or load_config()
    window_days = cfg["baselines"]["window_days"]
    # Enough history for each shown day's baseline, the steadiness history (60 days)
    # and the "below for N days" run.
    lookback = days + window_days + hrv.STEADINESS_HISTORY_DAYS + hrv.TREND_DAYS
    ln = hrv.to_ln(dict(get_metric_series(conn, "heart_rate_variability_ms", lookback)))
    return hrv.build_trend(
        ln, today_str(), days, window_days=window_days, min_required=cfg["baselines"]["min_nights_required"]
    )


# --- Automatic factors for "what moves your HRV" (RH-04) --------------------



def _rolling_flags(
    values: dict[str, float],
    days: list[str],
    *,
    window_days: int,
    min_nights: int,
    is_yes,
) -> dict[str, bool]:
    """{day: flag} for each of `days` that has its own value and at least
    `min_nights` values in the `window_days` ending that day (the user's usual as of
    then). `is_yes(value, window_values)` decides the flag."""
    out: dict[str, bool] = {}
    for day in days:
        if day not in values:
            continue
        end = date.fromisoformat(day)
        window = [
            values[k]
            for k in ((end - timedelta(days=i)).isoformat() for i in range(window_days))
            if k in values
        ]
        if len(window) < min_nights:
            continue
        out[day] = is_yes(values[day], window)
    return out


def _bedtime_offset(start_time: str) -> float:
    """Minutes after 12:00 (noon) local, so 23:30 and 00:30 are an hour apart."""
    local = datetime.fromisoformat(start_time).astimezone(TZ)
    return float((local.hour * 60 + local.minute - 720) % 1440)


def _night_details(conn: sqlite3.Connection) -> dict[str, dict]:
    """{wake date: {"asleep": minutes|None, "bed": offset}} for each night's main sleep."""
    rows = conn.execute("SELECT start_time, end_time, payload_json FROM sleep_sessions").fetchall()
    sessions = []
    for start, end, payload_json in rows:
        sessions.append(
            {
                "night_date": night_date(end),
                "duration_minutes": (datetime.fromisoformat(end) - datetime.fromisoformat(start)).total_seconds() / 60,
                "start_time": start,
                "stages": json.loads(payload_json).get("stages", []),
            }
        )
    return {
        night: {"asleep": night_sleep_minutes(s), "bed": _bedtime_offset(s["start_time"])}
        for night, s in main_sleep_by_night(sessions).items()
    }


def auto_factor_flags(conn: sqlite3.Connection, cfg: dict, metric_dates: set[str]) -> dict[str, tuple[str, dict[str, bool]]]:
    """{factor: (pairing, {date: flag})} for the automatic factors, from stored data.

    pairing "next_day": the flag is for day D and pairs with the metric filed on D+1.
    pairing "same_night": the flag describes the night filed under its wake-up date D
    and pairs with the metric filed on D (HRV / resting HR are filed under that same
    wake-up date). "Usual" is the user's own median (or top-quarter cut-off) over the
    baseline window ending on that date."""
    jc = cfg["journal_correlation"]
    wanted = jc["auto_factors"]
    window_days = cfg["baselines"]["window_days"]
    min_nights = cfg["baselines"]["min_nights_required"]
    out: dict[str, tuple[str, dict[str, bool]]] = {}
    # Days a flag could be paired with: D where D+1 has the metric, or D itself.
    next_days = sorted(
        {(date.fromisoformat(d) - timedelta(days=1)).isoformat() for d in metric_dates}
    )
    same_days = sorted(metric_dates)

    if "workout_day" in wanted:
        worked = {
            datetime.fromisoformat(start).astimezone(TZ).date().isoformat()
            for (start,) in conn.execute("SELECT start_time FROM workouts")
        }
        # Only days with synced activity count as a "no" (an unsynced day isn't a rest day).
        synced = {d for (d,) in conn.execute("SELECT date FROM daily_summary")}
        out["workout_day"] = ("next_day", {d: d in worked for d in next_days if d in synced})

    if "very_active_day" in wanted:
        azm = dict(get_metric_series(conn, "active_zone_minutes_total", 3650))
        cut = 100 * (1 - jc["very_active_top_fraction"])
        out["very_active_day"] = (
            "next_day",
            _rolling_flags(
                azm, next_days, window_days=window_days, min_nights=min_nights,
                is_yes=lambda v, w: v > 0 and v >= hrv.percentile(w, cut),
            ),
        )

    nights = _night_details(conn) if {"short_sleep", "late_bedtime"} & set(wanted) else {}
    if "short_sleep" in wanted:
        asleep = {n: d["asleep"] for n, d in nights.items() if d["asleep"] is not None}
        margin = jc["short_sleep_margin_minutes"]
        out["short_sleep"] = (
            "same_night",
            _rolling_flags(
                asleep, same_days, window_days=window_days, min_nights=min_nights,
                is_yes=lambda v, w: v < statistics.median(w) - margin,
            ),
        )
    if "late_bedtime" in wanted:
        bed = {n: d["bed"] for n, d in nights.items()}
        margin = jc["late_bedtime_margin_minutes"]
        out["late_bedtime"] = (
            "same_night",
            _rolling_flags(
                bed, same_days, window_days=window_days, min_nights=min_nights,
                is_yes=lambda v, w: v > statistics.median(w) + margin,
            ),
        )
    return out


def is_clear(result, *, significance_z: float, min_rel_diff: float) -> bool:
    """RH-06: enough nights on both sides, |r| beyond chance (|r| >= z / sqrt(n)),
    and a difference of at least `min_rel_diff` of the "no" average."""
    if not result.sufficient or result.r is None or result.diff is None or not result.mean_no or result.n <= 0:
        return False
    beats_chance = abs(result.r) >= significance_z / math.sqrt(result.n)
    big_enough = abs(result.diff) >= min_rel_diff * abs(result.mean_no)
    return beats_chance and big_enough


def _row(result, source: str, *, significance_z: float, min_rel_diff: float) -> dict:
    return {
        "clear": is_clear(result, significance_z=significance_z, min_rel_diff=min_rel_diff),
        "factor": result.factor,
        "metric": result.metric,
        "r": result.r,
        "n": result.n,
        "sufficient": result.sufficient,
        "source": source,
        "n_yes": result.n_yes,
        "n_no": result.n_no,
        "mean_yes": result.mean_yes,
        "mean_no": result.mean_no,
        "diff": result.diff,
    }


def compute_journal_correlations(conn: sqlite3.Connection, cfg: dict | None = None) -> list[dict]:
    """Journal factors (source "journal") and automatic factors (source "auto") against
    next-night HRV and resting HR. Day factors on date D pair with the metric filed on
    D+1; sleep factors pair with the metric filed on the night's own wake-up date."""
    cfg = cfg or load_config()
    jc_cfg = cfg["journal_correlation"]
    min_sample = jc_cfg["min_sample_size"]
    min_group = jc_cfg["min_per_group"]
    clear_rule = {"significance_z": jc_cfg["significance_z"], "min_rel_diff": jc_cfg["min_rel_diff"]}
    factors: list[str] = jc_cfg["factors"]
    metrics: list[str] = jc_cfg["metrics"]

    rows = conn.execute("SELECT date, entry_json FROM journal ORDER BY date").fetchall()
    entries = {d: json.loads(e) for d, e in rows}

    results = []
    for metric in metrics:
        series = dict(get_metric_series(conn, metric, 3650))
        auto = auto_factor_flags(conn, cfg, set(series))
        for factor in factors:
            flags: list[bool] = []
            next_values: list[float | None] = []
            for entry_date, entry in entries.items():
                next_day = (date.fromisoformat(entry_date) + timedelta(days=1)).isoformat()
                flags.append(bool(entry.get(factor)))
                next_values.append(series.get(next_day))
            result = correlate_journal_factor(
                flags, next_values, factor=factor, metric=metric,
                min_sample_size=min_sample, min_per_group=min_group,
            )
            results.append(_row(result, "journal", **clear_rule))
        for factor in jc_cfg["auto_factors"]:
            pairing, flag_by_date = auto.get(factor, ("next_day", {}))
            flags, values = [], []
            for d in sorted(flag_by_date):
                paired = d if pairing == "same_night" else (date.fromisoformat(d) + timedelta(days=1)).isoformat()
                flags.append(flag_by_date[d])
                values.append(series.get(paired))
            result = correlate_journal_factor(
                flags, values, factor=factor, metric=metric,
                min_sample_size=min_sample, min_per_group=min_group,
            )
            results.append(_row(result, "auto", **clear_rule))
    return results


NAP_LOOKBACK_DAYS = 180
# RN-04: what a nap day is compared on. All three belong to the nap's own date D: the night
# that ended on the morning of D (time asleep, sleep score) and D's recovery.
NAP_METRICS = ("asleep_minutes", "sleep_score", "recovery")


def compute_nap_patterns(conn: sqlite3.Connection, cfg: dict | None = None) -> dict:
    """RN-04 (naps): days with a nap against days without, on the night before the nap and
    that day's recovery, with the RH-06 "clear" rule. A nap is any session that isn't its
    day's main sleep (D-N6). Only days with a main sleep count. Naps never enter the figures
    compared (D-N4)."""
    cfg = cfg or load_config()
    jc = cfg["journal_correlation"]
    clear_rule = {"significance_z": jc["significance_z"], "min_rel_diff": jc["min_rel_diff"]}
    start = (date.fromisoformat(today_str()) - timedelta(days=NAP_LOOKBACK_DAYS)).isoformat()
    rows = conn.execute(
        "SELECT start_time, end_time, payload_json FROM sleep_sessions WHERE end_time >= ?", (start,)
    ).fetchall()
    sessions = [
        {
            "night_date": night_date(end),
            "duration_minutes": (datetime.fromisoformat(end) - datetime.fromisoformat(st)).total_seconds() / 60,
            "start_time": st,
            "end_time": end,
            "stages": json.loads(pj).get("stages", []),
        }
        for st, end, pj in rows
    ]
    mains = main_sleep_by_night(sessions)
    days = sorted(mains)
    nap_count: dict[str, int] = {}
    for s in sessions:
        m = mains.get(s["night_date"])
        if m is not None and (s["start_time"], s["end_time"]) != (m["start_time"], m["end_time"]):
            nap_count[s["night_date"]] = nap_count.get(s["night_date"], 0) + 1
    from app.metrics.sleep_nightly import night_qualities  # imports this module

    values: dict[str, dict[str, float]] = {
        "asleep_minutes": {d: night_sleep_minutes(mains[d]) for d in days},
        "sleep_score": {
            n: e["quality"]["score"]
            for n, e in (night_qualities(conn, days[0]) if days else {}).items()
            if e["quality"] and e["quality"]["score"] is not None
        },
        "recovery": {d: v for d, v in recovery_by_day(conn, days, cfg).items() if v is not None} if days else {},
    }
    flags = [d in nap_count for d in days]
    out_rows = []
    for metric in NAP_METRICS:
        result = correlate_journal_factor(
            flags, [values[metric].get(d) for d in days], factor="nap", metric=metric,
            min_sample_size=jc["min_sample_size"], min_per_group=jc["min_per_group"],
        )
        out_rows.append(_row(result, "auto", **clear_rule))
    return {"nap_days": len(nap_count), "days": len(days), "rows": out_rows}


def compute_insights(conn: sqlite3.Connection, cfg: dict | None = None) -> dict:
    cfg = cfg or load_config()
    return {
        "naps": compute_nap_patterns(conn, cfg),
        "recovery": compute_recovery(conn, cfg),
        "anomaly_flags": compute_anomaly_flags(conn, cfg),
        "training_load": compute_training_load(conn, cfg),
        "sedentary": compute_sedentary(conn, cfg),
        "journal_correlations": compute_journal_correlations(conn, cfg),
    }
