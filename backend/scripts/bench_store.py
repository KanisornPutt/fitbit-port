"""Time storing N synthetic heart-rate readings the old way vs the new way (R8-03/R8-04).

Everything happens on a temporary database; nothing touches backend/data/.
    cd backend && uv run python scripts/bench_store.py [N]      (default 76859, one sync's worth)
"""

import random
import sqlite3
import sys
import tempfile
import time
from datetime import datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.health_api.client import LOCAL_TZ  # noqa: E402
from app.sync import store  # noqa: E402

OLD_SCHEMA = "CREATE TABLE heart_rate (timestamp TEXT NOT NULL, bpm INTEGER NOT NULL, motion_context TEXT, PRIMARY KEY (timestamp))"
NEW_SCHEMA = """CREATE TABLE heart_rate_minutes (minute TEXT NOT NULL PRIMARY KEY, min_bpm INTEGER NOT NULL,
 avg_bpm REAL NOT NULL, max_bpm INTEGER NOT NULL, samples INTEGER NOT NULL, sum_bpm INTEGER NOT NULL,
 first_s REAL NOT NULL, last_s REAL NOT NULL, motion_context TEXT) WITHOUT ROWID"""
OLD_SQL = (
    "INSERT INTO heart_rate (timestamp, bpm, motion_context) VALUES (?, ?, ?) "
    "ON CONFLICT(timestamp) DO UPDATE SET bpm = excluded.bpm, motion_context = excluded.motion_context"
)


def readings(n: int) -> list[dict]:
    rng, start = random.Random(7), datetime(2026, 12, 1, 0, 0, tzinfo=LOCAL_TZ)
    return [{"timestamp": start + timedelta(seconds=5 * i), "bpm": rng.randrange(50, 150), "motion_context": None} for i in range(n)]


def timed(schema: str, fn, records: list[dict]) -> tuple[float, int, int]:
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "bench.db"
        conn = sqlite3.connect(path)
        conn.execute("PRAGMA journal_mode = WAL")
        conn.execute(schema)
        t0 = time.perf_counter()
        fn(conn, records)
        conn.commit()
        elapsed = time.perf_counter() - t0
        table = "heart_rate" if "heart_rate (" in schema else "heart_rate_minutes"
        rows = conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
        conn.close()
        return elapsed, rows, path.stat().st_size


def old_row_by_row(conn, records):
    for r in records:
        conn.execute(OLD_SQL, (r["timestamp"].isoformat(), r["bpm"], r["motion_context"]))


def old_executemany(conn, records):
    conn.executemany(OLD_SQL, [(r["timestamp"].isoformat(), r["bpm"], r["motion_context"]) for r in records])


def new_minutes(conn, records):
    store.upsert_heart_rate(conn, records)


if __name__ == "__main__":
    n = int(sys.argv[1]) if len(sys.argv) > 1 else 76_859
    data = readings(n)
    print(f"{n} synthetic readings (one per 5 s), temp database\n")
    print(f"{'method':<34}{'seconds':>9}{'rows':>9}{'db bytes':>11}")
    base = None
    for label, schema, fn in (
        ("old: row by row, per reading", OLD_SCHEMA, old_row_by_row),
        ("R8-03: executemany, per reading", OLD_SCHEMA, old_executemany),
        ("R8-04: per-minute rows", NEW_SCHEMA, new_minutes),
    ):
        seconds, rows, size = timed(schema, fn, data)
        base = base or seconds
        print(f"{label:<34}{seconds:>9.3f}{rows:>9}{size:>11}   ({base / seconds:.1f}x)")
