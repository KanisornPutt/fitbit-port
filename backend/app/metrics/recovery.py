"""Recovery / readiness score (FR-014): a configurable weighted combination
of HRV, resting heart rate, and sleep duration versus personal baseline.
Locally computed because the Health API does not expose Google's
"Readiness" concept. Weight calibration against the felt rating (FR-019) is
a separate tuning-phase process, not implemented here."""

from dataclasses import dataclass

from app.metrics.baselines import Baseline


def recovery_z(value: float, baseline: Baseline, min_sd: float) -> float | None:
    """z of `value` against the baseline, measured in sd = max(baseline sd,
    min_sd) so a very steady baseline doesn't turn a trivial wobble into a big
    z. None only when the baseline itself is invalid."""
    if not baseline.valid or baseline.mean is None:
        return None
    sd = max(baseline.stddev or 0.0, min_sd)
    if sd <= 0:
        return None
    return (value - baseline.mean) / sd


def _subscore(z: float | None, *, centre: float, slope: float, invert: bool = False) -> float | None:
    """Maps a z-score onto a 0-100 subscore: `centre` = exactly at baseline,
    `slope` points per standard deviation. z is clipped to +/-3 so a single
    wild outlier can't swing the score, then the result is clamped to 0-100."""
    if z is None:
        return None
    signed = -z if invert else z
    clipped = max(-3.0, min(3.0, signed))
    return round(max(0.0, min(100.0, centre + slope * clipped)), 1)


@dataclass(frozen=True)
class RecoveryScore:
    score: float | None
    subscores: dict[str, float | None]
    valid: bool
    status: str  # "ok" | "insufficient_data"
    # The two HRV subscores before blending, and the blend weight (0.9 / RH-01).
    hrv_parts: dict | None = None


def compute_recovery_score(
    *,
    hrv_z: float | None,
    resting_heart_rate_z: float | None,
    sleep_z: float | None,
    weights: dict[str, float],
    centre: float,
    slope: float,
    hrv_trend_z: float | None = None,
    hrv_blend: float = 1.0,
) -> RecoveryScore:
    """HRV subscore = blend * last-night subscore + (1 - blend) * 7-day-trend
    subscore; without a trend z (under 3 nights) it is the last night alone, and
    without a last-night z there is no HRV part (the trend never stands in).

    Any component missing a valid baseline is dropped and the remaining
    weights are renormalized, rather than failing the whole score. Returns
    `valid=False` only when every component is missing."""
    hrv_last = _subscore(hrv_z, centre=centre, slope=slope)
    hrv_trend = _subscore(hrv_trend_z, centre=centre, slope=slope) if hrv_last is not None else None
    hrv = hrv_last
    if hrv_last is not None and hrv_trend is not None:
        hrv = round(hrv_blend * hrv_last + (1 - hrv_blend) * hrv_trend, 1)
    hrv_parts = {"last_night": hrv_last, "trend": hrv_trend, "blend": hrv_blend}
    subscores = {
        "hrv": hrv,
        "resting_heart_rate": _subscore(resting_heart_rate_z, centre=centre, slope=slope, invert=True),
        "sleep": _subscore(sleep_z, centre=centre, slope=slope),
    }
    available = {k: v for k, v in subscores.items() if v is not None}
    total_weight = sum(weights.get(k, 0) for k in available)
    if not available or total_weight <= 0:
        return RecoveryScore(
            score=None, subscores=subscores, valid=False, status="insufficient_data", hrv_parts=hrv_parts
        )

    score = sum(subscores[k] * weights.get(k, 0) for k in available) / total_weight
    return RecoveryScore(score=round(score, 1), subscores=subscores, valid=True, status="ok", hrv_parts=hrv_parts)
