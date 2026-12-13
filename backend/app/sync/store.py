"""Idempotent upserts from normalized Health API records into SQLite.

Every write here is keyed on a natural identifier (timestamp, session id,
date+metric) per FR-007, and happens in the same transaction as the
`sync_state` cursor update (see worker.py) so a crash mid-sync can't leave
the cursor ahead of data that was never committed.
"""

import json
import sqlite3
from collections import defaultdict
from datetime import date, datetime, timedelta

from app import retention
from app.metrics import sedentary


def _date_key(dt: datetime) -> str:
    return dt.date().isoformat()


# -- Heart rate, one row per local minute (R8-04) -----------------------------------
#
# `heart_rate_minutes.minute` is the first 16 characters of the local ISO timestamp
# ("2026-12-08T10:15"): readings are stored in `settings.timezone` with their offset, so
# the key is the wall-clock minute, exactly what the old `substr(timestamp, 1, 16)` readers
# used. (A DST fall-back hour would put two real minutes under one key; this account's
# timezone has no DST.)
#
# Row layout: (minute, min_bpm, avg_bpm, max_bpm, samples, sum_bpm, first_s, last_s,
# motion_context). `sum_bpm` keeps the average exact when a minute is completed by a later
# fetch; `first_s`/`last_s` are the seconds (within the minute) of the first and last reading
# seen, which tell a re-delivery of the same readings from a genuine continuation.

MinuteRow = tuple[str, int, float, int, int, int, float, float, str | None]


def _second_of(ts: str) -> float:
    """Seconds within the minute of an ISO timestamp ("...T10:15:30.25+07:00" -> 30.25)."""
    sec = float(ts[17:19]) if len(ts) >= 19 else 0.0
    if len(ts) > 19 and ts[19] == ".":
        i = 20
        while i < len(ts) and ts[i].isdigit():
            i += 1
        sec += float("0." + ts[20:i]) if i > 20 else 0.0
    return sec


def aggregate_minutes(readings) -> dict[str, MinuteRow]:
    """Group `(iso_timestamp, bpm, motion_context)` readings into per-minute rows."""
    acc: dict[str, list] = {}
    for ts, bpm, motion in readings:
        key = ts[:16]
        sec = _second_of(ts)
        a = acc.get(key)
        if a is None:
            acc[key] = [bpm, bpm, bpm, 1, sec, sec, {motion: 1} if motion else {}]
            continue
        if bpm < a[0]:
            a[0] = bpm
        if bpm > a[1]:
            a[1] = bpm
        a[2] += bpm
        a[3] += 1
        if sec < a[4]:
            a[4] = sec
        if sec > a[5]:
            a[5] = sec
        if motion:
            a[6][motion] = a[6].get(motion, 0) + 1
    return {
        key: (
            key, a[0], a[2] / a[3], a[1], a[3], a[2], a[4], a[5],
            max(a[6], key=a[6].get) if a[6] else None,
        )
        for key, a in acc.items()
    }


SUMMARY_LAST_S = 60.0


def is_summary_row(row: MinuteRow) -> bool:
    """True for a row built from a per-minute rollUp summary rather than raw readings."""
    return row[7] >= SUMMARY_LAST_S


def merge_minute(existing: MinuteRow | None, new: MinuteRow) -> MinuteRow:
    """Combine a stored minute with a freshly aggregated one.

    Syncs re-fetch overlapping windows, so the new readings may be the stored ones again:
    - strictly after / before everything stored: a continuation (a minute split across two
      fetches or chunks) -> add them (sum, count, min, max stay exact);
    - covering the stored span: the same readings re-delivered (maybe revised) -> replace;
    - inside the stored span: a shorter re-delivery -> keep what is stored;
    - anything else (partial overlap, which whole-minute windows avoid): keep the side
      with more readings.
    """
    if existing is None:
        return new
    # Per-minute summaries (from a rollUp fetch, R8.2-03) are marked last_s == 60, which a
    # raw row never has. A raw row always wins over a summary of the same minute; a summary
    # never replaces raw readings; summary vs summary: the newer one.
    if is_summary_row(new):
        return existing if not is_summary_row(existing) else new
    if is_summary_row(existing):
        return new
    e_first, e_last, n_first, n_last = existing[6], existing[7], new[6], new[7]
    if n_first > e_last or n_last < e_first:
        samples, total = existing[4] + new[4], existing[5] + new[5]
        motion = existing[8] if existing[4] >= new[4] else new[8]
        return (
            new[0], min(existing[1], new[1]), total / samples, max(existing[3], new[3]),
            samples, total, min(e_first, n_first), max(e_last, n_last), motion or existing[8] or new[8],
        )
    if n_first <= e_first and n_last >= e_last:
        return new
    if n_first >= e_first and n_last <= e_last:
        return existing
    return new if new[4] >= existing[4] else existing


def write_minutes(conn: sqlite3.Connection, groups: dict[str, MinuteRow]) -> None:
    """Merge aggregated minutes into `heart_rate_minutes` (one executemany)."""
    if not groups:
        return
    lo, hi = min(groups), max(groups)
    existing = {
        row[0]: row
        for row in conn.execute(
            "SELECT minute, min_bpm, avg_bpm, max_bpm, samples, sum_bpm, first_s, last_s, motion_context"
            " FROM heart_rate_minutes WHERE minute >= ? AND minute <= ?",
            (lo, hi),
        )
    }
    rows = [merge_minute(existing.get(key), row) for key, row in groups.items()]
    conn.executemany(
        """
        INSERT INTO heart_rate_minutes
            (minute, min_bpm, avg_bpm, max_bpm, samples, sum_bpm, first_s, last_s, motion_context)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(minute) DO UPDATE SET
            min_bpm = excluded.min_bpm, avg_bpm = excluded.avg_bpm, max_bpm = excluded.max_bpm,
            samples = excluded.samples, sum_bpm = excluded.sum_bpm, first_s = excluded.first_s,
            last_s = excluded.last_s, motion_context = excluded.motion_context
        """,
        rows,
    )


def upsert_hrv_samples(conn: sqlite3.Connection, records: list[dict]) -> int:
    """RH-05: overnight 5-minute HRV readings ({timestamp, milliseconds}). Idempotent by time."""
    rows = [(r["timestamp"].isoformat(), float(r["milliseconds"])) for r in records
            if r.get("milliseconds") is not None]
    conn.executemany(
        "INSERT INTO hrv_samples (time, rmssd_ms) VALUES (?, ?)"
        " ON CONFLICT(time) DO UPDATE SET rmssd_ms = excluded.rmssd_ms",
        rows,
    )
    return len(rows)


def upsert_heart_rate(conn: sqlite3.Connection, records: list[dict]) -> int:
    """Store readings as per-minute aggregates; returns the number of readings."""
    cutoff = retention.stored_cutoff(conn)
    groups = aggregate_minutes(
        (r["timestamp"].isoformat(), r["bpm"], r["motion_context"])
        for r in records
        if not cutoff or r["timestamp"].isoformat()[:10] > cutoff
    )
    write_minutes(conn, groups)
    return len(records)


def upsert_heart_rate_summaries(conn: sqlite3.Connection, records: list[dict]) -> int:
    """Store per-minute rollUp buckets ({start, min, avg, max, samples|None}) as summary rows.

    `first_s`=0, `last_s`=60 mark a summary (see merge_minute); `samples` is the API's count
    when it gives one, else 1; `sum_bpm` = round(avg * samples)."""
    cutoff = retention.stored_cutoff(conn)
    groups: dict[str, MinuteRow] = {}
    for r in records:
        key = r["start"].isoformat()[:16]
        if cutoff and key[:10] <= cutoff:
            continue
        samples = int(r.get("samples") or 1)
        groups[key] = (key, int(r["min"]), float(r["avg"]), int(r["max"]), samples,
                       round(float(r["avg"]) * samples), 0.0, SUMMARY_LAST_S, None)
    write_minutes(conn, groups)
    return len(records)


def upsert_sleep_sessions(conn: sqlite3.Connection, records: list[dict]) -> int:
    rows = []
    for r in records:
        payload = {
            "type": r["type"],
            "stages": [
                {"start": s["start"].isoformat(), "end": s["end"].isoformat(), "type": s["type"]}
                for s in r["stages"]
            ],
            "summary": r["summary"],
        }
        # R11-01: kept only when the record carries them, so a night stored before 0.11 (no key)
        # can be told apart from a night that really had no short awakenings (empty list).
        for key in ("short_awakenings", "out_of_bed"):
            if key in r:
                payload[key] = [
                    {"start": x["start"].isoformat(), "end": x["end"].isoformat()} for x in r[key] or []
                ]
        for key in ("main_sleep", "nap"):
            if r.get(key) is not None:
                payload[key] = bool(r[key])
        rows.append((r["id"], r["start"].isoformat(), r["end"].isoformat(), json.dumps(payload)))
    conn.executemany(
        """
        INSERT INTO sleep_sessions (id, start_time, end_time, payload_json)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
            start_time = excluded.start_time,
            end_time = excluded.end_time,
            payload_json = excluded.payload_json
        """,
        rows,
    )
    return len(records)


def upsert_workouts(conn: sqlite3.Connection, records: list[dict]) -> int:
    rows = []
    for r in records:
        payload = {
            "exercise_type": r["exercise_type"],
            "display_name": r["display_name"],
            "metrics_summary": r["metrics_summary"],
        }
        rows.append((r["id"], r["start"].isoformat(), r["end"].isoformat(), json.dumps(payload)))
    conn.executemany(
        """
        INSERT INTO workouts (id, start_time, end_time, payload_json)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
            start_time = excluded.start_time,
            end_time = excluded.end_time,
            payload_json = excluded.payload_json
        """,
        rows,
    )
    return len(records)


def _upsert_vitals_many(conn: sqlite3.Connection, rows: list[tuple[str, str, float]]) -> None:
    """Batch upsert of (date, metric, value) rows into vitals_daily."""
    conn.executemany(
        """
        INSERT INTO vitals_daily (date, metric, value)
        VALUES (?, ?, ?)
        ON CONFLICT(date, metric) DO UPDATE SET value = excluded.value
        """,
        rows,
    )


def _upsert_vitals(conn: sqlite3.Connection, date_str: str, metric: str, value: float) -> None:
    _upsert_vitals_many(conn, [(date_str, metric, value)])


def upsert_daily_resting_heart_rate(conn: sqlite3.Connection, records: list[dict]) -> int:
    _upsert_vitals_many(
        conn, [(r["date"].isoformat(), "resting_heart_rate_bpm", r["bpm"]) for r in records]
    )
    return len(records)


def upsert_daily_heart_rate_variability(conn: sqlite3.Connection, records: list[dict]) -> int:
    _upsert_vitals_many(
        conn, [(r["date"].isoformat(), "heart_rate_variability_ms", r["milliseconds"]) for r in records]
    )
    return len(records)


def upsert_daily_heart_rate_zones(conn: sqlite3.Connection, records: list[dict]) -> int:
    rows: list[tuple[str, str, float]] = []
    count = 0
    for r in records:
        date_str = r["date"].isoformat()
        for zone in r["zones"]:
            prefix = f"heart_rate_zone_{zone['zone'].lower()}"
            rows.append((date_str, f"{prefix}_min_bpm", zone["min_bpm"]))
            rows.append((date_str, f"{prefix}_max_bpm", zone["max_bpm"]))
            count += 1
    _upsert_vitals_many(conn, rows)
    return count


def upsert_daily_oxygen_saturation(conn: sqlite3.Connection, records: list[dict]) -> int:
    _upsert_vitals_many(
        conn,
        [(r["date"].isoformat(), "oxygen_saturation_avg_pct", r["average_percentage"]) for r in records],
    )
    return len(records)


def upsert_daily_respiratory_rate(conn: sqlite3.Connection, records: list[dict]) -> int:
    _upsert_vitals_many(
        conn,
        [(r["date"].isoformat(), "respiratory_rate_breaths_per_min", r["breaths_per_minute"]) for r in records],
    )
    return len(records)


def upsert_daily_sleep_temperature_derivations(conn: sqlite3.Connection, records: list[dict]) -> int:
    rows: list[tuple[str, str, float]] = []
    for r in records:
        date_str = r["date"].isoformat()
        rows.append((date_str, "skin_temp_nightly_celsius", r["nightly_celsius"]))
        rows.append((date_str, "skin_temp_baseline_celsius", r["baseline_celsius"]))
    _upsert_vitals_many(conn, rows)
    return len(records)


def _daily_summary_patch(conn: sqlite3.Connection, patches: dict[str, dict]) -> None:
    """Merge `patches` (date-string -> {key: value}) into daily_summary.payload_json.

    Contract: each patched key is OVERWRITTEN with the value given, so a patch
    must already be the day's complete value. A fetch window does not cover whole
    days (sync starts at `cursor - overlap`, a timestamp, and runs in chunks whose
    edges are not local midnights), so callers must never patch a total summed
    from just the fetched records. Interval-backed metrics (steps, active zone
    minutes, distance, active energy) store the raw records first and patch the
    total recomputed from ALL of that date's stored intervals. Metrics whose API
    record is already a complete per-day value (daily vitals, total calories)
    patch it directly. Either way re-running a window yields the same payload
    (FR-007).
    """
    for date_str, updates in patches.items():
        row = conn.execute(
            "SELECT payload_json FROM daily_summary WHERE date = ?", (date_str,)
        ).fetchone()
        payload = json.loads(row[0]) if row else {}
        payload.update(updates)
        conn.execute(
            """
            INSERT INTO daily_summary (date, payload_json) VALUES (?, ?)
            ON CONFLICT(date) DO UPDATE SET payload_json = excluded.payload_json
            """,
            (date_str, json.dumps(payload)),
        )


# Sources that are the wrist device itself; preferred over phones per minute.
WEARABLE_SOURCES = frozenset({"FITBIT"})


def daily_steps_from_intervals(conn: sqlite3.Connection, dates: set[str]) -> dict[str, int]:
    """Each date's step total from `steps_intervals`, counting every local
    minute once across sources.

    The Health API's `steps` stream mixes the Fitbit's 1-minute buckets with
    overlapping phone intervals (HEALTH_KIT / HEALTH_CONNECT), so summing raw
    records double counts any minute both saw. Rule: spread each interval over
    the local minutes it covers (`sedentary.steps_by_minute`); for a minute the
    wearable has a record for (it reports 0-step minutes while worn) use the
    wearable's count, otherwise the phones' (max across phones). Taking the
    max of watch vs phone instead over-counts, because a phone interval smeared
    evenly across minutes beats the watch's real per-minute counts in the
    minutes either side of a burst.
    """
    if not dates:
        return {}
    lo = (date.fromisoformat(min(dates)) - timedelta(days=1)).isoformat()
    hi = (date.fromisoformat(max(dates)) + timedelta(days=2)).isoformat()
    intervals = [
        (datetime.fromisoformat(s), datetime.fromisoformat(e), src, n)
        for s, e, src, n in conn.execute(
            "SELECT start_time, end_time, source, count FROM steps_intervals"
            " WHERE start_time >= ? AND start_time < ?",
            (lo, hi),
        )
    ]
    wearable = sedentary.steps_by_minute(i for i in intervals if i[2] in WEARABLE_SOURCES)
    per_minute = {
        k: v
        for k, v in sedentary.steps_by_minute(i for i in intervals if i[2] not in WEARABLE_SOURCES).items()
        if k not in wearable
    }
    per_minute.update(wearable)
    totals: dict[str, float] = defaultdict(float)
    for key, value in per_minute.items():
        if key[:10] in dates:
            totals[key[:10]] += value
    return {d: round(totals.get(d, 0.0)) for d in dates}


def recompute_daily_steps(
    conn: sqlite3.Connection, dates: set[str] | None = None, check_cutoff: bool = True
) -> dict[str, int]:
    """Rewrite `daily_summary.steps` from `steps_intervals` for `dates` (default:
    every date the table covers). Idempotent; used after each steps sync and
    once to correct days stored before the per-minute rule."""
    if dates is None:
        dates = {
            row[0][:10]
            for row in conn.execute("SELECT DISTINCT substr(start_time, 1, 10) FROM steps_intervals")
        }
    if check_cutoff:  # R8-07: never rewrite a day whose minutes were removed
        dates = retention.keep_dates(conn, dates)
    totals = daily_steps_from_intervals(conn, dates)
    _daily_summary_patch(conn, {d: {"steps": total} for d, total in totals.items()})
    return totals


def _live(conn: sqlite3.Connection, records: list[dict], respect_cutoff: bool = True) -> list[dict]:
    """Drop interval records for days whose minute-level rows were removed (R8-07)."""
    if not respect_cutoff:
        return records
    cutoff = retention.stored_cutoff(conn)
    return [r for r in records if _date_key(r["start"]) > cutoff] if cutoff else records


def upsert_steps(conn: sqlite3.Connection, records: list[dict], respect_cutoff: bool = True) -> int:
    records = _live(conn, records, respect_cutoff)
    touched: set[str] = set()
    for r in records:
        touched.add(_date_key(r["start"]))
        touched.add(_date_key(r["end"]))
    conn.executemany(
        """
        INSERT INTO steps_intervals (start_time, end_time, source, count)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(start_time, source) DO UPDATE SET
            end_time = excluded.end_time, count = excluded.count
        """,
        [
            (r["start"].isoformat(), r["end"].isoformat(), r.get("source", "UNKNOWN"), r["count"])
            for r in records
        ],
    )
    recompute_daily_steps(conn, touched, check_cutoff=False)  # records were filtered by _live
    return len(records)


def _day_bounds(date_str: str) -> tuple[str, str]:
    """ISO-string bounds [start, end) of a local date, for comparing against
    `start_time` columns (stored as local-offset ISO strings)."""
    return date_str, (date.fromisoformat(date_str) + timedelta(days=1)).isoformat()


def recompute_daily_distance(conn: sqlite3.Connection, dates: set[str], check_cutoff: bool = True) -> None:
    patches = {}
    if check_cutoff:  # R8-07
        dates = retention.keep_dates(conn, dates)
    for d in dates:
        lo, hi = _day_bounds(d)
        total = conn.execute(
            "SELECT COALESCE(SUM(millimeters), 0) FROM distance_intervals WHERE start_time >= ? AND start_time < ?",
            (lo, hi),
        ).fetchone()[0]
        patches[d] = {"distance_mm": int(total)}
    _daily_summary_patch(conn, patches)


def recompute_daily_active_energy(conn: sqlite3.Connection, dates: set[str], check_cutoff: bool = True) -> None:
    patches = {}
    if check_cutoff:  # R8-07
        dates = retention.keep_dates(conn, dates)
    for d in dates:
        lo, hi = _day_bounds(d)
        total = conn.execute(
            "SELECT COALESCE(SUM(kcal), 0) FROM active_energy_intervals WHERE start_time >= ? AND start_time < ?",
            (lo, hi),
        ).fetchone()[0]
        patches[d] = {"active_energy_kcal": round(total, 2)}
    _daily_summary_patch(conn, patches)


def recompute_daily_azm(conn: sqlite3.Connection, dates: set[str], check_cutoff: bool = True) -> None:
    patches = {}
    if check_cutoff:  # R8-07
        dates = retention.keep_dates(conn, dates)
    for d in dates:
        lo, hi = _day_bounds(d)
        rows = conn.execute(
            "SELECT zone, SUM(minutes) FROM azm_intervals WHERE start_time >= ? AND start_time < ? GROUP BY zone",
            (lo, hi),
        ).fetchall()
        patches[d] = {"active_zone_minutes_by_zone": {zone: int(m) for zone, m in rows}}
    _daily_summary_patch(conn, patches)


def upsert_distance(conn: sqlite3.Connection, records: list[dict], respect_cutoff: bool = True) -> int:
    records = _live(conn, records, respect_cutoff)
    touched = {_date_key(r["start"]) for r in records}
    conn.executemany(
        """
        INSERT INTO distance_intervals (start_time, end_time, millimeters)
        VALUES (?, ?, ?)
        ON CONFLICT(start_time) DO UPDATE SET
            end_time = excluded.end_time, millimeters = excluded.millimeters
        """,
        [(r["start"].isoformat(), r["end"].isoformat(), r["millimeters"]) for r in records],
    )
    recompute_daily_distance(conn, touched, check_cutoff=False)  # records were filtered by _live
    return len(records)


def upsert_active_energy_burned(conn: sqlite3.Connection, records: list[dict], respect_cutoff: bool = True) -> int:
    records = _live(conn, records, respect_cutoff)
    touched = {_date_key(r["start"]) for r in records}
    conn.executemany(
        """
        INSERT INTO active_energy_intervals (start_time, end_time, kcal)
        VALUES (?, ?, ?)
        ON CONFLICT(start_time) DO UPDATE SET
            end_time = excluded.end_time, kcal = excluded.kcal
        """,
        [(r["start"].isoformat(), r["end"].isoformat(), r["kcal"]) for r in records],
    )
    recompute_daily_active_energy(conn, touched, check_cutoff=False)  # records were filtered by _live
    return len(records)


def upsert_total_calories(conn: sqlite3.Connection, records: list[dict]) -> int:
    patches = {r["date"].isoformat(): {"total_calories_kcal": r["kcal"]} for r in records}
    _daily_summary_patch(conn, patches)
    return len(records)


def upsert_active_zone_minutes(conn: sqlite3.Connection, records: list[dict], respect_cutoff: bool = True) -> int:
    records = _live(conn, records, respect_cutoff)
    touched = {_date_key(r["start"]) for r in records}
    conn.executemany(
        """
        INSERT INTO azm_intervals (start_time, end_time, zone, minutes)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(start_time, zone) DO UPDATE SET
            end_time = excluded.end_time, minutes = excluded.minutes
        """,
        [(r["start"].isoformat(), r["end"].isoformat(), r["zone"], r["minutes"]) for r in records],
    )
    recompute_daily_azm(conn, touched, check_cutoff=False)  # records were filtered by _live
    return len(records)


def upsert_time_in_heart_rate_zone(conn: sqlite3.Connection, records: list[dict]) -> int:
    totals: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    for r in records:
        minutes = (r["end"] - r["start"]).total_seconds() / 60
        totals[_date_key(r["start"])][r["zone"]] += minutes
    patches = {
        d: {"time_in_heart_rate_zone_minutes": {z: round(m, 2) for z, m in zones.items()}}
        for d, zones in totals.items()
    }
    _daily_summary_patch(conn, patches)
    return len(records)


def upsert_afib_notifications(conn: sqlite3.Connection, records: list[dict]) -> int:
    if not records:
        return 0
    today = date.today().isoformat()
    row = conn.execute("SELECT payload_json FROM daily_summary WHERE date = ?", (today,)).fetchone()
    payload = json.loads(row[0]) if row else {}
    existing = payload.get("afib_notifications", [])
    serialized = {json.dumps(r, default=str, sort_keys=True) for r in existing}
    for r in records:
        key = json.dumps(r, default=str, sort_keys=True)
        if key not in serialized:
            existing.append(json.loads(json.dumps(r, default=str)))
            serialized.add(key)
    payload["afib_notifications"] = existing
    conn.execute(
        """
        INSERT INTO daily_summary (date, payload_json) VALUES (?, ?)
        ON CONFLICT(date) DO UPDATE SET payload_json = excluded.payload_json
        """,
        (today, json.dumps(payload)),
    )
    return len(records)
