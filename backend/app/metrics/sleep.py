"""Sleep consistency & debt (FR-015): rolling sleep-debt vs a configurable
per-night goal, plus bedtime/wake-time consistency (stddev of time-of-day)."""

from dataclasses import dataclass


@dataclass(frozen=True)
class SleepDebt:
    debt_minutes: float | None
    nights: int


def compute_sleep_debt(
    durations_minutes: list[float], *, goal_minutes: int, window_days: int
) -> SleepDebt:
    """`durations_minutes` is ordered oldest-to-newest. Positive debt means
    short sleep overall; negative means the user is ahead of the goal."""
    windowed = durations_minutes[-window_days:] if window_days else list(durations_minutes)
    if not windowed:
        return SleepDebt(debt_minutes=None, nights=0)
    debt = sum(goal_minutes - d for d in windowed)
    return SleepDebt(debt_minutes=round(debt, 1), nights=len(windowed))


def consistency_stddev(times_of_day_minutes: list[float]) -> float | None:
    """Stddev, in minutes, of a list of bedtimes/wake times expressed as
    minutes-since-midnight. None when fewer than two samples exist."""
    n = len(times_of_day_minutes)
    if n < 2:
        return None
    mean = sum(times_of_day_minutes) / n
    variance = sum((t - mean) ** 2 for t in times_of_day_minutes) / n
    return round(variance**0.5, 1)
