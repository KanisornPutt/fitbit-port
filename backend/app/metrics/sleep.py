"""Sleep consistency & debt (FR-015): rolling sleep-debt vs a configurable
per-night goal, plus bedtime/wake-time consistency (stddev of time-of-day)."""

import math
from dataclasses import dataclass
from datetime import date, datetime, timedelta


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
    """Circular standard deviation, in minutes, of bedtimes/wake times given
    as minutes-since-midnight, so 23:30 and 00:30 are an hour apart, not 23h
    (R2-14). Clock times are angles on a 24h circle; the spread comes from the
    mean resultant length R as sqrt(-2 ln R). For tight clusters this matches
    the ordinary stddev. None when fewer than two samples exist."""
    n = len(times_of_day_minutes)
    if n < 2:
        return None
    angles = [2 * math.pi * (t % 1440) / 1440 for t in times_of_day_minutes]
    c = sum(math.cos(a) for a in angles) / n
    s = sum(math.sin(a) for a in angles) / n
    r = math.hypot(c, s)
    if r >= 1 - 1e-12:
        return 0.0
    if r <= 1e-12:
        return None  # evenly spread round the clock: no meaningful mean time
    return round(math.sqrt(-2 * math.log(r)) * 1440 / (2 * math.pi), 1)


# --- Nightly aggregation (backlog C8) ---------------------------------------
#
# Rule: a night is keyed by its wake date (FR-023). Each night counts once,
# by its main sleep = the longest session ending that date; shorter sessions
# with the same wake date (naps) never enter the nightly aggregates. This is
# the same session the Sleep page plots per date. A night with no synced
# session is skipped, never counted as 0 minutes. Today's night counts only
# once it has synced; until then the window ends yesterday, so an
# in-progress (or not-yet-synced) night is never "missing".


def night_date(end_time: str) -> str:
    """The local date a night is attributed to: its wake (end) date, so a
    night belongs to the morning you wake up (FR-023 attribution rule)."""
    return end_time[:10]


def main_sleep_by_night(sessions: list[dict]) -> dict[str, dict]:
    """`sessions` are dicts with `night_date` and `duration_minutes`. Returns
    the longest session per night_date (the main sleep; naps dropped)."""
    by_night: dict[str, dict] = {}
    for session in sessions:
        key = session["night_date"]
        existing = by_night.get(key)
        if existing is None or session["duration_minutes"] > existing["duration_minutes"]:
            by_night[key] = session
    return by_night


def window_night_dates(nights: dict[str, object], *, today: date, window_days: int) -> list[str]:
    """The `window_days` night dates (oldest first) an aggregate covers. It
    ends today if today's night has synced, else yesterday."""
    end = today if today.isoformat() in nights else today - timedelta(days=1)
    return [(end - timedelta(days=i)).isoformat() for i in range(window_days - 1, -1, -1)]


@dataclass(frozen=True)
class NightlyWindow:
    nights: list[dict]  # main-sleep sessions present in the window, oldest first
    window_dates: list[str]

    @property
    def nights_counted(self) -> int:
        return len(self.nights)

    @property
    def avg_asleep_minutes(self) -> float | None:
        if not self.nights:
            return None
        return round(sum(night_sleep_minutes(n) for n in self.nights) / len(self.nights), 1)


def nightly_window(by_night: dict[str, dict], *, today: date, window_days: int) -> NightlyWindow:
    dates = window_night_dates(by_night, today=today, window_days=window_days)
    return NightlyWindow(nights=[by_night[d] for d in dates if d in by_night], window_dates=dates)


# --- Per-session stage helpers (shared by /api/sleep, /api/summary and coach_tools) ---


def duration_minutes(start: str, end: str) -> float:
    return round((datetime.fromisoformat(end) - datetime.fromisoformat(start)).total_seconds() / 60, 1)


def stage_minutes(stages: list[dict]) -> dict[str, float]:
    totals: dict[str, float] = {}
    for stage in stages:
        s = datetime.fromisoformat(stage["start"])
        e = datetime.fromisoformat(stage["end"])
        totals[stage["type"]] = totals.get(stage["type"], 0) + (e - s).total_seconds() / 60
    return {k: round(v, 1) for k, v in totals.items()}


def time_in_bed_minutes(stages: list[dict]) -> float | None:
    if not stages:
        return None
    return duration_minutes(stages[0]["start"], stages[-1]["end"])


def asleep_minutes(stages: list[dict]) -> float | None:
    """Time actually asleep: every stage except AWAKE. Distinct from the
    session span / time in bed, which includes falling-asleep, mid-night
    and final-wake AWAKE intervals."""
    if not stages:
        return None
    return round(
        sum(
            duration_minutes(stage["start"], stage["end"])
            for stage in stages
            if stage["type"] != "AWAKE"
        ),
        1,
    )


def stage_segments(stages: list[dict]) -> list[dict]:
    """Compact, time-ordered timeline for the hypnogram: one
    `{"start", "end", "stage"}` per run, with consecutive segments of the same
    stage merged (only when one ends exactly where the next begins; a gap
    keeps them apart). Segments with no duration are dropped."""
    out: list[dict] = []
    for stage in sorted(stages, key=lambda s: datetime.fromisoformat(s["start"])):
        start, end = stage["start"], stage["end"]
        if datetime.fromisoformat(end) <= datetime.fromisoformat(start):
            continue
        last = out[-1] if out else None
        if last and last["stage"] == stage["type"] and datetime.fromisoformat(last["end"]) == datetime.fromisoformat(start):
            last["end"] = end
        else:
            out.append({"start": start, "end": end, "stage": stage["type"]})
    return out


def night_sleep_minutes(session: dict) -> float:
    """The one figure for a night's sleep (release 0.9.1): time asleep when
    the night has stages, else time in bed (`duration_minutes`). `session`
    carries `duration_minutes` and either `stages` or a precomputed
    `asleep_minutes`. A night is never dropped or counted as 0."""
    asleep = session.get("asleep_minutes")
    if asleep is None and session.get("stages"):
        asleep = asleep_minutes(session["stages"])
    return asleep if asleep is not None else session["duration_minutes"]
