"""Heart rate through the day (0.13, RD-01..RD-03).

Two pure functions work on per-minute data: `find_dips` (relative dips, D-H5) and
`quietest_awake`. `load_day` reads one local day (minutes, sleep, naps, workouts, resting heart
rate, waking window) and runs both; the Vitals endpoint and the coach's `get_day` both use it,
so the page and the coach never disagree.

Minutes are minutes of the local day (0..1440). Times in the output are local "HH:MM"; a night
that runs past midnight is clipped to the day and ends at "24:00".

The numbers that decide what counts as a dip live in the constants below, in one place, so
they can be tuned after a few weeks of use.
"""

import json
import sqlite3
from datetime import date, datetime, timedelta
from statistics import median
from zoneinfo import ZoneInfo

from app.config import settings
from app.metrics import heart_load, hr_zones
from app.metrics.sleep import duration_minutes, main_sleep_by_night, night_date

TZ = ZoneInfo(settings.timezone)

# --- Dips (D-H5) ---
DIP_WINDOW_MIN = 30  # length of the stretch that is compared
DIP_SIDE_MIN = 90  # minutes either side that make the level "around it"
DIP_STEP_MIN = 5  # how far the window moves each time
DIP_MIN_DROP_BPM = 4.0  # at least this far below the level around it ...
DIP_MIN_DROP_PCT = 0.06  # ... and at least this share of it
DIP_MAX = 3  # most dips reported per day
DIP_MIN_GAP_MIN = 15  # picked dips are at least this far apart
DIP_WAKE_SKIP_MIN = 30  # the first half hour after waking is left out
DIP_MIN_WINDOW_READINGS = 20  # readings needed inside the window
DIP_MIN_SIDE_READINGS = 60  # readings needed in the 90 + 90 minutes around it
WORKOUT_MARGIN_BEFORE_MIN = 10  # workouts are left out from this long before they start ...
WORKOUT_MARGIN_AFTER_MIN = 20  # ... to this long after they end

# --- Quietest awake stretch (D-H5) ---
QUIET_WINDOW_MIN = 30
QUIET_WAKE_SKIP_MIN = 60  # skip the first hour after waking
QUIET_BED_SKIP_MIN = 60  # and the last hour before bed
QUIET_MIN_WINDOW_READINGS = 20
QUIET_MIN_AWAKE_MIN = 120  # under this much awake data there is no answer

# --- Waking window (D-H4) ---
DEFAULT_WAKE_MIN = 6 * 60  # no sleep record: from 06:00 ...
DEFAULT_BED_MIN = 22 * 60  # ... to 22:00
EVENING_START_MIN = 18 * 60  # a main sleep starting from here counts as the day's bedtime

DAY_MIN = 1440


def clock(minute: float) -> str:
    """'HH:MM' of a minute of the day; 1440 is '24:00'."""
    m = int(round(minute))
    return f"{m // 60:02d}:{m % 60:02d}"


def minute_of(clock_str: str) -> int:
    return int(clock_str[:2]) * 60 + int(clock_str[3:5])


Minutes = list[tuple[int, float]]  # (minute of the day, average bpm)
Span = tuple[int, int]  # (start minute, end minute)


def _in_any(t: int, spans: list[Span]) -> bool:
    return any(s <= t < e for s, e in spans)


def find_dips(minutes: Minutes, sleep: list[Span], workouts: list[Span], wake: int, bed: int) -> list[dict]:
    """Up to `DIP_MAX` 30-minute stretches clearly lower than the level around them.

    A candidate window steps every 5 minutes from `wake` + 30 to `bed`. Sleep, naps (`sleep`)
    and workouts (with their margins) are left out of the window and its surroundings. It
    counts when its mean is at least 4 bpm and 6% below the median of the 90 minutes either
    side. The deepest are picked first and at least 15 minutes apart. Returns dicts
    `{start, end, avg, around, drop}` sorted by start (bpm to 1 dp)."""
    first = wake + DIP_WAKE_SKIP_MIN
    skip = [(s, e) for s, e in sleep] + [
        (s - WORKOUT_MARGIN_BEFORE_MIN, e + WORKOUT_MARGIN_AFTER_MIN) for s, e in workouts
    ]
    by = {t: a for t, a in minutes if first <= t < bed and not _in_any(t, skip)}
    cands = []
    s = first
    while s + DIP_WINDOW_MIN <= bed:
        win = [by[t] for t in range(s, s + DIP_WINDOW_MIN) if t in by]
        if len(win) >= DIP_MIN_WINDOW_READINGS:
            around = [by[t] for t in range(s - DIP_SIDE_MIN, s) if t in by]
            around += [by[t] for t in range(s + DIP_WINDOW_MIN, s + DIP_WINDOW_MIN + DIP_SIDE_MIN) if t in by]
            if len(around) >= DIP_MIN_SIDE_READINGS:
                avg = sum(win) / len(win)
                base = median(around)
                drop = base - avg
                if drop >= DIP_MIN_DROP_BPM and drop >= base * DIP_MIN_DROP_PCT:
                    cands.append((s, s + DIP_WINDOW_MIN, avg, base, drop))
        s += DIP_STEP_MIN
    picked: list[tuple] = []
    for c in sorted(cands, key=lambda c: -c[4]):  # stable: equal drops keep the earlier start
        if len(picked) >= DIP_MAX:
            break
        if all(c[1] + DIP_MIN_GAP_MIN <= p[0] or c[0] >= p[1] + DIP_MIN_GAP_MIN for p in picked):
            picked.append(c)
    return [
        {"start": clock(s), "end": clock(e), "avg": round(a, 1), "around": round(b, 1), "drop": round(d, 1)}
        for s, e, a, b, d in sorted(picked)
    ]


def quietest_awake(minutes: Minutes, sleep: list[Span], wake: int, bed: int) -> dict | None:
    """The 30-minute stretch with the lowest average while awake, from `wake` + 60 to `bed` - 60,
    outside sleep and naps, with at least 20 readings in it (ties go to the earlier window).
    None when there are under 120 awake minutes with readings. `{start, end, avg}`."""
    qs, qe = wake + QUIET_WAKE_SKIP_MIN, bed - QUIET_BED_SKIP_MIN
    awake = {t: a for t, a in minutes if qs <= t < qe and not _in_any(t, sleep)}
    if len(awake) < QUIET_MIN_AWAKE_MIN:
        return None
    best: tuple[int, float] | None = None
    s = qs
    while s + QUIET_WINDOW_MIN <= qe:
        win = [awake[t] for t in range(s, s + QUIET_WINDOW_MIN) if t in awake]
        if len(win) >= QUIET_MIN_WINDOW_READINGS:
            avg = sum(win) / len(win)
            if best is None or avg < best[1]:
                best = (s, avg)
        s += 1
    if best is None:
        return None
    return {"start": clock(best[0]), "end": clock(best[0] + QUIET_WINDOW_MIN), "avg": round(best[1], 1)}


def hourly_summary(rows: list[tuple[int, float, int, int]]) -> list[dict]:
    """`rows` are (minute of the day, avg, min, max). One entry per hour that has readings:
    the mean of the minute averages, the lowest and highest bpm, and how many minutes."""
    hours: dict[int, list[tuple[int, float, int, int]]] = {}
    for r in rows:
        hours.setdefault(r[0] // 60, []).append(r)
    return [
        {
            "hour": h,
            "avg": round(sum(r[1] for r in rs) / len(rs), 1),
            "min": min(r[2] for r in rs),
            "max": max(r[3] for r in rs),
            "minutes": len(rs),
        }
        for h, rs in sorted(hours.items())
    ]


# --------------------------------------------------------------------------
# Loading one day


def _local(iso: str) -> datetime:
    dt = datetime.fromisoformat(iso)
    return dt.astimezone(TZ) if dt.tzinfo else dt.replace(tzinfo=TZ)


def _clip(start_iso: str, end_iso: str, day: date) -> Span | None:
    """The part of [start, end) that falls on local `day`, as minutes of the day."""
    d0 = datetime(day.year, day.month, day.day, tzinfo=TZ)
    s = (_local(start_iso) - d0).total_seconds() / 60
    e = (_local(end_iso) - d0).total_seconds() / 60
    s, e = max(0, int(s)), min(DAY_MIN, int(round(e)))
    return (s, e) if e > s else None


def _sleep_blocks(conn: sqlite3.Connection, day: date) -> list[dict]:
    """Sleep sessions touching `day`: {start, end (minutes, clipped), kind}. Main sleep vs nap
    is the Sleep page's rule: the longest session of a night (filed under its wake date) is the
    main sleep; any other is a nap (D-N6)."""
    d, nxt = day.isoformat(), (day + timedelta(days=1)).isoformat()
    rows = conn.execute(
        "SELECT start_time, end_time FROM sleep_sessions WHERE substr(end_time, 1, 10) IN (?, ?)",
        (d, nxt),
    ).fetchall()
    sessions = [
        {"night_date": night_date(e), "duration_minutes": duration_minutes(s, e), "start_time": s, "end_time": e}
        for s, e in rows
    ]
    main = main_sleep_by_night(sessions)
    out = []
    for s in sessions:
        span = _clip(s["start_time"], s["end_time"], day)
        if span is None:
            continue
        is_main = main[s["night_date"]] is s
        out.append({"start": span[0], "end": span[1], "kind": "sleep" if is_main else "nap",
                    "night_date": s["night_date"]})
    return sorted(out, key=lambda b: b["start"])


def waking_window(blocks: list[dict], day: date) -> tuple[int, int]:
    """(wake, bed) in minutes (D-H4). Wake is the end of the main sleep that ends on this day,
    else 06:00. Bed is the start of a main sleep that starts this evening, else 24:00 when
    there was a wake, else 22:00."""
    d = day.isoformat()
    wake = None
    for b in blocks:
        if b["kind"] == "sleep" and b["night_date"] == d:
            wake = b["end"]
    bed = None
    for b in blocks:
        if b["kind"] == "sleep" and b["night_date"] != d and b["start"] >= EVENING_START_MIN:
            bed = b["start"]
            break
    if wake is None:
        return DEFAULT_WAKE_MIN, bed if bed is not None else DEFAULT_BED_MIN
    return wake, bed if bed is not None else DAY_MIN


def _num(value) -> float | None:
    try:
        return None if value is None else float(value)
    except (TypeError, ValueError):
        return None


def _seconds(value) -> float | None:
    """'1234s' (or a number) as seconds."""
    if isinstance(value, str):
        value = value.strip().removesuffix("s")
    return _num(value)


def _extras(payload: dict) -> dict:
    """What Google's workout summary gives beyond the minutes (each None when it didn't)."""
    m = payload.get("metrics_summary") or {}
    mm, pace, kcal, avg = (_num(m.get(k)) for k in (
        "distanceMillimeters", "averagePaceSecondsPerMeter", "caloriesKcal", "averageHeartRateBeatsPerMinute"))
    durations = m.get("heartRateZoneDurations")
    zones = None
    if isinstance(durations, dict):
        zones = {}
        for name in ("light", "moderate", "vigorous", "peak"):
            sec = _seconds(durations.get(f"{name}Time"))
            zones[name] = None if sec is None else round(sec / 60)
    return {
        "distance_km": None if mm is None else round(mm / 1_000_000, 2),
        "pace_sec_per_km": None if pace is None else round(pace * 1000),
        "calories": None if kcal is None else round(kcal),
        "google_avg_hr": None if avg is None else round(avg),
        "google_zone_minutes": zones,
    }


def _workout_blocks(conn: sqlite3.Connection, day: date) -> list[dict]:
    d, nxt = day.isoformat(), (day + timedelta(days=1)).isoformat()
    rows = conn.execute(
        "SELECT id, start_time, end_time, payload_json FROM workouts WHERE start_time < ? AND end_time >= ? "
        "ORDER BY start_time",
        (nxt, d),
    ).fetchall()
    out = []
    for wid, s, e, payload_json in rows:
        span = _clip(s, e, day)
        if span is None:
            continue
        payload = json.loads(payload_json)
        name = (payload.get("display_name") or "").strip() or "Workout"
        out.append({"id": wid, "start": span[0], "end": span[1], "name": name,
                    "type": payload.get("exercise_type"), "extras": _extras(payload)})
    return out


def _last_synced(conn: sqlite3.Connection) -> str | None:
    row = conn.execute("SELECT last_synced_at FROM sync_state WHERE data_type = 'heart-rate'").fetchone()
    if not row or not row[0]:
        return None
    try:
        return _local(row[0]).isoformat(timespec="seconds")
    except ValueError:
        return None


def minute_rows(conn: sqlite3.Connection, day: date) -> list[tuple[int, float, int, int]]:
    """The day's minute rows as (minute of the day, avg, min, max), oldest first."""
    d, nxt = day.isoformat(), (day + timedelta(days=1)).isoformat()
    return [
        (minute_of(key[11:16]), float(avg), int(mn), int(mx))
        for key, avg, mn, mx in conn.execute(
            "SELECT minute, avg_bpm, min_bpm, max_bpm FROM heart_rate_minutes "
            "WHERE minute >= ? AND minute < ? ORDER BY minute",
            (d, nxt),
        )
    ]


def minute_detail_state(conn: sqlite3.Connection, day: date, has_rows: bool) -> str:
    """"present", "freed" (the day is at or before the applied minute-detail cutoff) or "none" (D-H8)."""
    if has_rows:
        return "present"
    cutoff = conn.execute("SELECT value FROM app_settings WHERE key = 'minute_detail_cutoff'").fetchone()
    return "freed" if cutoff and cutoff[0] and day.isoformat() <= cutoff[0] else "none"


def load_day(conn: sqlite3.Connection, day: date) -> dict:
    """Everything about one local day's heart rate, in minutes of the day:
    `rows` [(minute, avg, min, max)], `sleep` and `workouts` (clipped spans with kind/name),
    `zones` (see hr_zones.zones_for_day), `resting_hr`, `wake`, `bed`, `dips`, `quietest_awake`, `minute_detail`, `last_synced`."""
    d = day.isoformat()
    rows = minute_rows(conn, day)
    blocks = _sleep_blocks(conn, day)
    workouts = _workout_blocks(conn, day)
    wake, bed = waking_window(blocks, day)
    sleep_spans = [(b["start"], b["end"]) for b in blocks]
    workout_spans = [(w["start"], max(w["end"], w["start"] + 5)) for w in workouts]
    series = [(t, a) for t, a, _, _ in rows]
    zones = hr_zones.zones_for_day(conn, day)
    bounds = zones["bounds"] if zones else None
    sex = heart_load.profile_sex(conn)
    for w in workouts:
        w["hr"] = hr_zones.workout_hr(rows, w["start"], w["end"], bounds)
        if w["hr"] is not None:  # heart load of the workout's minutes (null without resting / max)
            inside = [r for r in rows if w["start"] <= r[0] < w["end"]]
            load = heart_load.minutes_load(inside, zones["resting"], zones["max"], sex) if zones else None
            w["hr"]["load"] = None if load is None else round(load, 1)
    resting = conn.execute(
        "SELECT value FROM vitals_daily WHERE date = ? AND metric = 'resting_heart_rate_bpm'", (d,)
    ).fetchone()
    return {
        "date": d,
        "rows": rows,
        "sleep": blocks,
        "workouts": workouts,
        "zones": zones,
        "resting_hr": None if resting is None or resting[0] is None else resting[0],
        "wake": wake,
        "bed": bed,
        "dips": find_dips(series, sleep_spans, workout_spans, wake, bed),
        "quietest_awake": quietest_awake(series, sleep_spans, wake, bed),
        "minute_detail": minute_detail_state(conn, day, bool(rows)),
        "last_synced": _last_synced(conn),
    }
