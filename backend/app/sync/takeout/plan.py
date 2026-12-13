"""Turn the export into batches of API-shaped records, filtered so the database wins (D-T3).

Each type is a generator of `Batch`es. A batch knows how to write itself with the existing
`store.upsert_*` functions, after dropping everything the database already holds:
  * interval types and time-in-zone: only days with no daily value yet (a day's total is
    recomputed from all its minutes, so a day that has a total is left whole);
  * heart rate and overnight HRV: only minutes / readings not stored;
  * daily vitals and total calories: only dates with no value;
  * sleeps: not stored, and not overlapping a stored sleep; of overlapping versions only the
    newest `sleep_last_updated` survives (D-T5);
  * workouts: ids not stored.
Days before the minute-detail cutoff get daily totals only (D-T6), as in History fetch.
The same generators serve the preview (batches are not written) and the import.
"""

import sqlite3
from collections import defaultdict
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta

from app import retention
from app.health_api.client import LOCAL_TZ
from app.sync import store
from app.sync.takeout import mapping as m
from app.sync.takeout.reader import Export

MINUTE = timedelta(minutes=1)


class Stopped(Exception):
    """The user pressed Stop (raised between files and batches)."""


@dataclass
class TypeStats:
    key: str
    first: str | None = None  # first and last local date the export has for this type
    last: str | None = None
    new_days: int = 0  # days that are new (sleeps and workouts: the days they fall on)
    new_items: int = 0  # sleeps / workouts that are new

    def seen(self, day: str) -> None:
        if self.first is None or day < self.first:
            self.first = day
        if self.last is None or day > self.last:
            self.last = day


@dataclass
class Batch:
    key: str
    write: Callable[[sqlite3.Connection], None]


@dataclass
class Ctx:
    ex: Export
    conn: sqlite3.Connection
    stats: dict[str, TypeStats] = field(default_factory=dict)
    on_file: Callable[[str], None] = lambda key: None  # called after each file is read

    def stat(self, key: str) -> TypeStats:
        return self.stats.setdefault(key, TypeStats(key))

    def tick(self, key: str) -> None:
        self.on_file(key)  # may raise Stopped

    @property
    def cutoff(self) -> str | None:
        return retention.stored_cutoff(self.conn)


def count_files(ex: Export, keys=m.ORDER) -> int:
    n = 0
    for key in keys:
        if key == "sleep":
            n += len(ex.health_files("UserSleeps")) + len(ex.health_files("UserSleepStages"))
        elif key == "workouts":
            n += len(ex.health_files("UserExercises"))
        else:
            n += len(ex.files(m.TYPES[key].folder))
    return n


# -- helpers ----------------------------------------------------------------------------------


def _days_with_summary(conn, json_key: str, days) -> set[str]:
    days = list(days)
    if not days:
        return set()
    rows = conn.execute(
        "SELECT date FROM daily_summary WHERE date >= ? AND date <= ? AND json_extract(payload_json, ?) IS NOT NULL",
        (min(days), max(days), f"$.{json_key}"),
    ).fetchall()
    return {r[0] for r in rows}


def _flushable(pending: dict, last_file: bool) -> list[str]:
    """Days that are complete: all but the newest day of what has been read (a local day can
    continue in the next file), or everything after the last file."""
    if not pending:
        return []
    days = sorted(pending)
    return days if last_file else days[:-1]


# -- interval types: steps, distance, active energy, active zone minutes ----------------------


@dataclass(frozen=True)
class Interval:
    summary_key: str
    table: str
    store_fn: Callable
    column: str
    zero_ok: bool  # keep minutes with a zero value (the API's step minutes do)


INTERVALS = {
    "steps": Interval("steps", "steps_intervals", store.upsert_steps, "steps", True),
    "distance": Interval("distance_mm", "distance_intervals", store.upsert_distance, "distance", False),
    "active_energy": Interval("active_energy_kcal", "active_energy_intervals",
                              store.upsert_active_energy_burned, "Kilocalories", False),
    "azm": Interval("active_zone_minutes_by_zone", "azm_intervals", store.upsert_active_zone_minutes,
                    "total minutes", False),
}
_AZM_ZONES = {"FAT_BURN", "CARDIO", "PEAK"}


def _minute_start(ts: str) -> datetime:
    return m.to_local(ts).replace(second=0, microsecond=0)


def _interval_value(key: str, raw: str) -> float:
    v = float(raw)
    return round(v * 1000) if key == "distance" else v  # the export's distance is in metres


def _interval_record(key: str, start: datetime, extra: str, value: float) -> dict:
    if key == "steps":
        # 59 s, not a full minute: the record then never touches the next local day, so a
        # day that already has a total is never recomputed by an import.
        return {"start": start, "end": start + timedelta(seconds=59), "count": round(value), "source": "FITBIT"}
    end = start + MINUTE
    if key == "distance":
        return {"start": start, "end": end, "millimeters": int(value)}
    if key == "active_energy":
        return {"start": start, "end": end, "kcal": float(value)}
    return {"start": start, "end": end, "zone": extra, "minutes": int(value)}


def _read_intervals(ctx: Ctx, key: str) -> Iterator[dict[str, dict]]:
    """Yield `pending` ({local day: {(minute, extra): value}}) after each file, as complete days
    become flushable the caller pops them."""
    spec, kind = m.TYPES[key], INTERVALS[key]
    files = ctx.ex.files(spec.folder)
    pending: dict[str, dict] = {}
    for i, member in enumerate(files):
        for row in ctx.ex.rows(member, spec.columns):
            if not m.source_ok(spec, row["data source"]):
                continue
            raw = row[kind.column]
            if raw == "":
                continue
            extra = ""
            if key == "azm":
                extra = row["heart rate zone"].strip().upper()
                if extra not in _AZM_ZONES:
                    continue
            try:
                value = _interval_value(key, raw)
            except ValueError:
                continue
            if value <= 0 and not kind.zero_ok:
                continue
            start = _minute_start(row["timestamp"])
            day = start.date().isoformat()
            slot = pending.setdefault(day, {})
            slot[(start, extra)] = slot.get((start, extra), 0) + value
        ctx.tick(key)
        yield pending, i == len(files) - 1


def interval_batches(ctx: Ctx, key: str) -> Iterator[Batch]:
    kind, stat = INTERVALS[key], ctx.stat(key)
    for pending, last_file in _read_intervals(ctx, key):
        days = _flushable(pending, last_file)
        if not days:
            continue
        taken = {d: pending.pop(d) for d in days}
        for d in days:
            stat.seen(d)
        have = _days_with_summary(ctx.conn, kind.summary_key, days)
        cutoff = ctx.cutoff
        live = [d for d in days if d not in have and (not cutoff or d > cutoff)]
        old = [d for d in days if d not in have and cutoff and d < cutoff]
        stat.new_days += len(live) + len(old)
        if not (live or old):
            continue

        def records(selected, taken=taken):
            return [_interval_record(key, start, extra, v) for d in selected
                    for (start, extra), v in sorted(taken[d].items())]

        live_records, old_records = records(live), records(old)

        def write(conn, live_records=live_records, old_records=old_records, old=tuple(old)):
            if live_records:
                kind.store_fn(conn, live_records)
            if old_records:
                kind.store_fn(conn, old_records, respect_cutoff=False)
                retention.derive_and_drop_days(conn, [kind.table], sorted(old))

        yield Batch(key, write)


def watch_step_totals(ex: Export) -> dict[str, int]:
    """Daily step totals (local days, watch only) straight from the export: for the account check."""
    pending: dict[str, dict] = {}
    for pending, _ in _read_intervals(Ctx(ex, None), "steps"):  # type: ignore[arg-type]
        pass
    return {day: round(sum(slot.values())) for day, slot in pending.items()}


# -- total calories and time in heart-rate zones (daily sums of per-minute rows) ----------------


def _daily_sum_batches(ctx: Ctx, key: str, summary_key: str, value_of: Callable[[dict], tuple[str, float] | None],
                       build: Callable[[date, dict], list[dict]], store_fn: Callable) -> Iterator[Batch]:
    spec, stat = m.TYPES[key], ctx.stat(key)
    files = ctx.ex.files(spec.folder)
    pending: dict[str, dict[str, float]] = {}
    for i, member in enumerate(files):
        for row in ctx.ex.rows(member, spec.columns):
            if not m.source_ok(spec, row["data source"]):
                continue
            got = value_of(row)
            if got is None:
                continue
            bucket, value = got
            day = m.to_local(row["timestamp"]).date().isoformat()
            slot = pending.setdefault(day, {})
            slot[bucket] = slot.get(bucket, 0.0) + value
        ctx.tick(key)
        days = _flushable(pending, i == len(files) - 1)
        if not days:
            continue
        taken = {d: pending.pop(d) for d in days}
        for d in days:
            stat.seen(d)
        have = _days_with_summary(ctx.conn, summary_key, days)
        new = [d for d in days if d not in have]
        stat.new_days += len(new)
        if not new:
            continue
        recs = [r for d in new for r in build(date.fromisoformat(d), taken[d])]

        def write(conn, recs=recs):
            store_fn(conn, recs)

        yield Batch(key, write)


def calories_batches(ctx: Ctx) -> Iterator[Batch]:
    def value_of(row):
        raw, source = row["calories"], row["data source"]
        if raw == "" or source.startswith(m.PHONE):
            return None
        return ("app" if source == m.GHA else "other", float(raw))

    def build(day, buckets):
        kcal = buckets["app"] if "app" in buckets else buckets.get("other", 0.0)
        return [{"date": day, "kcal": round(kcal, 4)}]

    yield from _daily_sum_batches(ctx, "calories", "total_calories_kcal", value_of, build, store.upsert_total_calories)


def tihrz_batches(ctx: Ctx) -> Iterator[Batch]:
    def value_of(row):
        zone = row["heart rate zone type"].strip().upper()
        return (zone, 1.0) if zone else None  # one row = one minute in that zone

    def build(day, buckets):
        start = datetime.combine(day, time.min, tzinfo=LOCAL_TZ)
        return [{"start": start, "end": start + timedelta(minutes=minutes), "zone": zone}
                for zone, minutes in sorted(buckets.items())]

    yield from _daily_sum_batches(ctx, "tihrz", "time_in_heart_rate_zone_minutes", value_of, build,
                                  store.upsert_time_in_heart_rate_zone)


# -- heart rate (per-minute average) and overnight HRV ------------------------------------------


def heart_rate_batches(ctx: Ctx) -> Iterator[Batch]:
    spec, stat = m.TYPES["heart_rate"], ctx.stat("heart_rate")
    minute_cache: dict[str, str] = {}  # UTC "YYYY-MM-DDTHH:MM" -> local ISO minute
    for member in ctx.ex.files(spec.folder):
        readings = []
        for row in ctx.ex.rows(member, spec.columns):
            if not m.source_ok(spec, row["data source"]):
                continue
            raw, ts = row["beats per minute"], row["timestamp"]
            if raw == "":
                continue
            local_minute = minute_cache.get(ts[:16])
            if local_minute is None:
                local_minute = minute_cache[ts[:16]] = m.to_local(ts[:16] + ":00Z").isoformat()[:16]
            readings.append((f"{local_minute}:{ts[17:19]}", round(float(raw)), None))
        ctx.tick("heart_rate")
        if not readings:
            continue
        groups = store.aggregate_minutes(readings)
        for key in groups:
            stat.seen(key[:10])
        cutoff = ctx.cutoff
        if cutoff:
            groups = {k: v for k, v in groups.items() if k[:10] > cutoff}
        if groups:
            stored = {r[0] for r in ctx.conn.execute(
                "SELECT minute FROM heart_rate_minutes WHERE minute >= ? AND minute <= ?",
                (min(groups), max(groups)))}
            groups = {k: v for k, v in groups.items() if k not in stored}
        if not groups:
            continue
        stat.new_days += len({k[:10] for k in groups})
        stat.new_items += len(groups)

        def write(conn, groups=groups):
            store.write_minutes(conn, groups)

        yield Batch("heart_rate", write)
        if len(minute_cache) > 200_000:
            minute_cache.clear()


def hrv_batches(ctx: Ctx) -> Iterator[Batch]:
    spec, stat = m.TYPES["hrv"], ctx.stat("hrv")
    col = spec.columns[2]
    for member in ctx.ex.files(spec.folder):
        found: dict[str, tuple[datetime, float]] = {}
        for row in ctx.ex.rows(member, spec.columns):
            if not m.source_ok(spec, row["data source"]) or row[col] == "":
                continue
            local = m.to_local(row["timestamp"])
            found[local.isoformat()] = (local, float(row[col]))
        ctx.tick("hrv")
        for iso in found:
            stat.seen(iso[:10])
        if found:
            stored = {r[0] for r in ctx.conn.execute(
                "SELECT time FROM hrv_samples WHERE time >= ? AND time <= ?", (min(found), max(found)))}
            found = {k: v for k, v in found.items() if k not in stored}
        if not found:
            continue
        stat.new_days += len({k[:10] for k in found})
        stat.new_items += len(found)
        recs = [{"timestamp": t, "milliseconds": v} for t, v in found.values()]

        def write(conn, recs=recs):
            store.upsert_hrv_samples(conn, recs)

        yield Batch("hrv", write)


# -- daily vitals ---------------------------------------------------------------------------------

# key -> (column, metric whose presence means "already has a value", store function, record builder)
_VITALS = {
    "d_rhr": ("beats per minute", "resting_heart_rate_bpm", store.upsert_daily_resting_heart_rate,
              lambda d, r: {"date": d, "bpm": round(float(r["beats per minute"]))}),
    "d_hrv": ("average heart rate variability milliseconds", "heart_rate_variability_ms",
              store.upsert_daily_heart_rate_variability,
              lambda d, r: {"date": d, "milliseconds": float(r["average heart rate variability milliseconds"])}),
    "d_spo2": ("average percentage", "oxygen_saturation_avg_pct", store.upsert_daily_oxygen_saturation,
               lambda d, r: {"date": d, "average_percentage": float(r["average percentage"])}),
    "d_resp": ("breaths per minute", "respiratory_rate_breaths_per_min", store.upsert_daily_respiratory_rate,
               lambda d, r: {"date": d, "breaths_per_minute": float(r["breaths per minute"])}),
    "d_skin": ("nightly temperature celsius", "skin_temp_nightly_celsius",
               store.upsert_daily_sleep_temperature_derivations,
               lambda d, r: {"date": d, "nightly_celsius": float(r["nightly temperature celsius"]),
                             "baseline_celsius": float(r["baseline temperature celsius"])}),
}


def vitals_batches(ctx: Ctx, key: str) -> Iterator[Batch]:
    spec, stat = m.TYPES[key], ctx.stat(key)
    column, metric, store_fn, build = _VITALS[key]
    found: dict[str, dict] = {}
    for member in ctx.ex.files(spec.folder):
        for row in ctx.ex.rows(member, spec.columns):
            if not m.source_ok(spec, row["data source"]) or row[column] == "":
                continue
            try:
                found[m.utc_date(row["timestamp"]).isoformat()] = build(m.utc_date(row["timestamp"]), row)
            except ValueError:
                continue
        ctx.tick(key)
    for d in found:
        stat.seen(d)
    if found:
        stored = {r[0] for r in ctx.conn.execute(
            "SELECT date FROM vitals_daily WHERE metric = ? AND date >= ? AND date <= ?",
            (metric, min(found), max(found)))}
        found = {d: r for d, r in found.items() if d not in stored}
    if not found:
        return
    stat.new_days += len(found)
    recs = [found[d] for d in sorted(found)]

    def write(conn):
        store_fn(conn, recs)

    yield Batch(key, write)


# -- sleep -------------------------------------------------------------------------------------


def read_sleeps(ex: Export, tick: Callable[[], None] = lambda: None) -> list[dict]:
    """Every sleep row as {id, start, end, type, updated, summary}; stages are added later."""
    out = []
    for member in ex.health_files("UserSleeps"):
        tick()
        for row in ex.rows(member, m.SLEEPS_COLUMNS):
            try:
                start, end = m.to_local(row["sleep_start"]), m.to_local(row["sleep_end"])
            except ValueError:
                continue
            summary = {}
            for col, name in (("minutes_in_sleep_period", "minutesInSleepPeriod"), ("minutes_asleep", "minutesAsleep"),
                              ("minutes_awake", "minutesAwake"), ("minutes_to_fall_asleep", "minutesToFallAsleep"),
                              ("minutes_after_wake_up", "minutesAfterWakeup")):
                if row.get(col, "") != "":
                    summary[name] = str(int(float(row[col])))
            out.append({"id": row["sleep_id"], "start": start, "end": end, "type": row["sleep_type"] or None,
                        "updated": row["sleep_last_updated"], "summary": summary})
    return out


def newest_versions(sleeps: list[dict]) -> list[list[dict]]:
    """Group overlapping sleeps; each group is returned newest-first."""
    groups: list[list[dict]] = []
    reach = None
    for s in sorted(sleeps, key=lambda s: (s["start"], s["end"])):
        if groups and reach is not None and s["start"] < reach:
            groups[-1].append(s)
            reach = max(reach, s["end"])
        else:
            groups.append([s])
            reach = s["end"]
    for g in groups:
        g.sort(key=lambda s: (s["updated"], s["end"] - s["start"]), reverse=True)
    return groups


def _stored_sleeps(conn) -> list[tuple[str, datetime, datetime]]:
    return [(i, datetime.fromisoformat(a), datetime.fromisoformat(b))
            for i, a, b in conn.execute("SELECT id, start_time, end_time FROM sleep_sessions")]


def new_sleeps(ex: Export, conn, sleeps: list[dict] | None = None) -> list[dict]:
    """The sleeps to add: the newest version of each group the database has nothing of."""
    stored = _stored_sleeps(conn)
    ids = {i for i, _, _ in stored}
    out = []
    for group in newest_versions(sleeps if sleeps is not None else read_sleeps(ex)):
        if any(s["id"] in ids for s in group):
            continue
        if any(a < s["end"] and s["start"] < b for s in group for _, a, b in stored):
            continue
        out.append(group[0])
    return out


def sleep_batches(ctx: Ctx) -> Iterator[Batch]:
    stat = ctx.stat("sleep")
    sleeps = read_sleeps(ctx.ex, lambda: ctx.tick("sleep"))
    for s in sleeps:
        stat.seen(s["end"].date().isoformat())
    chosen = new_sleeps(ctx.ex, ctx.conn, sleeps)
    wanted = {s["id"] for s in chosen}
    stages: dict[str, list[dict]] = defaultdict(list)
    for member in ctx.ex.health_files("UserSleepStages"):
        ctx.tick("sleep")
        for row in ctx.ex.rows(member, m.STAGES_COLUMNS):
            if row["sleep_id"] in wanted:
                try:
                    stages[row["sleep_id"]].append({
                        "start": m.to_local(row["sleep_stage_start"]), "end": m.to_local(row["sleep_stage_end"]),
                        "type": row["sleep_stage_type"]})
                except ValueError:
                    continue
    if not chosen:
        return
    # The export has no main-sleep/nap flags; mark them by the app's own rule (the longest sleep
    # ending on a date is that night's main sleep, see metrics.sleep.main_sleep_by_night), with
    # sleeps already stored counted too, so an imported nap never becomes "last night".
    longest: dict = {}
    for _, a, b in _stored_sleeps(ctx.conn):
        longest[b.date()] = max(longest.get(b.date(), timedelta(0)), b - a)
    for s in chosen:
        longest[s["end"].date()] = max(longest.get(s["end"].date(), timedelta(0)), s["end"] - s["start"])
    recs = []
    for s in chosen:
        main = s["end"] - s["start"] >= longest[s["end"].date()]
        recs.append({"id": s["id"], "start": s["start"], "end": s["end"], "type": s["type"],
                     "stages": sorted(stages.get(s["id"], []), key=lambda x: x["start"]), "summary": s["summary"],
                     "main_sleep": main, "nap": not main})
    stat.new_items += len(recs)
    stat.new_days += len({r["end"].date() for r in recs})
    first = min(r["end"] for r in recs).date().isoformat()

    def write(conn):
        store.upsert_sleep_sessions(conn, recs)
        _score_nights(conn, first)

    yield Batch("sleep", write)


def _score_nights(conn, since_end: str) -> None:
    """Save each imported night's heart-rate figures now (as the sleep pages would on first view)."""
    from app.metrics import sleep_nightly

    sleep_nightly.ensure_sleep_nightly(conn, sleep_nightly.load_sessions(conn, since_end=since_end), commit=False)


# -- workouts ----------------------------------------------------------------------------------


def _first(row: dict, *cols: str) -> str | None:
    for c in cols:
        if row.get(c, "") != "":
            return row[c]
    return None


def exercise_type_of(name: str) -> str:
    low = name.strip().lower()
    return m.EXERCISE_TYPES.get(low) or "_".join(low.upper().split()) or "WORKOUT"


def read_exercises(ex: Export, tick: Callable[[], None] = lambda: None) -> list[dict]:
    best: dict[str, dict] = {}
    for member in ex.health_files("UserExercises"):
        tick()
        for row in ex.rows(member, m.EXERCISE_COLUMNS):
            if row["deletion_reason"] not in ("", "UNSPECIFIED"):
                continue
            try:
                start, end = m.to_local(row["exercise_start"]), m.to_local(row["exercise_end"])
            except ValueError:
                continue
            name = row["activity_name"] or _first(row, "autodetected_activity_name") or "Workout"
            summary: dict = {}
            kcal = _first(row, "summary_calories_kcal", "tracker_total_calories", "manually_logged_total_calories")
            dist = _first(row, "summary_distance_mm", "tracker_total_distance_mm", "manually_logged_total_distance_mm")
            steps = _first(row, "summary_steps", "tracker_total_steps", "manually_logged_total_steps")
            hr = _first(row, "summary_avg_heart_rate", "tracker_avg_heart_rate")
            try:
                if kcal is not None:
                    summary["caloriesKcal"] = float(kcal)
                if dist is not None:
                    summary["distanceMillimeters"] = float(dist)
                if steps is not None:
                    summary["steps"] = str(int(float(steps)))
                if hr is not None:
                    summary["averageHeartRateBeatsPerMinute"] = float(hr)
            except ValueError:
                summary = {}
            rec = {"id": row["exercise_id"], "start": start, "end": end, "exercise_type": exercise_type_of(name),
                   "display_name": name, "metrics_summary": summary, "updated": row["exercise_last_updated"]}
            old = best.get(rec["id"])
            if old is None or rec["updated"] >= old["updated"]:
                best[rec["id"]] = rec
    return list(best.values())


def workout_batches(ctx: Ctx) -> Iterator[Batch]:
    stat = ctx.stat("workouts")
    rows = read_exercises(ctx.ex, lambda: ctx.tick("workouts"))
    for r in rows:
        stat.seen(r["start"].date().isoformat())
    # Skip stored IDs, and anything overlapping a stored workout: on the real export (2026-12-13)
    # every manual log the database lacked overlapped a stored workout the API returns under
    # another ID, so importing it would double the session.
    stored = [(i, datetime.fromisoformat(a), datetime.fromisoformat(b))
              for i, a, b in ctx.conn.execute("SELECT id, start_time, end_time FROM workouts")]
    ids = {i for i, _, _ in stored}
    new = [{k: v for k, v in r.items() if k != "updated"} for r in rows
           if r["id"] not in ids and not any(a < r["end"] and r["start"] < b for _, a, b in stored)]
    if not new:
        return
    stat.new_items += len(new)
    stat.new_days += len({r["start"].date() for r in new})

    def write(conn):
        store.upsert_workouts(conn, new)

    yield Batch("workouts", write)


# -- all types ---------------------------------------------------------------------------------


def iter_batches(ctx: Ctx, keys=m.ORDER) -> Iterator[Batch]:
    for key in keys:
        if key in INTERVALS:
            yield from interval_batches(ctx, key)
        elif key == "calories":
            yield from calories_batches(ctx)
        elif key == "tihrz":
            yield from tihrz_batches(ctx)
        elif key == "heart_rate":
            yield from heart_rate_batches(ctx)
        elif key == "hrv":
            yield from hrv_batches(ctx)
        elif key in _VITALS:
            yield from vitals_batches(ctx, key)
        elif key == "sleep":
            yield from sleep_batches(ctx)
        elif key == "workouts":
            yield from workout_batches(ctx)
