"""Journal correlation (FR-018): point-biserial correlation between a
boolean journal factor (caffeine, alcohol, late meal, stress, gym) and a
continuous next-night metric, withheld until a configurable minimum sample
size is met — to avoid over-reading small n."""

from dataclasses import dataclass


@dataclass(frozen=True)
class CorrelationResult:
    factor: str
    metric: str
    r: float | None
    n: int
    sufficient: bool


def _point_biserial(binary: list[int], continuous: list[float]) -> float | None:
    n = len(binary)
    if n < 2:
        return None
    mean_c = sum(continuous) / n
    variance_c = sum((c - mean_c) ** 2 for c in continuous) / n
    if variance_c == 0:
        return None
    std_c = variance_c**0.5

    group1 = [c for b, c in zip(binary, continuous) if b]
    group0 = [c for b, c in zip(binary, continuous) if not b]
    if not group1 or not group0:
        return None

    p = len(group1) / n
    mean1 = sum(group1) / len(group1)
    mean0 = sum(group0) / len(group0)
    return round((mean1 - mean0) / std_c * (p * (1 - p)) ** 0.5, 3)


def correlate_journal_factor(
    factor_flags: list[bool],
    next_night_values: list[float | None],
    *,
    factor: str,
    metric: str,
    min_sample_size: int,
) -> CorrelationResult:
    """`factor_flags[i]` is paired with `next_night_values[i]`; pairs where
    the metric value is missing (not yet synced) are dropped before counting
    `n` against `min_sample_size`."""
    pairs = [(f, v) for f, v in zip(factor_flags, next_night_values) if v is not None]
    n = len(pairs)
    if n < min_sample_size:
        return CorrelationResult(factor=factor, metric=metric, r=None, n=n, sufficient=False)

    binary = [1 if f else 0 for f, _ in pairs]
    continuous = [v for _, v in pairs]
    r = _point_biserial(binary, continuous)
    return CorrelationResult(factor=factor, metric=metric, r=r, n=n, sufficient=True)
