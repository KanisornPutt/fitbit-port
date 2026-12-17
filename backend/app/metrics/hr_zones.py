"""Heart-rate zones 1-5 (0.13.x, RA-04) and time in zone for one workout (RA-05).

Zones come from the heart-rate reserve (Karvonen): zone k (1..5) runs from
resting + (40 + 10k)% to resting + (50 + 10k)% of (max - resting). Zone 1 is 50-60% of the
reserve and zone 5 is 90-100%; below zone 1 is "below". A minute's zone is the zone of its average.

Max heart rate, in order: the user's own setting (`app_settings.profile_max_hr`); else
208 - 0.7 x age from the birth date, raised to the highest minute average of the 90 days up to
and including the day when that is higher (`max_source` "reached", else "age"); else Fitbit's
peak-zone maximum for the nearest earlier day ("fitbit"); else none. Resting heart rate is the
day's, else the nearest earlier one within 30 days. Without both there are no zones.
"""

import sqlite3
from datetime import date, timedelta

from app.metrics.sleep_quality import age_years

MAX_HR_MIN, MAX_HR_MAX = 120, 230  # what a typed-in max heart rate may be
REACHED_DAYS = 90  # days (up to and including the day) searched for the highest minute average
RESTING_LOOKBACK_DAYS = 30
ZONE_COUNT = 5

Bounds = list[list[int]]  # five [lo, hi] pairs, zone 1 first


def estimate_max_hr(born: date | None, day: date) -> int | None:
    """208 - 0.7 x age (whole bpm), or None without a usable birth date."""
    age = age_years(born, day)
    if age is None or age < 0:
        return None
    return round(208 - 0.7 * age)


def _setting(conn: sqlite3.Connection, key: str) -> str | None:
    row = conn.execute("SELECT value FROM app_settings WHERE key = ?", (key,)).fetchone()
    return row[0] if row and row[0] else None


def _birth_date(conn: sqlite3.Connection) -> date | None:
    raw = _setting(conn, "profile_birth_date")
    try:
        return date.fromisoformat(raw) if raw else None
    except ValueError:
        return None


def max_heart_rate(conn: sqlite3.Connection, day: date) -> tuple[int, str] | None:
    """(max bpm, max_source) for `day`, or None when nothing gives one."""
    raw = _setting(conn, "profile_max_hr")
    if raw:
        try:
            return int(float(raw)), "setting"
        except ValueError:
            pass
    est = estimate_max_hr(_birth_date(conn), day)
    if est is not None:
        since = (day - timedelta(days=REACHED_DAYS - 1)).isoformat()
        until = (day + timedelta(days=1)).isoformat()
        top = conn.execute(
            "SELECT MAX(avg_bpm) FROM heart_rate_minutes WHERE minute >= ? AND minute < ?", (since, until)
        ).fetchone()[0]
        if top is not None and round(top) > est:
            return round(top), "reached"
        return est, "age"
    row = conn.execute(
        "SELECT value FROM vitals_daily WHERE metric = 'heart_rate_zone_peak_max_bpm' AND date <= ? "
        "AND value IS NOT NULL ORDER BY date DESC LIMIT 1",
        (day.isoformat(),),
    ).fetchone()
    return (round(row[0]), "fitbit") if row else None


def resting_heart_rate(conn: sqlite3.Connection, day: date) -> tuple[int, str] | None:
    """(resting bpm, its date): the day's, else the nearest earlier one within 30 days."""
    row = conn.execute(
        "SELECT value, date FROM vitals_daily WHERE metric = 'resting_heart_rate_bpm' AND value IS NOT NULL "
        "AND date <= ? AND date >= ? ORDER BY date DESC LIMIT 1",
        (day.isoformat(), (day - timedelta(days=RESTING_LOOKBACK_DAYS)).isoformat()),
    ).fetchone()
    return (round(row[0]), row[1]) if row else None


def zone_bounds(resting: float, max_hr: float) -> Bounds | None:
    """Five [lo, hi] bpm pairs (whole bpm; each zone's hi is the next zone's lo), or None when
    max is not above resting."""
    if max_hr <= resting:
        return None
    reserve = max_hr - resting
    cut = [round(resting + (50 + 10 * i) * reserve / 100) for i in range(ZONE_COUNT + 1)]  # 50%..100%
    return [[cut[i], cut[i + 1]] for i in range(ZONE_COUNT)]


def zones_for_day(conn: sqlite3.Connection, day: date) -> dict | None:
    """`{bounds, resting, resting_date, max, max_source}` for the day, or None without both a
    resting rate and a max heart rate."""
    resting = resting_heart_rate(conn, day)
    top = max_heart_rate(conn, day)
    if resting is None or top is None:
        return None
    bounds = zone_bounds(resting[0], top[0])
    if bounds is None:
        return None
    return {"bounds": bounds, "resting": resting[0], "resting_date": resting[1], "max": top[0], "max_source": top[1]}


def zone_of(bpm: float, bounds: Bounds) -> int:
    """0 (below zone 1) or 1..5. Zone 5 takes everything from its lower edge up."""
    zone = 0
    for k, (lo, _hi) in enumerate(bounds, start=1):
        if bpm >= lo:
            zone = k
    return zone


def workout_hr(rows: list[tuple[int, float, int, int]], start_min: int, end_min: int, bounds: Bounds | None) -> dict | None:
    """Heart rate over a workout from `load_day` rows (minute, avg, min, max): the minutes in
    [start, end). None when there are none. `zone_minutes` (five counts) and `below_minutes` are
    None when there are no zones; `coverage` is minutes with readings over the workout's length."""
    inside = [r for r in rows if start_min <= r[0] < end_min]
    if not inside:
        return None
    zone_minutes = below = None
    if bounds is not None:
        zone_minutes = [0] * ZONE_COUNT
        below = 0
        for r in inside:
            z = zone_of(r[1], bounds)
            if z == 0:
                below += 1
            else:
                zone_minutes[z - 1] += 1
    return {
        "avg": round(sum(r[1] for r in inside) / len(inside)),
        "max": max(r[3] for r in inside),
        "zone_minutes": zone_minutes,
        "below_minutes": below,
        "coverage": round(len(inside) / max(1, end_min - start_min), 2),
    }
