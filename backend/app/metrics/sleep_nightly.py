"""DB side of the sleep breakdown and score (R11-03, R11-06): the saved per-night
heart-rate figures (`sleep_nightly`) and the per-night `quality` object.

`ensure_sleep_nightly` is called by /api/sleep, /api/summary, the coach reads and
`retention.derive()` (before minute rows are freed), so sleeping HR and sound sleep outlive
the minute detail they came from.
"""

import json
import sqlite3
from datetime import date, datetime, timedelta

from app.metrics import sleep_quality as sq
from app.metrics.config import load_config

_HR_COLUMNS = ("sleep_hr", "low5_bpm", "low5_time", "sound_minutes", "time_to_sound_minutes")
# Nights of history a score can look back over (usual window 60) plus slack for missing nights.
_HISTORY_DAYS = 90


def _as_session(row) -> dict:
    sid, start, end, payload_json = row
    return {"id": sid, "start_time": start, "end_time": end, "payload": json.loads(payload_json)}


def main_sessions(sessions: list[dict]) -> list[dict]:
    """The longest session of each wake date (the main sleep, FR-015), oldest first."""
    best: dict[str, dict] = {}
    for s in sessions:
        key = s["end_time"][:10]
        dur = (datetime.fromisoformat(s["end_time"]) - datetime.fromisoformat(s["start_time"])).total_seconds()
        if key not in best or dur > best[key][0]:
            best[key] = (dur, s)
    return [best[k][1] for k in sorted(best)]


def ensure_sleep_nightly(conn: sqlite3.Connection, sessions: list[dict], *, commit: bool = True) -> int:
    """Fill the missing `sleep_nightly` rows (or those whose session id changed) of the main
    nights among `sessions` ({id, start_time, end_time, payload}) from `heart_rate_minutes`.
    A night with no heart-rate minutes left gets no row. Commits unless `commit=False`;
    returns rows written."""
    nights = [s for s in main_sessions(sessions) if (s["payload"].get("type") in (None, "STAGES")) and s["payload"].get("stages")]
    if not nights:
        return 0
    have = dict(conn.execute("SELECT night_date, session_id FROM sleep_nightly").fetchall())
    cfg = load_config()["sleep_score"]
    stamp = datetime.now().astimezone().isoformat()
    written = 0
    for s in nights:
        night = s["end_time"][:10]
        if have.get(night) == s["id"]:
            continue
        hr = conn.execute(
            "SELECT minute, avg_bpm FROM heart_rate_minutes WHERE minute >= ? AND minute < ? ORDER BY minute",
            (s["start_time"][:16], s["end_time"][:16]),
        ).fetchall()
        m = sq.night_metrics(s["payload"], s["start_time"], s["end_time"], hr, cfg)
        if m is None or m["sleep_hr"] is None:
            continue
        conn.execute(
            "INSERT INTO sleep_nightly (night_date, session_id, sleep_hr, low5_bpm, low5_time, sound_minutes,"
            " time_to_sound_minutes, computed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
            " ON CONFLICT(night_date) DO UPDATE SET session_id = excluded.session_id, sleep_hr = excluded.sleep_hr,"
            " low5_bpm = excluded.low5_bpm, low5_time = excluded.low5_time, sound_minutes = excluded.sound_minutes,"
            " time_to_sound_minutes = excluded.time_to_sound_minutes, computed_at = excluded.computed_at",
            (night, s["id"], m["sleep_hr"], m["low5_bpm"], m["low5_time"], m["sound_minutes"], m["time_to_sound_minutes"], stamp),
        )
        written += 1
    if written and commit:
        conn.commit()
    return written


def load_sessions(conn: sqlite3.Connection, *, since_end: str | None = None, until_end: str | None = None) -> list[dict]:
    sql = "SELECT id, start_time, end_time, payload_json FROM sleep_sessions"
    where, args = [], []
    if since_end:
        where.append("end_time >= ?")
        args.append(since_end)
    if until_end:
        where.append("substr(end_time, 1, 10) <= ?")
        args.append(until_end)
    if where:
        sql += " WHERE " + " AND ".join(where)
    return [_as_session(r) for r in conn.execute(sql + " ORDER BY end_time", args)]


def profile_age(conn: sqlite3.Connection, today: date) -> tuple[date | None, str, str]:
    """(birth date or None, age group, source) from app_settings.profile_birth_date (D2, D3)."""
    row = conn.execute("SELECT value FROM app_settings WHERE key = 'profile_birth_date'").fetchall()
    raw = row[0][0] if row else None
    try:
        born = date.fromisoformat(raw) if raw else None
    except ValueError:
        born = None
    return born, sq.age_group(born, today), "birth_date" if born else "default"


def night_qualities(conn: sqlite3.Connection, from_night: str, today: date | None = None) -> dict[str, dict]:
    """{night_date: {"quality": quality|None, "metrics": metrics}} for every main-sleep STAGES
    night on or after `from_night`. Earlier nights (up to ~90 days back) only feed the usual
    ranges. Saves any missing `sleep_nightly` rows first."""
    from app.api._queries import TZ
    from app.metrics.service import effective_sleep_goal

    today = today or datetime.now(TZ).date()
    cfg = load_config()
    since = (date.fromisoformat(from_night) - timedelta(days=_HISTORY_DAYS)).isoformat()
    sessions = load_sessions(conn, since_end=since)
    ensure_sleep_nightly(conn, sessions)
    nights = [
        s for s in main_sessions(sessions) if s["payload"].get("type") in (None, "STAGES") and s["payload"].get("stages")
    ]
    saved = {r[0]: r for r in conn.execute("SELECT night_date, session_id, " + ", ".join(_HR_COLUMNS) + " FROM sleep_nightly WHERE night_date >= ?", (since[:10],))}
    hrv = dict(conn.execute("SELECT date, value FROM vitals_daily WHERE metric = 'heart_rate_variability_ms' AND date >= ?", (since[:10],)))
    _, group, source = profile_age(conn, today)
    goal = effective_sleep_goal(conn)

    out: dict[str, dict] = {}
    history: list[dict] = []
    for s in nights:
        night = s["end_time"][:10]
        m = sq.night_metrics(s["payload"], s["start_time"], s["end_time"], None, cfg["sleep_score"])
        if m is None:
            continue
        row = saved.get(night)
        if row and row[1] == s["id"]:
            for col, val in zip(_HR_COLUMNS, row[2:]):
                m[col] = val
            if m["sound_minutes"] is not None and m["asleep_min"]:
                m["sound_pct"] = round(m["sound_minutes"] / m["asleep_min"] * 100, 1)
        m["hrv"] = hrv.get(night)
        if night >= from_night:
            out[night] = {
                "session_id": s["id"],
                "quality": sq.score_night(m, history, goal_minutes=goal, age_group=group, cfg=cfg, age_group_source=source),
                "metrics": m,
            }
        history.append(m)
    return out


def quality_7d(nights: list[dict]) -> dict:
    """The week summary over `nights` ({"night_date", "quality"}), for /api/sleep `quality_7d`."""
    scored = [n for n in nights if n.get("quality") and n["quality"]["score"] is not None]
    if not scored:
        return {"avg_score": None, "nights_scored": 0, "best": None, "part_pct": {}, "weakest_part": None}
    part_pct: dict[str, float] = {}
    for key in sq.PART_ORDER:
        vals = [
            p["points"] / p["max"] * 100
            for n in scored
            for p in n["quality"]["parts"]
            if p["key"] == key and p["points"] is not None and p["max"]
        ]
        if vals:
            part_pct[key] = round(sum(vals) / len(vals))
    best = max(scored, key=lambda n: n["quality"]["score"])
    return {
        "avg_score": round(sum(n["quality"]["score"] for n in scored) / len(scored)),
        "nights_scored": len(scored),
        "best": {"night_date": best["night_date"], "score": best["quality"]["score"]},
        "part_pct": part_pct,
        "weakest_part": min(part_pct, key=part_pct.get) if part_pct else None,
    }
