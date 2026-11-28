import sqlite3
from contextlib import contextmanager

from app.config import DATA_DIR

DB_PATH = DATA_DIR / "fitbit.db"

SCHEMA = """
CREATE TABLE IF NOT EXISTS tokens (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    encrypted_payload BLOB NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_state (
    data_type TEXT PRIMARY KEY,
    last_synced_at TEXT
);

CREATE TABLE IF NOT EXISTS daily_summary (
    date TEXT PRIMARY KEY,
    payload_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sleep_sessions (
    id TEXT PRIMARY KEY,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    payload_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS heart_rate (
    timestamp TEXT NOT NULL,
    bpm INTEGER NOT NULL,
    motion_context TEXT,
    PRIMARY KEY (timestamp)
);

CREATE TABLE IF NOT EXISTS vitals_daily (
    date TEXT NOT NULL,
    metric TEXT NOT NULL,
    value REAL,
    PRIMARY KEY (date, metric)
);

CREATE TABLE IF NOT EXISTS workouts (
    id TEXT PRIMARY KEY,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    payload_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS baselines (
    metric TEXT NOT NULL,
    window_days INTEGER NOT NULL,
    as_of_date TEXT NOT NULL,
    mean REAL,
    stddev REAL,
    PRIMARY KEY (metric, window_days, as_of_date)
);

CREATE TABLE IF NOT EXISTS goals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    metric TEXT NOT NULL,
    target REAL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS journal (
    date TEXT PRIMARY KEY,
    entry_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS journal_mood_tags (
    journal_date TEXT NOT NULL,
    tag TEXT NOT NULL,
    PRIMARY KEY (journal_date, tag)
);

CREATE TABLE IF NOT EXISTS coach_notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL,
    note TEXT NOT NULL
);
"""


def init_db() -> None:
    with get_connection() as conn:
        conn.executescript(SCHEMA)
        conn.commit()


@contextmanager
def get_connection():
    conn = sqlite3.connect(DB_PATH)
    try:
        yield conn
    finally:
        conn.close()
