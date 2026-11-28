"""Sedentary pattern detection (FR-017): flags a current streak of days whose
sedentary minutes meet a configurable threshold (e.g. WFH-day patterns)."""

from dataclasses import dataclass


@dataclass(frozen=True)
class SedentaryResult:
    current_streak_days: int
    flagged: bool


def detect_sedentary_pattern(
    daily_sedentary_minutes: list[float], *, threshold_minutes: float, min_consecutive_days: int
) -> SedentaryResult:
    """`daily_sedentary_minutes` ordered oldest-to-newest; the streak is
    counted back from the most recent day."""
    streak = 0
    for minutes in reversed(daily_sedentary_minutes):
        if minutes >= threshold_minutes:
            streak += 1
        else:
            break
    return SedentaryResult(current_streak_days=streak, flagged=streak >= min_consecutive_days)
