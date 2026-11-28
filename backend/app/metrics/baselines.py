"""Rolling personal baselines (FR-012): mean/stddev per metric over a
configurable window, invalid until a configurable minimum sample size is
met."""

from dataclasses import dataclass


@dataclass(frozen=True)
class Baseline:
    mean: float | None
    stddev: float | None
    n: int
    valid: bool


def compute_baseline(values: list[float], *, window_days: int, min_required: int) -> Baseline:
    """`values` is ordered oldest-to-newest; only the trailing `window_days`
    values are used. Returns an invalid baseline (not an error) when fewer
    than `min_required` samples are available."""
    windowed = values[-window_days:] if window_days else list(values)
    n = len(windowed)
    if n == 0:
        return Baseline(mean=None, stddev=None, n=0, valid=False)

    mean = sum(windowed) / n
    if n >= 2:
        variance = sum((v - mean) ** 2 for v in windowed) / n
        stddev = variance**0.5
    else:
        stddev = None

    return Baseline(
        mean=round(mean, 4),
        stddev=round(stddev, 4) if stddev is not None else None,
        n=n,
        valid=n >= min_required,
    )
