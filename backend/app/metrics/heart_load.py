"""Heart load (0.13.x, our own Cardio Load): how hard the heart worked, from the minute heart rate.

Per minute (D-C1, D-C2): x = (the minute's average - resting) / (max - resting), the share of the
heart-rate reserve. A minute counts when x >= 0.4 AND it is inside a workout or has steps in it or in
the 2 minutes either side (our stand-in for Google's movement check). Its load is the Banister
TRIMP, `x * b * e^(k*x)`, with constants by sex (`app_settings.profile_sex`: "male" / "female",
anything else the middle curve). Resting and max come from `hr_zones` (same fallbacks), per day.

A day's load is the sum of its minutes. It is worked out live from `heart_rate_minutes`; days whose
minutes were freed (retention) read the value `retention.derive` saved in `heart_load_daily`. A day
with no resting rate or no max, or with neither minutes nor a saved value, is unknown (None), never 0.

Weeks run Monday to Sunday. The target is the mean total of the previous 4 full weeks that have at
least 4 days with data, once 3 such weeks exist (D-C5). Status, findings (D-C8) and the 8-week list
the Insights card and the Activity card read come from `weeks_payload`.

Everything for a date range is read with one query per table, never per day.
"""

import bisect
import math
import sqlite3
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from app.api._queries import today_str
from app.config import settings
from app.metrics import hr_zones
from app.metrics.sedentary import steps_by_minute

TZ = ZoneInfo(settings.timezone)

SEX_KEY = "profile_sex"
SEXES = ("female", "male")

# D-C1: (b, k) by sex; "middle" is used when the sex is not set.
CONSTANTS = {"male": (0.64, 1.92), "female": (0.86, 1.67), "middle": (0.75, 1.8)}
FLOOR = 0.4  # D-C2: a minute counts from 40% of the heart-rate reserve
STEP_REACH_MIN = 2  # ... and with steps in the minute or this many minutes either side

# D-C5
TARGET_WEEKS = 4  # the target is the mean of this many previous full weeks ...
MIN_DAYS_IN_WEEK = 4  # ... that have at least this many days with data ...
MIN_WEEKS_FOR_TARGET = 3  # ... and needs at least this many of them
UNDER_BELOW, MAINTAINING_UP_TO, BUILDING_UP_TO = 80, 110, 150  # % of the target
STATUSES = ("under", "maintaining", "building", "too_much")

# D-C8
LOW_STREAK_WEEKS = 3
LAST_DAYS_FOR_RECOVERY = 3
EXTRA_WEEKS = 6  # weeks read before the asked ones: 4 for a target, 2 more for the low-streak finding
MAX_WEEKS = 26
DEFAULT_WEEKS = 8
CHUNK_DAYS = 62  # retention saves in windows this long


def sex_constants(sex: str | None) -> tuple[float, float]:
    return CONSTANTS.get(sex or "", CONSTANTS["middle"])


def reserve_fraction(avg_bpm: float, resting: float, max_hr: float) -> float | None:
    """x, the share of the heart-rate reserve, capped at 1; None when max is not above resting."""
    if max_hr <= resting:
        return None
    return min(1.0, (avg_bpm - resting) / (max_hr - resting))


def minute_load(x: float, sex: str | None) -> float:
    """One minute's load for reserve share `x` (D-C1), 0 below the 40% floor (D-C2)."""
    if x < FLOOR:
        return 0.0
    b, k = sex_constants(sex)
    return x * b * math.exp(k * x)


def minutes_load(rows, resting: float, max_hr: float, sex: str | None) -> float | None:
    """Load of `rows` (each (minute, avg, ...)), all counted: for a workout's own minutes, which
    pass the movement check by being in the workout. None when max is not above resting."""
    if max_hr <= resting:
        return None
    total = 0.0
    for r in rows:
        x = reserve_fraction(r[1], resting, max_hr)
        total += minute_load(x, sex)
    return total


def _round(value: float | None, digits: int = 1) -> float | None:
    return None if value is None else round(value, digits)


def week_start(day: date) -> date:
    return day - timedelta(days=day.weekday())


# --------------------------------------------------------------------------
# Day totals for a range


def _setting(conn: sqlite3.Connection, key: str) -> str | None:
    row = conn.execute("SELECT value FROM app_settings WHERE key = ?", (key,)).fetchone()
    return row[0] if row and row[0] else None


def profile_sex(conn: sqlite3.Connection) -> str | None:
    raw = _setting(conn, SEX_KEY)
    return raw if raw in SEXES else None


def _local(iso: str) -> datetime:
    dt = datetime.fromisoformat(iso)
    return dt.astimezone(TZ) if dt.tzinfo else dt.replace(tzinfo=TZ)


def _vitals_series(conn: sqlite3.Connection, metric: str, until: date) -> tuple[list[str], list[float]]:
    rows = conn.execute(
        "SELECT date, value FROM vitals_daily WHERE metric = ? AND value IS NOT NULL AND date <= ? ORDER BY date",
        (metric, until.isoformat()),
    ).fetchall()
    return [r[0] for r in rows], [r[1] for r in rows]


class _Bounds:
    """Resting and max heart rate for each day of a range, the same answers as
    `hr_zones.resting_heart_rate` / `max_heart_rate` without a query per day."""

    def __init__(self, conn: sqlite3.Connection, first: date, last: date, day_max: dict[str, float]):
        self.setting = None
        raw = _setting(conn, "profile_max_hr")
        if raw:
            try:
                self.setting = int(float(raw))
            except ValueError:
                pass
        self.birth = hr_zones._birth_date(conn)
        self.resting_dates, self.resting_values = _vitals_series(conn, "resting_heart_rate_bpm", last)
        self.peak_dates, self.peak_values = _vitals_series(conn, "heart_rate_zone_peak_max_bpm", last)
        self.day_max = day_max  # highest minute average per date, from first - 89 days on
        self.first = first

    def resting(self, day: date) -> int | None:
        key = day.isoformat()
        i = bisect.bisect_right(self.resting_dates, key) - 1
        if i < 0:
            return None
        low = (day - timedelta(days=hr_zones.RESTING_LOOKBACK_DAYS)).isoformat()
        return round(self.resting_values[i]) if self.resting_dates[i] >= low else None

    def max(self, day: date) -> int | None:
        if self.setting is not None:
            return self.setting
        est = hr_zones.estimate_max_hr(self.birth, day)
        if est is not None:
            top = None
            for back in range(hr_zones.REACHED_DAYS):
                v = self.day_max.get((day - timedelta(days=back)).isoformat())
                if v is not None and (top is None or v > top):
                    top = v
            return round(top) if top is not None and round(top) > est else est
        i = bisect.bisect_right(self.peak_dates, day.isoformat()) - 1
        return round(self.peak_values[i]) if i >= 0 else None


def day_loads(conn: sqlite3.Connection, first: date, last: date) -> dict[str, dict]:
    """Heart load for each local day of [first, last]: `{date: {"load", "minutes", "source"}}`. `source` is "live" (from the minutes), "saved" (from
    `heart_load_daily`) or None (unknown, load None). One query per table for the whole range."""
    if last < first:
        return {}
    lo, hi = first.isoformat(), (last + timedelta(days=1)).isoformat()
    sex = profile_sex(conn)

    # Highest minute average per date (a date in here has minutes), including the 89 days before
    # the range ("reached" max).
    before = (first - timedelta(days=hr_zones.REACHED_DAYS - 1)).isoformat()
    day_max = dict(
        conn.execute(
            "SELECT substr(minute, 1, 10), MAX(avg_bpm) FROM heart_rate_minutes WHERE minute >= ? AND minute < ? "
            "GROUP BY 1",
            (before, hi),
        ).fetchall()
    )
    bounds = _Bounds(conn, first, last, day_max)

    # Only minutes at the 40% floor or above can count, so the rest (most of a day) stay in the
    # database. The lowest floor of the range, less a margin; the exact test per day is below.
    limits: dict[str, tuple[int, int]] = {}
    for n in range((last - first).days + 1):
        day = first + timedelta(days=n)
        if day.isoformat() not in day_max:
            continue
        resting, top = bounds.resting(day), bounds.max(day)
        if resting is not None and top is not None and top > resting:
            limits[day.isoformat()] = (resting, top)
    by_date: dict[str, list[tuple[int, float]]] = {}
    if limits:
        lowest = min(r + FLOOR * (t - r) for r, t in limits.values()) - 1
        for key, avg in conn.execute(
            "SELECT minute, avg_bpm FROM heart_rate_minutes WHERE minute >= ? AND minute < ? AND avg_bpm >= ?"
            " ORDER BY minute",
            (lo, hi, lowest),
        ):
            by_date.setdefault(key[:10], []).append((int(key[11:13]) * 60 + int(key[14:16]), float(avg)))

    # Steps (a minute with steps, as an absolute minute number) and workouts.
    origin = first.toordinal()

    def absolute(dt: datetime) -> float:
        return (dt.date().toordinal() - origin) * 1440 + dt.hour * 60 + dt.minute + dt.second / 60

    step_lo, step_hi = (first - timedelta(days=1)).isoformat(), (last + timedelta(days=2)).isoformat()
    intervals = [
        (_local(s), _local(e), src, n)
        for s, e, src, n in conn.execute(
            "SELECT start_time, end_time, source, count FROM steps_intervals "
            "WHERE start_time >= ? AND start_time < ? AND count > 0",
            (step_lo, step_hi),
        )
    ]
    moving: set[int] = set()
    for key, count in steps_by_minute(intervals).items():
        if count > 0:
            moving.add((date.fromisoformat(key[:10]).toordinal() - origin) * 1440 + int(key[11:13]) * 60 + int(key[14:16]))

    workout_spans: list[tuple[int, int]] = []  # (first minute, end minute exclusive)
    for s, e in conn.execute(
        "SELECT start_time, end_time FROM workouts WHERE start_time < ? AND end_time >= ?", (step_hi, step_lo)
    ):
        a, b = int(absolute(_local(s))), round(absolute(_local(e)))
        if b > a:
            workout_spans.append((a, b))
    in_workout: set[int] = set()
    for a, b in workout_spans:
        in_workout.update(range(a, b))

    saved = {
        d: (load, minutes)
        for d, load, minutes in conn.execute(
            "SELECT date, load, minutes FROM heart_load_daily WHERE date >= ? AND date < ?", (lo, hi)
        )
    }

    days: dict[str, dict] = {}
    for n in range((last - first).days + 1):
        day = first + timedelta(days=n)
        key = day.isoformat()
        if key not in day_max:
            if key in saved and saved[key][0] is not None:
                days[key] = {"load": saved[key][0], "minutes": saved[key][1], "source": "saved"}
            else:
                days[key] = {"load": None, "minutes": 0, "source": None}
            continue
        if key not in limits:
            days[key] = {"load": None, "minutes": 0, "source": None}
            continue
        resting, top = limits[key]
        base = n * 1440
        total, counted = 0.0, 0
        for minute, avg in by_date.get(key, []):
            x = (avg - resting) / (top - resting)
            if x < FLOOR:
                continue
            t = base + minute
            if t not in in_workout and not any((t + d) in moving for d in range(-STEP_REACH_MIN, STEP_REACH_MIN + 1)):
                continue
            total += minute_load(min(1.0, x), sex)
            counted += 1
        days[key] = {"load": total, "minutes": counted, "source": "live"}

    return days


# --------------------------------------------------------------------------
# Saving before minutes are freed (retention)


def save_days(conn: sqlite3.Connection, first: date, last: date, only: set[str] | None = None) -> int:
    """Save the load of every day of [first, last] that still has minutes (`only` limits it to those
    dates), so it survives freeing minute detail. Caller commits. Returns the days saved."""
    stamp = datetime.now().astimezone().isoformat()
    saved = 0
    day = first
    while day <= last:
        end = min(day + timedelta(days=CHUNK_DAYS - 1), last)
        result = day_loads(conn, day, end)
        rows = [
            (d, v["load"], v["minutes"], stamp)
            for d, v in result.items()
            if v["source"] == "live" and v["load"] is not None and (only is None or d in only)
        ]
        conn.executemany(
            "INSERT INTO heart_load_daily (date, load, minutes, computed_at) VALUES (?, ?, ?, ?)"
            " ON CONFLICT(date) DO UPDATE SET load = excluded.load, minutes = excluded.minutes,"
            " computed_at = excluded.computed_at",
            rows,
        )
        saved += len(rows)
        day = end + timedelta(days=1)
    return saved


def save_for_days(conn: sqlite3.Connection, days: set[str]) -> int:
    """`save_days` for an arbitrary set of ISO dates (an import's days), in runs."""
    saved = 0
    ordered = sorted(days)
    i = 0
    while i < len(ordered):
        start = date.fromisoformat(ordered[i])
        j = i
        while j + 1 < len(ordered) and (date.fromisoformat(ordered[j + 1]) - start).days < CHUNK_DAYS:
            j += 1
        saved += save_days(conn, start, date.fromisoformat(ordered[j]), only=set(ordered[i : j + 1]))
        i = j + 1
    return saved


# --------------------------------------------------------------------------
# Weeks


def status_for(pct: float | None) -> str | None:
    """D-C5: under 80, 80-110 maintaining, over 110 up to 150 building, over 150 too much."""
    if pct is None:
        return None
    if pct < UNDER_BELOW:
        return "under"
    if pct <= MAINTAINING_UP_TO:
        return "maintaining"
    if pct <= BUILDING_UP_TO:
        return "building"
    return "too_much"


def _pct(total: float, target: float | None) -> int | None:
    if not target or target <= 0:
        return None
    return math.floor(total / target * 100 + 0.5)


def weekly_target(previous: list[tuple[float, int]]) -> float | None:
    """`previous` are (total, days with data) of the full weeks before, oldest first. The target is
    the mean total of the last 4 of them that have at least 4 days with data; None when fewer than
    3 qualify."""
    good = [total for total, days in previous[-TARGET_WEEKS:] if days >= MIN_DAYS_IN_WEEK]
    if len(good) < MIN_WEEKS_FOR_TARGET:
        return None
    return sum(good) / len(good)


def _finding(week: dict, history: list[dict], recovery: dict[str, float | None], normal: float, today: date) -> dict | None:
    """D-C8, for one week. `history` are the weeks before it (oldest first)."""
    pct = week["pct"]
    if pct is None:
        return None
    end = date.fromisoformat(week["end"])
    scored = [
        (key, recovery[key])
        for key in (d["date"] for d in week["days"])
        if key <= today.isoformat() and recovery.get(key) is not None
    ][-LAST_DAYS_FOR_RECOVERY:]
    scores = [round(v) for _, v in scored]
    three = [w["pct"] for w in (history + [week])[-LOW_STREAK_WEEKS:]]
    low_days = sum(1 for _, v in scored if v < normal)
    base = {"pct": pct, "recovery": scores, "weeks_pct": three}
    if pct > BUILDING_UP_TO and low_days >= 2:
        return {"kind": "spike_recovery_dropping", **base}
    if pct > MAINTAINING_UP_TO and scored and sum(v for _, v in scored) / len(scored) >= normal:
        return {"kind": "high_recovering_well", **base}
    finished = end < today
    if (
        finished
        and len(three) == LOW_STREAK_WEEKS
        and all(p is not None and p < UNDER_BELOW for p in three)
    ):
        return {"kind": "below_usual_3_weeks", **base}
    return None


def weeks_payload(
    conn: sqlite3.Connection,
    weeks: int = DEFAULT_WEEKS,
    cfg: dict | None = None,
    *,
    with_recovery: bool = True,
    in_week_of: date | None = None,
) -> dict:
    """The `/api/heart-load` body (and Insights' `training_load`): `weeks` Monday-Sunday weeks, the
    current one last (or the one holding `in_week_of`), each with its days, total, target, status
    and finding. Reads `EXTRA_WEEKS` more weeks before them, for the targets and the low-streak
    finding. `with_recovery=False` skips the recovery scores (no recovery fields, no findings): the
    cheap read for goals and the coach."""
    from app.metrics.config import load_config
    from app.metrics.service import recovery_by_day

    cfg = cfg or load_config()
    normal = cfg["recovery_score"]["centre"]
    today = date.fromisoformat(today_str())
    this_start = week_start(in_week_of or today)
    total_weeks = weeks + EXTRA_WEEKS
    first = this_start - timedelta(weeks=total_weeks - 1)

    last_day = min(today, this_start + timedelta(days=6))
    loads = day_loads(conn, first, last_day)
    all_days = [(first + timedelta(days=i)).isoformat() for i in range((last_day - first).days + 1)]
    recovery = recovery_by_day(conn, all_days, cfg) if with_recovery else {}

    built: list[dict] = []
    raw: list[tuple[float, int]] = []  # unrounded (total, days with data) of the weeks so far
    for w in range(total_weeks):
        start = first + timedelta(weeks=w)
        days = []
        total = 0.0
        with_data = 0
        for i in range(7):
            key = (start + timedelta(days=i)).isoformat()
            load = loads.get(key, {}).get("load")
            days.append({"date": key, "load": _round(load)})
            if load is not None:
                total += load
                with_data += 1
        end = start + timedelta(days=6)
        target = weekly_target(raw)
        pct = _pct(total, target)
        finished = end < today
        scores = [recovery.get(d["date"]) for d in days if d["date"] <= today.isoformat()]
        scores = [s for s in scores if s is not None]
        week = {
            "start": start.isoformat(),
            "end": end.isoformat(),
            "partial": not finished,
            "days": days,
            "total": _round(total),
            "days_with_data": with_data,
            "target": _round(target),
            "pct": pct,
            "status": status_for(pct),
            "to_go": _round(max(0.0, target - total)) if target is not None and not finished else None,
            "days_left": max(0, (end - today).days),
            "recovery_avg": _round(sum(scores) / len(scores)) if scores else None,
            "recovery_low_days": sum(1 for s in scores if s < normal),
            "recovery_days": len(scores),
        }
        week["finding"] = _finding(week, built, recovery, normal, today)
        built.append(week)
        raw.append((total, with_data))
    return {"today": today.isoformat(), "recovery_normal": normal, "weeks": built[EXTRA_WEEKS:]}


def current_week(conn: sqlite3.Connection, cfg: dict | None = None) -> dict:
    """The current week of `weeks_payload` (cheapest useful read: 1 week + the extras)."""
    return weeks_payload(conn, 1, cfg, with_recovery=False)["weeks"][-1]


def effective_target(conn: sqlite3.Connection) -> float | None:
    """This week's followed target (for a goal that follows it)."""
    return current_week(conn)["target"]
