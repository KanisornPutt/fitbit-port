"""Generate a synthetic demo database (docs/guides/demo-mode.md).

    cd backend && uv run python scripts/seed_demo.py --out data/demo.db

Every number here is invented from a fixed random seed; nothing is read from the
real database or from Google. The data goes in through the same store functions
the sync uses (app/sync/store.py) and the journal/goals code, so the stored shapes
match a real database. It is deterministic: same --today (default: today in
Asia/Bangkok) and --now give the same file.

Safety: DATABASE_URL and SYNC_ENABLED=false are set *before* the app is imported,
so the app's own DB path points at --out, and the script refuses to write to
data/fitbit.db or any file called fitbit.db.
"""

import argparse
import json
import math
import os
import random
import sys
from datetime import date, datetime, time, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

SEED = 20261205
TZ = ZoneInfo("Asia/Bangkok")
DAYS = 60
STEPS_GOAL = 8000


def _parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    p = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    p.add_argument("--out", required=True, type=Path, help="SQLite file to create (replaced if it exists)")
    p.add_argument("--today", type=date.fromisoformat, help="last day, YYYY-MM-DD (default: today in Asia/Bangkok)")
    p.add_argument("--now", help="HH:MM on that day: today's data stops here (default: the current time)")
    p.add_argument("--days", type=int, default=DAYS)
    return p.parse_args(argv)


def _clip(x: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, x))


def at(day: date, minute_of_day: float) -> datetime:
    return datetime.combine(day, time(0), tzinfo=TZ) + timedelta(minutes=minute_of_day)


# -- Sleep -------------------------------------------------------------------


def make_night(rng: random.Random, wake_day: date) -> dict:
    """One main-sleep session ending on `wake_day` (the night is keyed by that date)."""
    weekend = wake_day.weekday() >= 5  # Sat/Sun wake-ups follow a late Fri/Sat evening
    bed_min = rng.gauss(0, 32) + (45 if weekend else 0)  # minutes after 23:00 of the evening before
    start = at(wake_day - timedelta(days=1), 23 * 60 + round(bed_min))
    dur = _clip(rng.gauss(7.45 if weekend else 7.2, 0.55) * 60, 340, 540)
    end = start + timedelta(minutes=round(dur))

    stages: list[tuple[datetime, datetime, str]] = []
    cursor = start

    def add(kind: str, minutes: float) -> None:
        nonlocal cursor
        minutes = min(round(minutes), (end - cursor).total_seconds() / 60)
        if minutes >= 1:
            stages.append((cursor, cursor + timedelta(minutes=minutes), kind))
            cursor += timedelta(minutes=minutes)

    add("AWAKE", rng.randint(2, 8))
    k = 0
    while (end - cursor).total_seconds() > 12 * 60:
        add("LIGHT", rng.randint(22, 44))
        add("DEEP", max(0, rng.gauss(30 - 8 * k, 6)))
        add("LIGHT", rng.randint(8, 24))
        add("REM", max(6, rng.gauss(14 + 8 * k, 5)))
        if rng.random() < 0.55:
            add("AWAKE", rng.randint(2, 7))
        k += 1
    final_awake = min(rng.randint(3, 9), (end - cursor).total_seconds() / 60)
    add("LIGHT", (end - cursor).total_seconds() / 60 - final_awake)
    add("AWAKE", (end - cursor).total_seconds() / 60)

    awake = sum((e - s).total_seconds() for s, e, t in stages if t == "AWAKE") / 60
    return {
        "id": f"demo-sleep-{wake_day:%Y%m%d}",
        "start": start,
        "end": end,
        "type": "STAGES",
        "stages": [{"start": s, "end": e, "type": t} for s, e, t in stages],
        "summary": {
            "minutesInSleepPeriod": str(round(dur)),
            "minutesAsleep": str(round(dur - awake)),
            "minutesAwake": str(round(awake)),
        },
        "duration_h": dur / 60,
    }


def add_short_awakenings(rng: random.Random, night: dict, extra: float) -> None:
    """10-30 short awakenings (mostly 1-4 min) inside the sleep stages, more on short/late nights."""
    sleep_stages = [(st["start"], st["end"]) for st in night["stages"] if st["type"] != "AWAKE"]
    n = round(_clip(rng.gauss(17, 4) + extra, 10, 30))
    taken: list[tuple[datetime, datetime]] = []
    for _ in range(n * 3):
        if len(taken) >= n:
            break
        s0, e0 = rng.choice(sleep_stages)
        length = rng.choices([1, 2, 3, 4, 5, 6], weights=[30, 30, 20, 12, 5, 3])[0]
        room = (e0 - s0).total_seconds() / 60 - length - 2
        if room < 1:
            continue
        a = s0 + timedelta(minutes=1 + rng.randint(0, int(room) - 1 if room >= 2 else 0))
        b = a + timedelta(minutes=length)
        if any(a < y + timedelta(minutes=2) and b > x - timedelta(minutes=2) for x, y in taken):
            continue
        taken.append((a, b))
    night["short_awakenings"] = [{"start": a, "end": b} for a, b in sorted(taken)]


def night_hr(rng: random.Random, night: dict, base: float) -> dict[datetime, int]:
    """Per-minute overnight bpm: deep below the calm baseline, REM/awake above, settling at bedtime."""
    offset = {"DEEP": -3.5, "LIGHT": 0.0, "REM": 3.5, "AWAKE": 11.0}
    out: dict[datetime, float] = {}
    for st in night["stages"]:
        t = st["start"]
        while t < st["end"]:
            out[t] = offset[st["type"]]
            t += timedelta(minutes=1)
    for sa in night["short_awakenings"]:
        t = sa["start"]
        while t < sa["end"]:
            out[t] = 9.0
            t += timedelta(minutes=1)
    series, drift = {}, 0.0
    for t in sorted(out):
        drift = 0.85 * drift + rng.gauss(0, 0.7)  # slow wobble
        settle = 9.0 * math.exp(-(t - night["start"]).total_seconds() / 60 / 22)  # winding down after lights-out
        series[t] = round(base + out[t] + drift + settle + rng.gauss(0, 0.9))
    return series


def make_nap(rng: random.Random, day: date, start_minute: int, minutes: int) -> dict:
    """RN-08 (naps): an afternoon nap on `day` with light/deep stages (a short REM spell on longer
    naps), flagged as a nap the way Google does."""
    start = at(day, start_minute)
    end = start + timedelta(minutes=minutes)
    plan = [("AWAKE", 3), ("LIGHT", round(minutes * 0.45)), ("DEEP", round(minutes * 0.25))]
    if minutes >= 40:
        plan.append(("REM", round(minutes * 0.12)))
    stages, cur = [], start
    for kind, m in plan:
        if m >= 1 and cur + timedelta(minutes=m) < end:
            stages.append({"start": cur, "end": cur + timedelta(minutes=m), "type": kind})
            cur += timedelta(minutes=m)
    stages.append({"start": cur, "end": end, "type": "LIGHT"})
    return {
        "id": f"demo-nap-{day:%Y%m%d}",
        "start": start,
        "end": end,
        "type": "STAGES",
        "stages": stages,
        "summary": {"minutesInSleepPeriod": str(minutes)},
        "short_awakenings": [],
        "main_sleep": False,
        "nap": True,
    }


def nap_hr(rng: random.Random, nap: dict, base: float) -> dict[datetime, int]:
    """Per-minute bpm through a nap: settling from daytime levels, lower in deep sleep."""
    offset = {"DEEP": -4.0, "LIGHT": 0.0, "REM": 3.0, "AWAKE": 8.0}
    series = {}
    for st in nap["stages"]:
        t = st["start"]
        while t < st["end"]:
            settle = 10.0 * math.exp(-(t - nap["start"]).total_seconds() / 60 / 8)
            series[t] = round(base + 4 + offset[st["type"]] + settle + rng.gauss(0, 1.0))
            t += timedelta(minutes=1)
    return series


# -- Steps / heart rate ------------------------------------------------------

WORKOUT_KINDS = [
    # (exercise_type, display_name, minutes, steps/min, kcal/min, km/h or None, bpm)
    ("RUNNING", "Run", (28, 42), 158, 10.5, 9.8, (142, 168)),
    ("WALKING", "Brisk walk", (35, 55), 112, 5.0, 5.6, (108, 126)),
    ("STRENGTH_TRAINING", "Strength", (35, 55), 14, 6.5, None, (105, 148)),
    ("BIKING", "Bike ride", (40, 70), 4, 8.0, 17.0, (118, 150)),
]


# Highest heart rate a demo workout reaches (the effort builds towards it), so the run and the ride
# visit zones up to 5 and 4 for the demo's age and resting rate.
WORKOUT_PEAK_BPM = {"RUNNING": 181, "BIKING": 168, "STRENGTH_TRAINING": 158, "WALKING": 126}


def plan_workouts(rng: random.Random, days: list[date], today: date) -> dict[date, dict]:
    """About three a week, never on `today`; Mon/Wed/Sat-ish with some jitter."""
    out: dict[date, dict] = {}
    for d in days:
        if d == today:
            continue
        p = {0: 0.55, 1: 0.12, 2: 0.6, 3: 0.12, 4: 0.3, 5: 0.6, 6: 0.25}[d.weekday()]
        if rng.random() < p:
            kind = rng.choices(WORKOUT_KINDS, weights=[3, 3, 3, 1])[0]
            typ, name, (lo, hi), spm, kcal_pm, kmh, bpm = kind
            minutes = rng.randint(lo, hi)
            weekend = d.weekday() >= 5
            start = at(d, (8 * 60 + 15 if weekend else 18 * 60 + 10) + rng.randint(-20, 25))
            out[d] = {
                "id": f"demo-workout-{d:%Y%m%d}",
                "type": typ, "name": name, "minutes": minutes, "spm": spm,
                "kcal": round(minutes * kcal_pm * rng.uniform(0.92, 1.08)),
                "km": None if kmh is None else round(kmh * minutes / 60 * rng.uniform(0.95, 1.05), 2),
                "bpm": bpm, "start": start, "end": start + timedelta(minutes=minutes),
            }
    return out


def day_minutes(
    rng: random.Random, day: date, target: int, wake: datetime, bed: datetime, workout: dict | None, cutoff: datetime | None
) -> tuple[dict[datetime, int], dict[datetime, int]]:
    """({minute: steps} for worn awake minutes, {minute: bpm} sparse samples)."""
    last = min(bed, cutoff) if cutoff else bed
    first = wake + timedelta(minutes=6)
    n = int((last - first).total_seconds() // 60)
    if n <= 0:
        return {}, {}
    minutes = [first + timedelta(minutes=i) for i in range(n)]
    steps = {m: (rng.randint(1, 4) if rng.random() < 0.3 else 0) for m in minutes}
    moving = {m: False for m in minutes}
    # Light movement around the house/office: 10-28 steps in ~19% of minutes.
    for m in minutes:
        if rng.random() < 0.19:
            steps[m] = rng.randint(10, 28)

    wo_steps = 0
    bpm_by_minute: dict[datetime, int] = {}
    if workout:
        w = workout
        cur = w["start"]
        while cur < w["end"]:
            if cur in steps:
                steps[cur] = max(0, round(rng.gauss(w["spm"], max(2, w["spm"] * 0.06))))
                moving[cur] = True
                wo_steps += steps[cur]
                bpm_by_minute[cur] = rng.randint(*w["bpm"])
            cur += timedelta(minutes=1)

    base_total = sum(steps.values())
    walk_minutes = max(14, round((target - base_total) / 104))
    # Walks: commute-ish morning, lunch, evening (weekend: late morning, afternoon).
    anchors = [(7 * 60 + 35, 0.3), (12 * 60 + 20, 0.3), (17 * 60 + 40, 0.4)] if day.weekday() < 5 else [(10 * 60 + 30, 0.5), (15 * 60 + 30, 0.5)]
    for a, share in anchors:
        length = max(4, round(walk_minutes * share))
        start = at(day, a + rng.randint(-25, 25))
        for i in range(length):
            m = start + timedelta(minutes=i)
            if m in steps and not moving[m]:
                steps[m] = max(0, round(rng.gauss(104, 9)))
                moving[m] = True
                bpm_by_minute[m] = rng.randint(96, 116)

    # Not worn: a morning shower/charge gap. No record at all for those minutes.
    gap_start = first + timedelta(minutes=rng.randint(10, 40))
    for i in range(rng.randint(25, 40)):
        steps.pop(gap_start + timedelta(minutes=i), None)

    # Sparse heart rate: every 5th minute, plus every workout/walk minute.
    hr: dict[datetime, int] = {}
    for i, m in enumerate(minutes):
        if m not in steps:
            continue
        if m in bpm_by_minute:
            hr[m] = bpm_by_minute[m]
        elif i % 5 == 0:
            hr[m] = round(rng.gauss(71 if steps[m] < 10 else 84, 5))
    return steps, hr


def daytime_hr(rng: random.Random, day: date, steps: dict[datetime, int], workout: dict | None) -> dict[datetime, int]:
    """0.13 RD-09: a realistic daytime curve for every worn minute (the sparse samples from
    `day_minutes` are too thin to draw): calm at a desk, higher while walking, a morning lift, an
    after-lunch dip, and a workout with warm-up, push/rest intervals and a cool-down. Uses its own
    generator, so the rest of the seed is unchanged."""
    out: dict[datetime, int] = {}
    drift = 0.0
    for m in sorted(steps):
        mod = m.hour * 60 + m.minute
        drift = 0.9 * drift + rng.gauss(0, 0.6)
        base = 66.0 + (4.0 if 8 * 60 <= mod < 12 * 60 else 0.0)  # a little higher through the morning
        lunch_dip = -11.0 * math.exp(-(((mod - (14 * 60 + 15)) / 22.0) ** 2))  # the after-lunch lull
        evening = -2.0 if mod >= 20 * 60 else 0.0
        active = 17.0 if steps[m] >= 10 else 0.0  # walking about
        out[m] = round(base + lunch_dip + evening + active + drift + rng.gauss(0, 1.2))
    if workout:
        lo = workout["bpm"][0]
        peak = WORKOUT_PEAK_BPM[workout["type"]]
        n = max(1, int((workout["end"] - workout["start"]).total_seconds() // 60))
        for i in range(n):
            m = workout["start"] + timedelta(minutes=i)
            if m not in steps:
                continue
            main_len = max(1, n - 9)  # minutes between the 5-minute warm-up and the 4-minute cool-down
            t = min(1.0, max(0.0, (i - 5) / main_len))  # effort builds through the session
            if i < 5:  # warm-up: ramp from walking pace to the low end
                level = 80 + (lo - 80) * i / 5
            elif i >= n - 4:  # cool-down
                level = lo - 6 * (i - (n - 5))
            elif i >= n - 6:  # the finish: all out
                level = peak
            elif (i - 5) % 5 < 3:  # push for 3 minutes, rising from steady to hard ...
                level = lo + 8 + (peak - lo - 8) * t
            else:  # ... rest for 2, easing a little less than the pushes
                level = lo + 2 + 0.3 * (peak - lo) * t
            out[m] = round(level + rng.gauss(0, 1.5))
    return out


# -- Heart load story ----------------------------------------------------------

LOAD_LEVEL = 420.0  # a usual week of heart load in the demo
# Finished weeks, newest first: % of the usual week each is topped up to. Together they show all
# four statuses; week 2 back is the spike (recovery dropping through its last three days).
LOAD_PLAN = [72, 175, 118, 97, 62, 100]
OLDER_JITTER = [0.97, 1.05, 0.95, 1.03, 1.0, 0.96]
SESSION_BPM = 148
SESSION_START = 19 * 60 + 30
SESSION_MAX_MINUTES = 150
SESSION_WEEKDAYS = [1, 3, 5, 0, 6, 2, 4]  # which days of a week get an evening session first


def add_session(conn, day: date, share: float, bed_minute: int, rng: random.Random) -> None:
    """An evening of brisk effort on `day`, minute by minute until it adds about `share` heart load.
    Writes minute rows (replacing that evening's calm ones) and a few steps, so the minutes count."""
    from app.metrics import heart_load as hl
    from app.metrics import hr_zones

    resting, top = hr_zones.resting_heart_rate(conn, day), hr_zones.max_heart_rate(conn, day)
    if resting is None or top is None:
        return
    total, n = 0.0, 0
    while total < share and n < SESSION_MAX_MINUTES and SESSION_START + n < bed_minute - 10:
        bpm = round(rng.gauss(SESSION_BPM, 4))
        total += hl.minute_load(hl.reserve_fraction(bpm, resting[0], top[0]), None)
        t = at(day, SESSION_START + n)
        conn.execute(
            "INSERT OR REPLACE INTO heart_rate_minutes VALUES (?, ?, ?, ?, 3, ?, 1, 50, NULL)",
            (t.isoformat()[:16], bpm - 3, bpm, bpm + 3, bpm * 3),
        )
        conn.execute(
            "INSERT INTO steps_intervals VALUES (?, ?, 'FITBIT', 3) ON CONFLICT(start_time, source) DO UPDATE "
            "SET count = MAX(count, 3)",
            (t.isoformat(), (t + timedelta(minutes=1)).isoformat()),
        )
        n += 1


def heart_load_story(conn, days: list[date], today: date, nights: dict, rng: random.Random) -> None:
    """Top the weeks up with evening sessions so the 8-week heart load view shows every status:
    older weeks sit at a usual level, then (newest first) the LOAD_PLAN percentages of the usual
    week, one spike week with its recovery dropping, and the current week on course. Only adds load."""
    from app.metrics import heart_load as hl

    def week_total(start: date) -> tuple[float, int]:
        got = hl.day_loads(conn, max(start, days[0]), min(start + timedelta(days=6), today))
        loads = [v["load"] for v in got.values() if v["load"] is not None]
        return sum(loads), len(loads)

    def bed_minute(d: date) -> int:
        nxt = nights.get(d + timedelta(days=1))
        return round((nxt["start"] - at(d, 0)).total_seconds() / 60) if nxt else 23 * 60 + 5

    def top_up(start: date, goal: float, last_day: date) -> None:
        total, _ = week_total(start)
        deficit = goal - total
        week_days = [start + timedelta(days=i) for i in range((last_day - start).days + 1) if start + timedelta(days=i) >= days[0]]
        if deficit <= 0 or not week_days:
            return
        chosen = [d for w in SESSION_WEEKDAYS for d in week_days if d.weekday() == w]
        chosen = chosen[: max(2, min(len(chosen), math.ceil(deficit / 140)))]
        for d in chosen:
            add_session(conn, d, deficit / len(chosen), bed_minute(d), rng)

    this_start = hl.week_start(today)
    finished = []
    s = hl.week_start(days[0])
    while s < this_start:
        finished.append(s)
        s += timedelta(days=7)
    history: list[tuple[float, int]] = []
    for i, start in enumerate(finished):
        newest_first = len(finished) - i  # 1 = the last finished week
        in_window = len([d for d in (start + timedelta(days=k) for k in range(7)) if d >= days[0]])
        if newest_first <= len(LOAD_PLAN) and (target := hl.weekly_target(history)) is not None:
            goal = LOAD_PLAN[newest_first - 1] / 100 * target
        elif in_window >= hl.MIN_DAYS_IN_WEEK:
            goal = LOAD_LEVEL * OLDER_JITTER[i % len(OLDER_JITTER)]
        else:
            history.append(week_total(start))
            continue
        top_up(start, goal, start + timedelta(days=6))
        history.append(week_total(start))
    # The current week, on course for the usual week: the days so far at about the usual pace.
    target = hl.weekly_target(history)
    elapsed = (today - this_start).days
    if target is not None and elapsed:
        top_up(this_start, target * elapsed / 7 * 0.95, today - timedelta(days=1))
    # The spike week (2 back): recovery falls over its last three days. HRV well under its usual
    # and resting heart rate a little over (one measure only, so no early-warning signal).
    if len(finished) >= 2 and len(LOAD_PLAN) >= 2:
        spike = finished[-2]
        for back in (2, 1, 0):
            d = spike + timedelta(days=6 - back)
            for metric, sign, sds in (("heart_rate_variability_ms", -1, 3.0), ("resting_heart_rate_bpm", 1, 1.0)):
                prior = [v for (v,) in conn.execute(
                    "SELECT value FROM vitals_daily WHERE metric = ? AND date < ? AND value IS NOT NULL ORDER BY date DESC LIMIT 28",
                    (metric, (d - timedelta(days=3)).isoformat()),
                )]
                if len(prior) < 7:
                    continue
                series = [math.log(v) for v in prior] if metric == "heart_rate_variability_ms" else prior
                mean = sum(series) / len(series)
                sd = max((sum((v - mean) ** 2 for v in series) / len(series)) ** 0.5, 0.08 if metric == "heart_rate_variability_ms" else 1.0)
                value = mean + sign * sds * sd
                conn.execute(
                    "UPDATE vitals_daily SET value = ? WHERE metric = ? AND date = ?",
                    (round(math.exp(value), 1) if metric == "heart_rate_variability_ms" else round(value), metric, d.isoformat()),
                )


def main(argv: list[str] | None = None) -> None:
    args = _parse_args(argv)
    out = args.out.expanduser().resolve()
    if out.name == "fitbit.db" or out.name.startswith("fitbit.db"):
        sys.exit(f"refusing to write {out}: that name is the real database")

    # Point the app at the demo file BEFORE importing it (config is read at import).
    os.environ["DATABASE_URL"] = f"sqlite:///{out}"
    os.environ["SYNC_ENABLED"] = "false"
    for suffix in ("", "-wal", "-shm", "-journal"):
        Path(f"{out}{suffix}").unlink(missing_ok=True)
    out.parent.mkdir(parents=True, exist_ok=True)

    from app.api.goals import GoalCreate, create_goal
    from app.coach_tools.journal import FACTOR_IDS, log_journal
    from app.config import database_path, settings
    from app.db.session import DB_PATH, get_connection, init_db
    from app.sync import store

    assert not settings.sync_enabled and DB_PATH == out == database_path(), "demo DB wiring is wrong"

    now = datetime.now(TZ)
    today = args.today or now.date()
    if args.now:
        h, m = args.now.split(":")
        now_local = at(today, int(h) * 60 + int(m))
    else:
        now_local = now if today == now.date() else at(today, 21 * 60)
    days = [today - timedelta(days=i) for i in range(args.days - 1, -1, -1)]

    rng = random.Random(SEED)
    missing_night = days[len(days) // 3 + 4]  # one night with no data (watch off)

    # Habits first: yesterday's evening choices shape the next night's vitals.
    workouts = plan_workouts(rng, days, today)
    habits: dict[date, dict] = {}
    for d in days:
        fri_sat = d.weekday() in (4, 5)
        habits[d] = {
            "caffeine": rng.random() < 0.72,
            "alcohol": rng.random() < (0.28 if fri_sat else 0.05),
            "late_meal": rng.random() < 0.16,
            "stress": rng.random() < 0.28,
            "gym": d in workouts and workouts[d]["type"] in ("STRENGTH_TRAINING", "RUNNING"),
        }

    nights = {d: make_night(rng, d) for d in days if d != missing_night}
    # Short awakenings and overnight HR use their own generator, so the rest of the seed is unchanged.
    rng_sleep = random.Random(SEED + 1)
    for d, n in nights.items():
        late = n["start"].hour < 12 or n["start"].hour * 60 + n["start"].minute >= 24 * 60 - 25  # past ~23:35 / after midnight
        extra = (4 if n["duration_h"] < 6.6 else 0) + (3 if late else 0) + (3 if habits.get(d - timedelta(days=1), {}).get("alcohol") else 0)
        add_short_awakenings(rng_sleep, n, extra)
        n["main_sleep"] = True

    # RN-08 (naps): afternoon naps, mostly after short nights, plus one yesterday (and one today
    # once it's over) so the Sleep page's nap view and Today's nap line show. Own generator, so
    # the rest of the seed is unchanged.
    rng_nap = random.Random(SEED + 2)
    naps: dict[date, dict] = {}
    for d, n in nights.items():
        if d >= today - timedelta(days=1):
            continue
        if n["duration_h"] < 6.8 and rng_nap.random() < 0.7 or rng_nap.random() < 0.06:
            naps[d] = make_nap(rng_nap, d, 13 * 60 + rng_nap.randint(20, 150), rng_nap.choice((22, 25, 31, 38, 46, 58)))
    if today - timedelta(days=1) in nights:
        naps[today - timedelta(days=1)] = make_nap(rng_nap, today - timedelta(days=1), 14 * 60 + 10, 22)
    today_nap = make_nap(rng_nap, today, 13 * 60 + 20, 31)
    if today in nights and now_local >= today_nap["end"]:
        naps[today] = today_nap

    init_db()

    with get_connection() as conn:
        # Sleep sessions
        store.upsert_sleep_sessions(conn, [{k: v for k, v in n.items() if k != "duration_h"} for n in nights.values()])
        store.upsert_sleep_sessions(conn, list(naps.values()))
        # Profile (D2): an adult birth date, plus the height/weight Fitbit would have synced.
        conn.executemany(
            "INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            [
                ("profile_birth_date", "1996-04-18"),
                ("profile_height", json.dumps({"value": 176.0, "date": (today - timedelta(days=200)).isoformat()})),
                ("profile_weight", json.dumps({"value": 72.4, "date": (today - timedelta(days=3)).isoformat()})),
            ],
        )

        # Overnight vitals, keyed by wake date
        rhr, hrv, spo2, resp, skin, skin_base = [], [], [], [], [], []
        baseline_t = 34.1
        night_base: dict[date, float] = {}
        for i, d in enumerate(days):
            if d not in nights:
                continue
            prev = habits.get(d - timedelta(days=1), {})
            drink = 1.0 if prev.get("alcohol") else 0.0
            late = 1.0 if prev.get("late_meal") else 0.0
            hard_day = 1.0 if (d - timedelta(days=1)) in workouts and workouts[d - timedelta(days=1)]["minutes"] > 40 else 0.0
            sleep_h = nights[d]["duration_h"]
            wave = 2.0 * math.sin(i / 9.0)
            r = 57.5 + wave * 0.9 + 2.2 * drink + 0.6 * late + 0.5 * hard_day + rng.gauss(0, 0.9) - 0.6 * (sleep_h - 7.2)
            h = 47 - wave * 1.6 - 5.5 * drink - 1.2 * late - 1.0 * hard_day + 2.0 * (sleep_h - 7.2) + rng.gauss(0, 3.2)
            # Shaped HRV history (days back from today) so every Vitals state shows up:
            # a good stretch (7-day line above the range), an illness-like dip (below),
            # and a choppy last week (less steady, still inside the range).
            back = (today - d).days
            if 44 <= back <= 52:
                h += 8.0
            elif 21 <= back <= 28:
                h -= 9.0
            elif back <= 6:
                h += (11.0 if back % 2 else -11.0) * (1.0 if back else 0.0)
            if d == today:  # a good night to end on, so the demo's recovery card isn't a downer
                r, h = r - 1.5, h + 4.0
            night_base[d] = r - 4.0  # calm sleeping baseline, a little under the resting rate
            rhr.append({"date": d, "bpm": round(r)})
            hrv.append({"date": d, "milliseconds": round(_clip(h, 28, 70), 1)})
            spo2.append({"date": d, "average_percentage": round(_clip(rng.gauss(96.6, 0.5), 94.5, 98.2), 1)})
            resp.append({"date": d, "breaths_per_minute": round(_clip(rng.gauss(14.6, 0.35) + 0.2 * drink, 13.2, 16.2), 1)})
            skin.append({"date": d, "nightly_celsius": round(baseline_t + rng.gauss(0, 0.2) + 0.15 * drink, 2), "baseline_celsius": round(baseline_t, 2)})
        store.upsert_daily_resting_heart_rate(conn, rhr)
        store.upsert_daily_heart_rate_variability(conn, hrv)
        # RH-05: 5-minute overnight readings during sleep stages, averaging the night's value,
        # higher in deep sleep, so the Sleep page's "Through the night" curve shows.
        # Own generator, so the rest of the seed is unchanged.
        rng_hrv = random.Random(SEED + 2)
        nightly = {r["date"]: r["milliseconds"] for r in hrv}
        lift = {"DEEP": 1.18, "REM": 0.92, "LIGHT": 0.98}
        samples = []
        for d, n in nights.items():
            if d not in nightly:
                continue
            for st in n["stages"]:
                if st["type"] not in lift:
                    continue
                t = st["start"] + timedelta(minutes=(5 - st["start"].minute % 5) % 5)
                while t < st["end"]:
                    v = nightly[d] * lift[st["type"]] * (1 + rng_hrv.gauss(0, 0.09))
                    samples.append({"timestamp": t.replace(second=0, microsecond=0), "milliseconds": round(_clip(v, 12, 120), 1)})
                    t += timedelta(minutes=5)
        store.upsert_hrv_samples(conn, samples)
        store.upsert_daily_oxygen_saturation(conn, spo2)
        store.upsert_daily_respiratory_rate(conn, resp)
        store.upsert_daily_sleep_temperature_derivations(conn, skin)
        store.upsert_daily_heart_rate_zones(
            conn,
            [
                {
                    "date": d,
                    "zones": [
                        {"zone": "LIGHT", "min_bpm": 94, "max_bpm": 112},
                        {"zone": "MODERATE", "min_bpm": 113, "max_bpm": 131},
                        {"zone": "VIGOROUS", "min_bpm": 132, "max_bpm": 156},
                        {"zone": "PEAK", "min_bpm": 157, "max_bpm": 190},
                    ],
                }
                for d in days
            ],
        )

        # Workouts
        store.upsert_workouts(
            conn,
            [
                {
                    "id": w["id"], "start": w["start"], "end": w["end"],
                    "exercise_type": w["type"], "display_name": w["name"],
                    "metrics_summary": {
                        "caloriesKcal": w["kcal"],
                        **({"distanceMillimeters": round(w["km"] * 1_000_000)} if w["km"] is not None else {}),
                        "averageHeartRateBeatsPerMinute": round(sum(w["bpm"]) / 2),
                    },
                }
                for w in workouts.values()
            ],
        )

        # Per-day activity
        for i, d in enumerate(days):
            wake = nights[d]["end"] if d in nights else at(d, 6 * 60 + 50)
            nxt = nights.get(d + timedelta(days=1))
            bed = nxt["start"] if nxt else at(d, 23 * 60 + 5)
            if d == today:
                target = 7400
                cutoff = now_local
            else:
                weekend = d.weekday() >= 5
                target = round(_clip(rng.gauss(9300 if weekend else 8600, 2600 if weekend else 1500), 3800, 15500))
                cutoff = None
            steps, hr = day_minutes(rng, d, target, wake, bed, workouts.get(d), cutoff)
            if not steps:
                continue
            hr = daytime_hr(random.Random(SEED + 3 + d.toordinal()), d, steps, workouts.get(d))
            store.upsert_steps(
                conn,
                [
                    {"start": m, "end": m + timedelta(minutes=1), "count": c, "source": "FITBIT"}
                    for m, c in sorted(steps.items())
                ],
            )
            store.upsert_heart_rate(
                conn,
                [{"timestamp": m, "bpm": b, "motion_context": None} for m, b in sorted(hr.items())]
                + (
                    [
                        {"timestamp": t, "bpm": b, "motion_context": None}
                        for t, b in sorted(night_hr(rng_sleep, nights[d], night_base[d]).items())
                    ]
                    if d in nights
                    else []
                ),
            )
            if d in naps:
                store.upsert_heart_rate(
                    conn,
                    [{"timestamp": t, "bpm": b, "motion_context": None} for t, b in sorted(nap_hr(rng_nap, naps[d], night_base.get(d, 58)).items())],
                )
            total = sum(steps.values())
            wo = workouts.get(d)
            walk_active = round(total / 190) + (wo["minutes"] if wo else 0) // 3
            cardio = round(wo["minutes"] * 0.55) if wo and wo["type"] in ("RUNNING", "BIKING") else (round(wo["minutes"] * 0.25) if wo else 0)
            peak = rng.randint(2, 9) if wo and wo["type"] == "RUNNING" else 0
            stamp = at(d, 12 * 60)
            store.upsert_distance(conn, [{"start": stamp, "end": stamp + timedelta(minutes=1), "millimeters": round(total * 0.74 * 1000)}])
            store.upsert_active_energy_burned(
                conn, [{"start": stamp, "end": stamp + timedelta(minutes=1), "kcal": round(total * 0.043 + (wo["kcal"] if wo else 0) * 0.85 + rng.uniform(-15, 15), 2)}]
            )
            store.upsert_total_calories(conn, [{"date": d, "kcal": round(2150 + total * 0.05 + (wo["kcal"] if wo else 0) * 0.8 + rng.uniform(-40, 40))}])
            azm = [{"start": stamp, "end": stamp + timedelta(minutes=1), "zone": "FAT_BURN", "minutes": max(3, walk_active)}]
            if cardio:
                azm.append({"start": stamp, "end": stamp + timedelta(minutes=1), "zone": "CARDIO", "minutes": cardio})
            if peak:
                azm.append({"start": stamp, "end": stamp + timedelta(minutes=1), "zone": "PEAK", "minutes": peak})
            store.upsert_active_zone_minutes(conn, azm)
            store.upsert_time_in_heart_rate_zone(
                conn,
                [
                    {"start": stamp, "end": stamp + timedelta(minutes=max(20, walk_active * 2)), "zone": "LIGHT"},
                    {"start": stamp, "end": stamp + timedelta(minutes=max(6, walk_active)), "zone": "MODERATE"},
                ],
            )
        # Heart load (own generator, so the rest of the seed is unchanged): weeks that show every status.
        heart_load_story(conn, days, today, nights, random.Random(SEED + 7))
        conn.commit()

    # Journal, through the same function the API and MCP use.
    pleasant = ["content", "calm", "grateful", "energized", "happy", "relaxed", "hopeful", "proud", "confident", "focused", "motivated", "peaceful"]
    unpleasant = ["anxious", "stressed", "tired", "irritable", "overwhelmed", "restless", "drained", "worried"]
    notes = [
        "", "", "", "", "Quiet day. Got through the to-do list.", "Long meeting block, but a good walk at lunch.",
        "Early night planned.", "Felt a bit flat this afternoon.", "Cooked at home, no screens after dinner.",
        "Busy, but in a good way.", "Slow start, better by evening.",
    ]
    hrv_by_date = {r["date"]: r["milliseconds"] for r in hrv}
    for d in days:
        if d != today and rng.random() < 0.13:
            continue  # a skipped day
        h = habits[d]
        sleep_h = nights[d]["duration_h"] if d in nights else 7.0
        score = 3.5 + 0.7 * (sleep_h - 7.2) + 0.03 * (hrv_by_date.get(d, 46) - 46) - 0.5 * h["stress"] - 0.4 * h["alcohol"] + rng.gauss(0, 0.65)
        rating = int(_clip(round(score), 1, 5))
        if d == today:
            rating = 4
        pool = pleasant if rating >= 4 else (unpleasant if rating <= 2 else pleasant[:5] + unpleasant[:3])
        tags = rng.sample(pool, rng.randint(1, 3))
        factors = rng.sample(list(FACTOR_IDS), rng.randint(1, 4))
        note = rng.choice(notes)
        if d == today:
            tags, factors, note = ["content", "grateful", "focused"], ["work", "fitness", "friends"], "Productive day, and the evening walk helped reset my head."
        log_journal(date=d, felt_rating=rating, note=note, mood_tags=tags, factors=factors, **h)

    # RG-11 / RG-19: steps every day AND 10,000 on 5 days a week, zone minutes as a weekly total
    # (150) and 20 on 5 days a week, a 7h sleep goal, a bedtime (23:00) and a wake time (07:00) on
    # 5 nights a week, and an every-day wake time (07:30, RD-03).
    create_goal(GoalCreate(metric="steps", target=STEPS_GOAL))
    create_goal(GoalCreate(metric="steps", target=10000, days_per_week=5))
    create_goal(GoalCreate(metric="active_zone_minutes", target=150))
    create_goal(GoalCreate(metric="active_zone_minutes", target=20, days_per_week=5))
    create_goal(GoalCreate(metric="sleep_minutes_per_night", target=7 * 60))  # shows in bed vs asleep and the levers line (RG-10)
    create_goal(GoalCreate(metric="bedtime", target=23 * 60, days_per_week=5))
    create_goal(GoalCreate(metric="wake_time", target=7 * 60, days_per_week=5))
    create_goal(GoalCreate(metric="wake_time", target=7 * 60 + 30))  # RD-03: every day
    with get_connection() as conn:  # RHR / HRV are results, not goals (RG-04)
        conn.execute("DELETE FROM goals WHERE metric IN ('resting_heart_rate_bpm', 'heart_rate_variability_ms')")
        conn.commit()

    # 0.12.2 REW-06: one 3-night drift (resting heart rate and skin temperature on their worse
    # side) about three weeks back, so the Vitals early-warning band shows. Today stays clear.
    # Each night is set 2.2 SD above the usual the signal itself uses for that night.
    with get_connection() as conn:
        for back in (22, 21, 20):
            d = today - timedelta(days=back)
            cutoff = (d - timedelta(days=13)).isoformat()
            for metric in ("resting_heart_rate_bpm", "skin_temp_nightly_celsius"):
                prior = [v for (v,) in conn.execute(
                    "SELECT value FROM vitals_daily WHERE metric = ? AND date < ? AND value IS NOT NULL ORDER BY date DESC LIMIT 28",
                    (metric, cutoff),
                )]
                if len(prior) < 7:
                    continue
                mean = sum(prior) / len(prior)
                sd = (sum((v - mean) ** 2 for v in prior) / len(prior)) ** 0.5
                conn.execute(
                    "UPDATE vitals_daily SET value = ? WHERE metric = ? AND date = ?",
                    (round(mean + 2.2 * sd, 2), metric, d.isoformat()),
                )
        conn.commit()

    # 0.12.2 RWR-08: two saved weekly reviews (the coach is off in the demo), the last two
    # Sunday runs, each covering the 7 days ending the Saturday before.
    from app.coach_tools.notes import save_weekly_review

    last_sunday = today - timedelta(days=(today.weekday() + 1) % 7)
    reviews = [
        (
            last_sunday - timedelta(days=8),
            "A busier week than the one before: more steps and zone minutes, but bedtimes slid later on the weekend "
            "and recovery dipped on Sunday.\n\n"
            "- Sleep: 7h 2m a night, down 11m; best Tue 7h 48m, worst Sat 6h 9m\n"
            "- Recovery: about 68, down from 71; lowest after Friday's late night\n"
            "- Resting HR and HRV: inside your usual range all week\n"
            "- Zone minutes: 162 of your 150 goal; steps 9,140 a day\n"
            "- Tries: earlier screens-off done 3 of 7 nights\n"
            "- Next week: aim for lights out by 23:15 on Friday and Saturday",
        ),
        (
            last_sunday - timedelta(days=1),
            "A steadier week: more sleep, earlier bedtimes and recovery back near your usual, with one short night "
            "mid-week.\n\n"
            "- Sleep: 7h 18m a night, up 16m; best Thu 8h 1m, worst Wed 6h 12m\n"
            "- Recovery: about 72, up from 68\n"
            "- Resting HR: 57 bpm, a touch under usual; HRV steady\n"
            "- Steps: 8,920 a day, the goal met 5 of 7 days\n"
            "- Journal: mood mostly pleasant; work and fitness logged most\n"
            "- Next week: keep the weekday bedtime, and take a lighter day after hard workouts",
        ),
    ]
    for end, text in reviews:
        save_weekly_review(text, end.isoformat())

    with get_connection() as conn:
        counts = {
            t: conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0]
            for t in ("daily_summary", "sleep_sessions", "steps_intervals", "heart_rate_minutes", "vitals_daily", "workouts", "journal", "goals")
        }
    print(f"demo database written to {out}")
    print(", ".join(f"{k}={v}" for k, v in counts.items()))


if __name__ == "__main__":
    main()
