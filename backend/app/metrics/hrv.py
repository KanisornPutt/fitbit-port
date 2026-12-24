"""HRV on a log scale (Release 0.9 / RH-01..RH-03): nightly RMSSD is skewed, so the
baseline, the 7-day trend, the normal range and the steadiness all work on ln(ms).

Pure functions over `{date: ms}` dicts. Every night is filed under its wake-up date
(the same date the sleep session carries), so "the 7 days ending D" means the 7 nights
that ended on D-6 .. D."""

import math
import statistics
from datetime import date, timedelta

from app.metrics import baselines
from app.metrics.baselines import Baseline

TREND_DAYS = 7
MIN_TREND_NIGHTS = 3
RANGE_SD_FACTOR = 0.5  # normal range = baseline mean +/- 0.5 SD of ln RMSSD
MIN_STEADINESS_NIGHTS = 5
MIN_STEADINESS_HISTORY_NIGHTS = 30
STEADINESS_HISTORY_DAYS = 60
STEADINESS_PERCENTILE = 80
RECENT_NIGHTS = 3  # the recent-nights signal: the latest 3 readings ...
RECENT_LOOKBACK_DAYS = 5  # ... from the last 5 days


def to_ln(series: dict[str, float]) -> dict[str, float]:
    """ln of every positive reading."""
    return {d: math.log(v) for d, v in series.items() if v is not None and v > 0}


def _shift(day: str, delta: int) -> str:
    return (date.fromisoformat(day) + timedelta(days=delta)).isoformat()


def window_values(ln: dict[str, float], day: str, n_days: int) -> list[float]:
    """ln values for the `n_days` calendar days ending on `day`, oldest first."""
    out = []
    for i in range(n_days - 1, -1, -1):
        v = ln.get(_shift(day, -i))
        if v is not None:
            out.append(v)
    return out


def baseline_as_of(ln: dict[str, float], day: str, *, window_days: int, min_required: int) -> Baseline:
    """Baseline of ln RMSSD over the `window_days` calendar days ending on `day`."""
    return baselines.compute_baseline(
        window_values(ln, day, window_days), window_days=window_days, min_required=min_required
    )


def trend_mean_ln(ln: dict[str, float], day: str) -> float | None:
    """Mean ln RMSSD over the 7 calendar days ending on `day`; None under 3 nights."""
    values = window_values(ln, day, TREND_DAYS)
    if len(values) < MIN_TREND_NIGHTS:
        return None
    return sum(values) / len(values)


def avg_7d_ms(ln: dict[str, float], day: str) -> float | None:
    mean = trend_mean_ln(ln, day)
    return None if mean is None else math.exp(mean)


def range_ms(baseline: Baseline) -> tuple[float, float] | None:
    """(low, high) in ms = exp(mean ln -/+ 0.5 SD ln); None until the baseline is valid."""
    if not baseline.valid or baseline.mean is None or baseline.stddev is None:
        return None
    half = RANGE_SD_FACTOR * baseline.stddev
    return math.exp(baseline.mean - half), math.exp(baseline.mean + half)


def position_of(value: float, rng: tuple[float, float]) -> str:
    """Against the normal range; a value exactly on a limit is inside."""
    return "above" if value > rng[1] else "below" if value < rng[0] else "inside"


def recent_nights(ln: dict[str, float], day: str) -> tuple[float, list[str]] | None:
    """(average in ms, dates oldest first) of the latest 3 readings from the 5 days
    ending on `day`; None with fewer than 3 (RV-02)."""
    dates = [d for d in (_shift(day, -i) for i in range(RECENT_LOOKBACK_DAYS)) if d in ln][:RECENT_NIGHTS]
    if len(dates) < RECENT_NIGHTS:
        return None
    return math.exp(sum(ln[d] for d in dates) / len(dates)), dates[::-1]


def verdict_of(trend: str | None, recent: str | None) -> str | None:
    """RV-01: the weekly average's and the recent nights' positions as one verdict."""
    if trend is None or recent is None:
        return None
    if trend == "below":
        return "still_low" if recent == "below" else "bouncing_back"
    if recent == "below":
        return "dipping"
    return "above_usual" if trend == "above" else "normal"


def cv_pct(ln: dict[str, float], day: str) -> float | None:
    """Coefficient of variation (%) of ln RMSSD over the 7 days ending on `day`
    (sample SD / mean * 100); None under 5 nights."""
    values = window_values(ln, day, TREND_DAYS)
    if len(values) < MIN_STEADINESS_NIGHTS:
        return None
    mean = sum(values) / len(values)
    if mean == 0:
        return None
    return statistics.stdev(values) / mean * 100


def percentile(values: list[float], pct: float) -> float:
    """Linear-interpolated percentile (like numpy's default)."""
    ordered = sorted(values)
    if len(ordered) == 1:
        return ordered[0]
    pos = (len(ordered) - 1) * pct / 100
    lo = math.floor(pos)
    hi = math.ceil(pos)
    return ordered[lo] + (ordered[hi] - ordered[lo]) * (pos - lo)


def steadiness(ln: dict[str, float], today: str) -> dict:
    """RH-03: this week's CV against the user's own 80th percentile of daily 7-day CV
    over the last 60 days (needs 30+ nights in those 60 days)."""
    nights = len(window_values(ln, today, STEADINESS_HISTORY_DAYS))
    cv = cv_pct(ln, today)
    if cv is None:
        return {"status": "not_enough_nights", "cv_pct": None, "usual_cv_pct_p80": None}
    history = [
        c
        for c in (cv_pct(ln, _shift(today, -i)) for i in range(STEADINESS_HISTORY_DAYS))
        if c is not None
    ]
    if nights < MIN_STEADINESS_HISTORY_NIGHTS or not history:
        return {"status": "not_enough_history", "cv_pct": round(cv, 2), "usual_cv_pct_p80": None}
    p80 = percentile(history, STEADINESS_PERCENTILE)
    return {
        "status": "less_steady" if cv > p80 else "steady",
        "cv_pct": round(cv, 2),
        "usual_cv_pct_p80": round(p80, 2),
    }


def build_trend(ln: dict[str, float], today: str, days: int, *, window_days: int, min_required: int) -> dict:
    """The `hrv_trend` block of /api/vitals (see the 0.9 API contract)."""
    cache: dict[str, tuple[float | None, tuple[float, float] | None]] = {}

    def state(day: str) -> tuple[float | None, tuple[float, float] | None]:
        if day not in cache:
            base = baseline_as_of(ln, day, window_days=window_days, min_required=min_required)
            cache[day] = (avg_7d_ms(ln, day), range_ms(base))
        return cache[day]

    avg, rng = state(today)
    position = None
    if avg is not None and rng is not None:
        position = position_of(avg, rng)
    recent = recent_nights(ln, today)
    recent_position = position_of(recent[0], rng) if recent and rng else None

    days_below = 0
    if position == "below":
        i = 0
        while i < 400:
            a, r = state(_shift(today, -i))
            if a is None or r is None or a >= r[0]:
                break
            days_below += 1
            i += 1

    line, range_line = [], []
    for i in range(days - 1, -1, -1):
        day = _shift(today, -i)
        a, r = state(day)
        if a is None:
            continue
        line.append({"date": day, "value": round(a, 1)})
        if r is not None:
            range_line.append({"date": day, "low": round(r[0], 1), "high": round(r[1], 1)})

    return {
        "nights_in_7": len(window_values(ln, today, TREND_DAYS)),
        "avg_7d_ms": None if avg is None else round(avg, 1),
        "range_low_ms": None if rng is None else round(rng[0], 1),
        "range_high_ms": None if rng is None else round(rng[1], 1),
        "position": position,
        "days_below": days_below,
        "recent": None
        if recent is None
        else {"avg_ms": round(recent[0], 1), "position": recent_position, "dates": recent[1]},
        "verdict": verdict_of(position, recent_position),
        "line": line,
        "range_line": range_line,
        "steadiness": steadiness(ln, today),
    }
