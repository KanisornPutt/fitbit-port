"""Sedentary pattern detection (FR-017): derives each day's sedentary minutes
from per-minute steps / heart rate / sleep, and flags a current streak of
days whose sedentary minutes meet a configurable threshold (e.g. WFH-day
patterns)."""

from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import datetime, timedelta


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


# -- Per-minute derivation of the daily sedentary figure ---------------------
#
# A minute is sedentary only if ALL of these hold:
#   * the device was worn: there is a heart-rate sample or a step record in it
#     (minutes with no data at all are non-wear/unknown, not "sitting");
#   * it isn't inside a sleep session (naps included);
#   * fewer than `moving_steps_per_minute` steps were recorded in it, taking
#     the larger of the per-source counts so phone + wrist don't double up;
#   * heart rate stayed below the day's active (MODERATE) zone floor, so
#     zero-step exercise like cycling isn't counted.

MinuteKey = str  # local wall-clock minute, "YYYY-MM-DDTHH:MM"


_MINUTE = timedelta(minutes=1)


def minute_key(dt: datetime) -> MinuteKey:
    # Not strftime: this runs for every minute of a long range, and isoformat is ~10x faster.
    return dt.isoformat()[:16]


def steps_by_minute(intervals: Iterable[tuple[datetime, datetime, str, int]]) -> dict[MinuteKey, float]:
    """Spread each (start, end, source, count) interval's steps over the
    local minutes it overlaps, proportionally to overlap, then take the max
    across sources per minute. The Fitbit's own records are already exact
    1-minute buckets; the phone's are irregular multi-minute spans."""
    per_source: dict[str, dict[MinuteKey, float]] = defaultdict(lambda: defaultdict(float))
    for start, end, source, count in intervals:
        span = (end - start).total_seconds()
        if span <= 0:
            per_source[source][minute_key(start)] += count
            continue
        if span <= 60 and start.second == 0 and start.microsecond == 0:
            per_source[source][minute_key(start)] += count  # inside one minute, as the Fitbit sends them
            continue
        minutes = per_source[source]
        cursor, minute_start = start, start.replace(second=0, microsecond=0)
        while cursor < end:
            segment_end = min(end, minute_start + _MINUTE)
            share = (segment_end - cursor).total_seconds() / span
            minutes[minute_key(minute_start)] += count * share
            cursor = minute_start = segment_end  # a whole minute, or the end
    merged: dict[MinuteKey, float] = {}
    for minutes in per_source.values():
        for key, value in minutes.items():
            merged[key] = max(merged.get(key, 0.0), value)
    return merged


_CLOCK = [f"T{m // 60:02d}:{m % 60:02d}" for m in range(1440)]


def day_minute_keys(day: str, n_minutes: int = 1440) -> list[MinuteKey]:
    """The first `n_minutes` minute keys of the local date `day` ("YYYY-MM-DD")."""
    return [day + clock for clock in _CLOCK[:n_minutes]]


def sleep_minute_keys(sessions: Iterable[tuple[datetime, datetime]]) -> set[MinuteKey]:
    keys: set[MinuteKey] = set()
    for start, end in sessions:
        cursor = start.replace(second=0, microsecond=0)
        while cursor < end:
            keys.add(minute_key(cursor))
            cursor += timedelta(minutes=1)
    return keys


def count_sedentary_minutes(
    minutes: Iterable[MinuteKey],
    *,
    steps: dict[MinuteKey, float],
    max_bpm: dict[MinuteKey, float],
    asleep: set[MinuteKey],
    moving_steps_per_minute: float,
    active_bpm: float | None,
) -> int:
    total = 0
    for key in minutes:
        if key in asleep:
            continue
        if key not in steps and key not in max_bpm:
            continue  # no data: not worn, don't guess
        if steps.get(key, 0.0) >= moving_steps_per_minute:
            continue
        if active_bpm is not None and max_bpm.get(key, 0.0) >= active_bpm:
            continue
        total += 1
    return total
