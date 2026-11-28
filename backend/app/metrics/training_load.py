"""Training load vs. recovery (FR-016): flags overreaching when active load
is trending up while the recovery trend is trending down. Locally computed
because the Health API does not expose Google's "Cardio Load" concept."""

from dataclasses import dataclass


def _trend_direction(values: list[float]) -> str:
    """Sign of the least-squares slope over `values` (oldest-to-newest)."""
    n = len(values)
    if n < 2:
        return "flat"
    mean_x = (n - 1) / 2
    mean_y = sum(values) / n
    numerator = sum((i - mean_x) * (v - mean_y) for i, v in enumerate(values))
    denominator = sum((i - mean_x) ** 2 for i in range(n))
    if denominator == 0:
        return "flat"
    slope = numerator / denominator
    if slope > 1e-9:
        return "rising"
    if slope < -1e-9:
        return "falling"
    return "flat"


@dataclass(frozen=True)
class TrainingLoadResult:
    load_trend: str  # "rising" | "falling" | "flat" | "unknown"
    recovery_trend: str
    overreaching: bool
    valid: bool
    status: str  # "ok" | "insufficient_data"


def detect_overreaching(
    load_series: list[float], recovery_series: list[float], *, min_days: int
) -> TrainingLoadResult:
    """Both series ordered oldest-to-newest, same cadence (one point/day)."""
    if len(load_series) < min_days or len(recovery_series) < min_days:
        return TrainingLoadResult(
            load_trend="unknown",
            recovery_trend="unknown",
            overreaching=False,
            valid=False,
            status="insufficient_data",
        )
    load_trend = _trend_direction(load_series)
    recovery_trend = _trend_direction(recovery_series)
    overreaching = load_trend == "rising" and recovery_trend == "falling"
    return TrainingLoadResult(load_trend, recovery_trend, overreaching, True, "ok")
