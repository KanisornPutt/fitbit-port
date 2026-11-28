"""Anomaly flags (FR-013): a metric is flagged once it crosses a configurable
z-score threshold for a configurable number of consecutive nights — the
illness early-warning pattern (multi-night RHR up, HRV down, skin-temp up,
breathing rate up)."""

from dataclasses import dataclass

from app.metrics.baselines import Baseline


def z_score(value: float, baseline: Baseline) -> float | None:
    if not baseline.valid or baseline.mean is None or not baseline.stddev:
        return None
    return (value - baseline.mean) / baseline.stddev


@dataclass(frozen=True)
class AnomalyResult:
    flagged: bool
    consecutive_count: int
    latest_z: float | None
    status: str  # "ok" | "insufficient_baseline"


def detect_anomaly(
    recent_values: list[float],
    baseline: Baseline,
    *,
    z_threshold: float,
    consecutive_nights: int,
    direction: str = "either",
) -> AnomalyResult:
    """`recent_values` is ordered oldest-to-newest; the last entry is the most
    recent night. `direction` is "above" (flag only when the metric runs
    high, e.g. resting heart rate), "below" (e.g. HRV), or "either"."""
    if not baseline.valid:
        return AnomalyResult(
            flagged=False, consecutive_count=0, latest_z=None, status="insufficient_baseline"
        )

    zscores = [z_score(v, baseline) for v in recent_values]

    def _exceeds(z: float) -> bool:
        if direction == "above":
            return z >= z_threshold
        if direction == "below":
            return z <= -z_threshold
        return abs(z) >= z_threshold

    streak = 0
    for z in reversed(zscores):
        if z is None or not _exceeds(z):
            break
        streak += 1

    latest_z = zscores[-1] if zscores else None
    return AnomalyResult(
        flagged=streak >= consecutive_nights,
        consecutive_count=streak,
        latest_z=round(latest_z, 3) if latest_z is not None else None,
        status="ok",
    )
