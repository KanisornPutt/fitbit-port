"""get_insights (R4-19): plain-words patterns from the Insights data. Temp DB only."""

import json
from datetime import date, timedelta

from app.coach_tools import insights, log_journal
from app.coach_tools.insights import get_insights, week_vs_week
from tests.test_coach_tools_reads import _day, _sleep, _summary, _typical_day, _vitals


def _journal(conn, offset: int, **habits) -> None:
    conn.commit()  # log_journal opens its own connection
    log_journal(date=_day(offset), felt_rating=3, **habits)


def test_empty_db_says_not_enough_data(tmp_db):
    text = get_insights()["summary"]
    assert "Not enough days yet to compare habits" in text
    assert "not enough days with data to compare" in text
    assert "Training load vs recovery: not enough data yet." in text
    assert "diagnosis" in text


def test_correlations_and_week_vs_week_in_plain_words(tmp_db):
    # 24 journal days; alcohol on every other day, and HRV lower the day after it.
    for offset in range(2, 26):
        drank = offset % 2 == 0
        _journal(tmp_db, offset, alcohol=drank)
        _vitals(tmp_db, _day(offset - 1), heart_rate_variability_ms=38.0 if drank else 55.0)
    # This week sleeps shorter than last week.
    for offset in range(0, 7):
        _sleep(tmp_db, _day(offset), hours=6.5, awake_min=0)
    for offset in range(7, 14):
        _sleep(tmp_db, _day(offset), hours=8.0, awake_min=0)
    tmp_db.commit()

    text = get_insights()["summary"]

    assert "After alcohol, next-night HRV tends to be 17 ms lower (12 vs 12 nights) (from the journal)." in text
    assert "not proof of cause" in text
    assert "worth watching" in text
    assert "causes" not in text and "lowers" not in text
    assert "sleep: 6h 30m avg this week (7 days) vs 8h 00m the week before (7 days)." in text
    assert len(text.encode()) < 2048


def test_weak_correlations_are_left_out(tmp_db):
    _typical_day(tmp_db, _day(0))
    for offset in range(2, 22):
        _journal(tmp_db, offset, caffeine=offset % 2 == 0)
    text = get_insights()["summary"]
    assert "After caffeine" not in text
    assert "No habit or routine shows a clear link yet" in text
    assert "none beats chance" in text


def test_week_vs_week_ignores_partial_steps_today(tmp_db):
    today = date.fromisoformat(_day(0))
    for offset in range(1, 15):
        _summary(tmp_db, (today - timedelta(days=offset)).isoformat(), steps=10000)
    _summary(tmp_db, today.isoformat(), steps=50)  # partial: must not drag the average
    tmp_db.commit()

    steps = next(w for w in week_vs_week() if w["metric"] == "steps")

    assert steps["this_week"] == 10000 and steps["last_week"] == 10000


def test_short_history_does_not_compare(tmp_db):
    _sleep(tmp_db, _day(1), hours=7.0)
    _sleep(tmp_db, _day(2), hours=7.0)
    tmp_db.commit()
    text = get_insights()["summary"]
    assert "sleep: not enough days with data to compare the two weeks." in text


def test_summary_is_json_serialisable(tmp_db):
    json.dumps(insights.get_insights())


# --- RN-04 (naps): nap days against the night before and that morning's recovery ---

from app.metrics.service import compute_nap_patterns  # noqa: E402


def _nap(conn, day: str, minutes: int = 22) -> None:
    s = f"{day}T14:10:00+07:00"
    e = f"{day}T14:{10 + minutes:02d}:00+07:00"
    conn.execute(
        "INSERT INTO sleep_sessions VALUES (?, ?, ?, ?)",
        (f"nap-{day}", s, e, json.dumps({"type": "STAGES", "stages": [{"start": s, "end": e, "type": "LIGHT"}]})),
    )


def test_nap_pattern_is_clear_when_naps_follow_short_nights(tmp_db):
    for i in range(1, 25):
        d = _day(i)
        napped = i % 4 == 0  # 6 nap days
        _sleep(tmp_db, d, hours=5.5 + (i % 3) * 0.1 if napped else 7.8 + (i % 3) * 0.1, awake_min=10)
        if napped:
            _nap(tmp_db, d)
    tmp_db.commit()

    naps = compute_nap_patterns(tmp_db)
    asleep = next(r for r in naps["rows"] if r["metric"] == "asleep_minutes")

    assert naps["nap_days"] == 6 and naps["days"] == 24
    assert asleep["clear"] and asleep["diff"] < 0 and asleep["n_yes"] == 6
    summary = get_insights()["summary"]
    assert "Naps: 6 days with a nap" in summary
    assert "time asleep the night before tends to be" in summary and "lower" in summary


def test_nap_pattern_with_too_few_naps_says_not_enough(tmp_db):
    for i in range(1, 20):
        _sleep(tmp_db, _day(i), hours=7.5)
    _nap(tmp_db, _day(3))
    tmp_db.commit()

    naps = compute_nap_patterns(tmp_db)

    assert naps["nap_days"] == 1
    assert not any(r["sufficient"] for r in naps["rows"])
    assert "Not enough nap days yet" in get_insights()["summary"]


def test_nap_figures_never_include_the_nap(tmp_db):
    """D-N4: the night's time asleep compared is the main sleep's, not main sleep + nap."""
    d = _day(2)
    _sleep(tmp_db, d, hours=7.0, awake_min=0)
    _nap(tmp_db, d, minutes=30)
    tmp_db.commit()
    from app.coach_tools import get_day

    assert get_day(d)["sleep"]["asleep_min"] == 420
