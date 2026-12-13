"""0.12.2 Part A (REW-07): the early-warning signal."""

from datetime import date, datetime, timedelta

from fastapi.testclient import TestClient

from app.api._queries import TZ
from app.db.session import get_connection
from app.main import app
from app.metrics.early_warning import compute_early_warning, early_warning_by_day

# Each vital alternates between two values, so its usual is the midpoint and 1 SD is half the gap.
NORMAL = {
    "resting_heart_rate_bpm": (55.0, 57.0),  # mean 56, sd 1 (worse = above)
    "heart_rate_variability_ms": (50.0, 54.0),  # mean 52, sd 2 (worse = below)
    "skin_temp_nightly_celsius": (0.0, 0.2),  # mean 0.1, sd 0.1 (above)
    "respiratory_rate_breaths_per_min": (14.0, 14.4),  # mean 14.2, sd 0.2 (above)
    "oxygen_saturation_avg_pct": (96.0, 97.0),  # mean 96.5, sd 0.5 (below)
}
WORSE = {  # 2 SD on the worse side of each usual
    "resting_heart_rate_bpm": 58.0,
    "heart_rate_variability_ms": 48.0,
    "skin_temp_nightly_celsius": 0.3,
    "respiratory_rate_breaths_per_min": 14.6,
    "oxygen_saturation_avg_pct": 95.5,
}


def _today() -> date:
    return datetime.now(TZ).date()


def _seed(db, drift: dict[int, list[str]], *, history: int = 60, skip: set[str] = frozenset()) -> None:
    """`history` normal nights ending today; `drift` maps days-ago -> measures set to WORSE."""
    today = _today()
    for back in range(history - 1, -1, -1):
        d = (today - timedelta(days=back)).isoformat()
        for i, (metric, pair) in enumerate(NORMAL.items()):
            if metric in skip:
                continue
            value = WORSE[metric] if metric in drift.get(back, []) else pair[(back + i) % 2]
            db.execute("INSERT INTO vitals_daily (date, metric, value) VALUES (?, ?, ?)", (d, metric, value))
    db.commit()


def _latest():
    with get_connection() as conn:
        return compute_early_warning(conn)


RHR, HRV, TEMP, RESP = (
    "resting_heart_rate_bpm",
    "heart_rate_variability_ms",
    "skin_temp_nightly_celsius",
    "respiratory_rate_breaths_per_min",
)


def test_one_measure_alone_never_fires(tmp_db):
    _seed(tmp_db, {0: [RHR], 1: [RHR], 2: [RHR], 3: [RHR]})
    assert _latest() is None


def test_two_measures_on_one_night_do_not_fire(tmp_db):
    _seed(tmp_db, {0: [RHR, TEMP]})
    assert _latest() is None


def test_two_measures_two_nights_is_worth_watching(tmp_db):
    _seed(tmp_db, {0: [RHR, TEMP], 1: [HRV, RESP]})
    sig = _latest()
    assert sig["level"] == "watch"
    assert sig["nights"] == 2
    assert sig["since"] == (_today() - timedelta(days=1)).isoformat()
    assert {m["metric"] for m in sig["measures"]} == {RHR, TEMP}
    assert next(m for m in sig["measures"] if m["metric"] == RHR)["z"] == 2.0


def test_three_measures_or_three_nights_is_stronger(tmp_db):
    _seed(tmp_db, {0: [RHR, TEMP, RESP], 1: [RHR, HRV]})
    assert _latest()["level"] == "strong"


def test_three_nights_is_stronger(tmp_db):
    _seed(tmp_db, {0: [RHR, TEMP], 1: [RHR, TEMP], 2: [RHR, TEMP]})
    sig = _latest()
    assert sig["level"] == "strong" and sig["nights"] == 3


def test_a_gap_night_breaks_the_streak(tmp_db):
    _seed(tmp_db, {0: [RHR, TEMP], 2: [RHR, TEMP]})
    assert _latest() is None


def test_too_little_history_gives_no_signal(tmp_db):
    _seed(tmp_db, {0: [RHR, TEMP], 1: [RHR, TEMP]}, history=18)  # 18 - 14 = 4 nights of usual < 7
    assert _latest() is None


def test_too_few_measures_recorded_gives_no_signal(tmp_db):
    _seed(tmp_db, {0: [RHR, TEMP], 1: [RHR, TEMP]}, skip={HRV, RESP, "oxygen_saturation_avg_pct"})
    assert _latest() is None


def test_falls_back_to_yesterday_before_today_syncs(tmp_db):
    _seed(tmp_db, {1: [RHR, TEMP], 2: [RHR, TEMP]})
    tmp_db.execute("DELETE FROM vitals_daily WHERE date = ?", (_today().isoformat(),))
    tmp_db.commit()
    sig = _latest()
    assert sig["level"] == "strong" or sig["level"] == "watch"
    assert sig["nights"] == 2


def test_by_day_lists_past_signals(tmp_db):
    _seed(tmp_db, {20: [RHR, TEMP], 21: [RHR, TEMP], 22: [RHR, TEMP]})
    today = _today()
    with get_connection() as conn:
        days = early_warning_by_day(conn, (today - timedelta(days=27)).isoformat(), today.isoformat())
    assert sorted(days) == [(today - timedelta(days=b)).isoformat() for b in (21, 20)]
    assert days[(today - timedelta(days=20)).isoformat()]["level"] == "strong"


def test_vitals_and_summary_carry_it(tmp_db):
    _seed(tmp_db, {0: [RHR, TEMP], 1: [RHR, TEMP]})
    client = TestClient(app)
    vitals = client.get("/api/vitals", params={"days": 28}).json()
    assert vitals["early_warning"]["level"] == "watch"
    assert sorted(vitals["early_warning_days"]) == [(_today() - timedelta(days=b)).isoformat() for b in (0,)]
    summary = client.get("/api/summary").json()
    assert summary["early_warning"]["level"] == "watch"


def test_off_is_null_in_the_api(tmp_db):
    _seed(tmp_db, {})
    client = TestClient(app)
    assert client.get("/api/vitals").json()["early_warning"] is None
    assert client.get("/api/summary").json()["early_warning"] is None


def test_get_day_and_digest_carry_it(tmp_db):
    from app.chat.digest import digest_prompt
    from app.coach_tools.reads import get_day

    _seed(tmp_db, {0: [RHR, TEMP], 1: [RHR, TEMP]})
    block = get_day("today")["early_warning"]
    assert block["level"] == "watch" and block["nights"] == 2
    assert {m["vital"] for m in block["measures"]} == {"rhr", "skin_temp"}
    assert all(m["side"] == "high" for m in block["measures"])
    assert get_day("yesterday")["early_warning"] is None  # one night alone isn't a signal
    prompt = digest_prompt()
    assert "Early-warning signal is ON (worth watching)" in prompt
    assert "resting heart rate (higher), skin temperature (higher)" in prompt


def test_digest_has_no_warning_when_off(tmp_db):
    from app.chat.digest import digest_prompt

    _seed(tmp_db, {})
    assert "Early-warning" not in digest_prompt()
