import sqlite3
from contextlib import contextmanager

from app.config import database_path

DB_PATH = database_path()

SCHEMA = """
CREATE TABLE IF NOT EXISTS tokens (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    encrypted_payload BLOB NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_state (
    data_type TEXT PRIMARY KEY,
    last_synced_at TEXT
);

-- R3-04: progress of the one-time "import full history" per data type, so an
-- interrupted import resumes. Separate from sync_state: the incremental sync
-- cursor never moves backwards. `oldest_fetched` is a local date: everything
-- from that date to today has been fetched (inclusive).
CREATE TABLE IF NOT EXISTS history_import_state (
    data_type TEXT PRIMARY KEY,
    status TEXT NOT NULL,
    oldest_fetched TEXT,
    earliest_available TEXT,
    updated_at TEXT,
    error TEXT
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

-- R8-04: heart rate, one row per local minute (key = first 16 chars of the local ISO
-- timestamp). `sum_bpm` keeps avg_bpm exact when a minute arrives in two fetches;
-- `first_s`/`last_s` are the seconds within the minute of the first and last reading seen
-- (they tell a re-delivery from a continuation). It replaces the per-reading `heart_rate`
-- table, which is migrated and dropped by app.sync.migrate_hr and never recreated here.
CREATE TABLE IF NOT EXISTS heart_rate_minutes (
    minute TEXT NOT NULL PRIMARY KEY,
    min_bpm INTEGER NOT NULL,
    avg_bpm REAL NOT NULL,
    max_bpm INTEGER NOT NULL,
    samples INTEGER NOT NULL,
    sum_bpm INTEGER NOT NULL,
    first_s REAL NOT NULL,
    last_s REAL NOT NULL,
    motion_context TEXT
) WITHOUT ROWID;

-- Raw intraday step intervals (FR-017): the Fitbit's 1-minute buckets plus
-- any overlapping phone intervals, keyed by (start_time, source) so
-- re-syncing a window is idempotent. daily_summary.steps stays the daily
-- total; this table only feeds per-minute derivations.
CREATE TABLE IF NOT EXISTS steps_intervals (
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    source TEXT NOT NULL,
    count INTEGER NOT NULL,
    PRIMARY KEY (start_time, source)
);

-- Raw active-zone-minutes / distance / active-energy records, so a day's total is
-- recomputed from every stored interval no matter how syncs split the day.
CREATE TABLE IF NOT EXISTS azm_intervals (
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    zone TEXT NOT NULL,
    minutes INTEGER NOT NULL,
    PRIMARY KEY (start_time, zone)
);
CREATE TABLE IF NOT EXISTS distance_intervals (
    start_time TEXT NOT NULL PRIMARY KEY,
    end_time TEXT NOT NULL,
    millimeters INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS active_energy_intervals (
    start_time TEXT NOT NULL PRIMARY KEY,
    end_time TEXT NOT NULL,
    kcal REAL NOT NULL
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

CREATE TABLE IF NOT EXISTS journal_factors (
    journal_date TEXT NOT NULL,
    factor TEXT NOT NULL,
    PRIMARY KEY (journal_date, factor)
);

CREATE TABLE IF NOT EXISTS coach_notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL,
    note TEXT NOT NULL
);

-- R4-23: the short coach note at the top of each page. One row per page and coach day
-- (the day starts at 06:00 local time); `forced_count` is how many "New note" presses the
-- day has used. Separate from coach_notes so these never fill the Coach notes card.
CREATE TABLE IF NOT EXISTS page_notes (
    page TEXT NOT NULL,
    coach_day TEXT NOT NULL,
    text TEXT NOT NULL,
    created_at TEXT NOT NULL,
    model TEXT NOT NULL,
    forced_count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (page, coach_day)
);

-- R4-10: which Claude Code session continues which dashboard conversation.
CREATE TABLE IF NOT EXISTS chat_conversations (
    conversation_id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- R4-10: one row per chat message. Counts and timings only; never the question or
-- the answer. Timestamps are UTC ISO-8601.
CREATE TABLE IF NOT EXISTS chat_usage (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    started_at TEXT NOT NULL,
    model TEXT NOT NULL,
    num_turns INTEGER,
    tools TEXT NOT NULL DEFAULT '[]',
    tool_count INTEGER NOT NULL DEFAULT 0,
    duration_ms INTEGER,
    duration_api_ms INTEGER,
    cost_usd REAL,
    input_tokens INTEGER,
    output_tokens INTEGER,
    terminal_reason TEXT,
    cap_reached INTEGER NOT NULL DEFAULT 0,
    aborted INTEGER NOT NULL DEFAULT 0,
    error_code TEXT,
    rate_limit_5h REAL,
    rate_limit_7d REAL,
    conversation_id TEXT
);
CREATE INDEX IF NOT EXISTS idx_chat_usage_started ON chat_usage (started_at);

-- R4-15: the chat history, kept locally (Q3). Unlike chat_usage this DOES hold text: the
-- user's messages and the coach's answers. Deleted from the Coach page; included in backups.
CREATE TABLE IF NOT EXISTS chat_messages (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    role TEXT NOT NULL,
    text TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    context_json TEXT,
    tools_json TEXT,
    cap_reached INTEGER NOT NULL DEFAULT 0,
    aborted INTEGER NOT NULL DEFAULT 0,
    error_json TEXT
);
CREATE INDEX IF NOT EXISTS idx_chat_messages_conv ON chat_messages (conversation_id, created_at);

-- R4-14: writes the coach proposed in chat, waiting for (or past) the user's decision.
-- status: pending | done | rejected | expired.
CREATE TABLE IF NOT EXISTS chat_actions (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    message_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    details_json TEXT NOT NULL,
    before_json TEXT,
    after_json TEXT,
    summary TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL,
    decided_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_chat_actions_conv ON chat_actions (conversation_id);
CREATE INDEX IF NOT EXISTS idx_chat_actions_message ON chat_actions (message_id);

-- R4-11: small server-side key-value settings (the coach's morning digest switch and
-- its per-day attempt bookkeeping).
CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT
);

-- RH-05 (0.11.1): overnight HRV readings (5-minute RMSSD) from the API's
-- heart-rate-variability samples. Local-offset ISO time, kept forever (not minute
-- detail: about 75 rows a night). Used for a night's coverage and the overnight curve.
CREATE TABLE IF NOT EXISTS hrv_samples (
    time TEXT PRIMARY KEY,
    rmssd_ms REAL NOT NULL
);

-- RR-01: Google's irregular-rhythm (AFib) alerts, by when they happened. `seen_at` is set by
-- "Got it" on Today; until then the banner stays.
CREATE TABLE IF NOT EXISTS rhythm_alerts (
    id TEXT PRIMARY KEY,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    seen_at TEXT
);

-- 0.11.1: the Takeout importer (R7-03) was removed; drop its tables (they were only
-- ever bookkeeping for that importer).
DROP TABLE IF EXISTS takeout_import_state;
DROP TABLE IF EXISTS takeout_files_done;
DROP TABLE IF EXISTS takeout_imported_dates;

-- R8-07: numbers derived from minute-level rows, saved before those rows are removed
-- (optional data shrinking) so charts and the coach keep showing the same value.
CREATE TABLE IF NOT EXISTS daily_derived (
    date TEXT PRIMARY KEY,
    sedentary_minutes REAL,
    computed_at TEXT
);

-- R11-03: the heart-rate-based figures of each night, saved so they survive freeing minute
-- detail (R8-07b). Filled by app.metrics.sleep_nightly.ensure_sleep_nightly; a row is redone
-- when the night's session id changes.
CREATE TABLE IF NOT EXISTS sleep_nightly (
    night_date TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    sleep_hr REAL,
    low5_bpm REAL,
    low5_time TEXT,
    sound_minutes INTEGER,
    time_to_sound_minutes REAL,
    computed_at TEXT
);

-- Heart load (0.13.x): each day's load, saved before "free up minute detail" removes the minutes
-- it comes from (app.retention.derive). Days that still have minutes are worked out live.
CREATE TABLE IF NOT EXISTS heart_load_daily (
    date TEXT PRIMARY KEY,
    load REAL,
    minutes INTEGER,
    computed_at TEXT
);
"""


# Columns added after the first release: (table, column, type). Applied by
# _migrate() only when missing; existing rows are left untouched (NULL).
_ADDED_COLUMNS = (
    ("journal", "logged_at", "TEXT"),
    ("journal", "updated_at", "TEXT"),
    # Coach notes (R4-07): who wrote it (desktop | chat | digest) and the local day it is about.
    ("coach_notes", "source", "TEXT"),
    ("coach_notes", "for_date", "TEXT"),
    # Things to try (R4-17): kind (note | try; NULL reads as note), status
    # (open | done | skipped, tries only) and when the status was last set.
    ("coach_notes", "kind", "TEXT"),
    ("coach_notes", "status", "TEXT"),
    ("coach_notes", "status_at", "TEXT"),
    # R4-11: what kind of run a chat_usage row is (chat | digest).
    ("chat_usage", "run_kind", "TEXT NOT NULL DEFAULT 'chat'"),
    # R4-15: the model of a conversation's latest message. Text-free on purpose: the
    # title is derived from chat_messages.
    ("chat_conversations", "model", "TEXT"),
    # R7-01: user-chosen goal order (0 = first). Backfilled by creation order.
    ("goals", "position", "INTEGER"),
    # RG-01: judge a goal on N days (or, for bedtime / wake time, nights) a week; NULL = every day.
    ("goals", "days_per_week", "INTEGER"),
    # R8.2-02: what the last "fetch older data" run found per data type.
    ("history_import_state", "days_fetched", "INTEGER"),
    ("history_import_state", "range_start", "TEXT"),
    ("history_import_state", "range_end", "TEXT"),
    ("history_import_state", "note", "TEXT"),
)


def _migrate(conn: sqlite3.Connection) -> None:
    """Idempotent: ALTER TABLE ADD COLUMN only if PRAGMA table_info lacks it."""
    for table, column, decl in _ADDED_COLUMNS:
        existing = {row[1] for row in conn.execute(f"PRAGMA table_info({table})")}
        if column not in existing:
            conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {decl}")
    # R7-01: goals that predate `position` get it by creation order (idempotent: NULLs only).
    conn.execute(
        "UPDATE goals SET position = (SELECT COUNT(*) FROM goals g2 WHERE g2.created_at < goals.created_at "
        "OR (g2.created_at = goals.created_at AND g2.id < goals.id)) WHERE position IS NULL"
    )
    # RG-04 (D-G2): resting heart rate and HRV are results, not habits; goals for them are removed.
    conn.execute("DELETE FROM goals WHERE metric IN ('resting_heart_rate_bpm', 'heart_rate_variability_ms')")
    # Rows re-saved while logged_at was never filled on update: their first
    # re-save is the earliest known logging time.
    conn.execute("UPDATE journal SET logged_at = updated_at WHERE logged_at IS NULL AND updated_at IS NOT NULL")


def init_db() -> None:
    with get_connection() as conn:
        conn.executescript(SCHEMA)
        _migrate(conn)
        conn.commit()


BUSY_TIMEOUT_MS = 30_000


@contextmanager
def get_connection():
    """A connection tuned for several writers (R8-02): WAL so readers never block the
    writer and the other way round, and a busy timeout so a second writer waits for the
    first (transactions here are short) instead of failing with "database is locked"."""
    conn = sqlite3.connect(DB_PATH, timeout=BUSY_TIMEOUT_MS / 1000)
    conn.execute(f"PRAGMA busy_timeout = {BUSY_TIMEOUT_MS}")
    conn.execute("PRAGMA journal_mode = WAL")  # persistent in the file; a no-op once set
    conn.execute("PRAGMA synchronous = NORMAL")  # safe with WAL; far fewer fsyncs
    try:
        yield conn
    finally:
        conn.close()
