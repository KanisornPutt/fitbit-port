"""Recovery / readiness score (FR-014): a configurable weighted combination
of HRV, resting heart rate, and sleep duration versus personal baseline.
Locally computed because the Health API does not expose Google's
"Readiness" concept. Weight calibration against the felt rating (FR-019) is
a separate tuning-phase process, not implemented here."""

from dataclasses import dataclass


def _subscore(z: float | None, *, invert: bool = False) -> float | None:
    """Maps a z-score onto a 0-100 subscore, 50 = exactly at baseline. Clipped
    to +/-3 standard deviations so a single wild outlier can't swing the
    score to 0 or 100."""
    if z is None:
        return None
    signed = -z if invert else z
    clipped = max(-3.0, min(3.0, signed))
    return round(50 + (clipped / 3.0) * 50, 1)


@dataclass(frozen=True)
class RecoveryScore:
    score: float | None
    subscores: dict[str, float | None]
    valid: bool
    status: str  # "ok" | "insufficient_data"


def compute_recovery_score(
    *,
    hrv_z: float | None,
    resting_heart_rate_z: float | None,
    sleep_z: float | None,
    weights: dict[str, float],
) -> RecoveryScore:
    """Any component missing a valid baseline is dropped and the remaining
    weights are renormalized, rather than failing the whole score. Returns
    `valid=False` only when every component is missing."""
    subscores = {
        "hrv": _subscore(hrv_z),
        "resting_heart_rate": _subscore(resting_heart_rate_z, invert=True),
        "sleep": _subscore(sleep_z),
    }
    available = {k: v for k, v in subscores.items() if v is not None}
    total_weight = sum(weights.get(k, 0) for k in available)
    if not available or total_weight <= 0:
        return RecoveryScore(score=None, subscores=subscores, valid=False, status="insufficient_data")

    score = sum(subscores[k] * weights.get(k, 0) for k in available) / total_weight
    return RecoveryScore(score=round(score, 1), subscores=subscores, valid=True, status="ok")
