"""Release 0.9 (HRV): ln scale, blend, normal range, steadiness, automatic factors."""

import json
import math
from datetime import date, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from app.api._queries import today_str
from app.main import app
from app.metrics import hrv
from app.metrics.config import load_config
from app.metrics.journal_correlation import correlate_journal_factor
from app.metrics.recovery import compute_recovery_score
from app.metrics.service import compute_journal_correlations, compute_recovery, recovery_by_day


def _day(offset: int) -> str:
    return (date.fromisoformat(today_str()) - timedelta(days=offset)).isoformat()


def _vital(conn, metric: str, day: str, value: float) -> None:
    conn.execute("INSERT OR REPLACE INTO vitals_daily VALUES (?, ?, ?)", (day, metric, value))


def _hrv(conn, offset: int, value: float) -> None:
    _vital(conn, "heart_rate_variability_ms", _day(offset), value)


def _sleep(conn, wake_offset: int, hours: float, bed_hour: float | None = None) -> None:
    """Main sleep ending 07:00 on the wake day; `bed_hour` (clock, may be >24) overrides the start."""
    wake_day = _day(wake_offset)
    wake = datetime.fromisoformat(f"{wake_day}T07:00:00+07:00")
    start = wake - timedelta(hours=hours)
    if bed_hour is not None:
        start = datetime.fromisoformat(f"{_day(wake_offset)}T00:00:00+07:00") + timedelta(hours=bed_hour)
        wake = start + timedelta(hours=hours)
    stages = [{"start": start.isoformat(), "end": wake.isoformat(), "type": "LIGHT"}]
    conn.execute(
        "INSERT INTO sleep_sessions VALUES (?, ?, ?, ?)",
        (f"s-{wake_day}", start.isoformat(), wake.isoformat(), json.dumps({"type": "STAGES", "stages": stages})),
    )


# ------------------------------------------------------------------ pure


def test_ln_and_trend_needs_three_nights():
    ln = hrv.to_ln({"2026-01-07": 50.0, "2026-01-06": 40.0, "2025-12-31": 99.0})
    assert ln["2026-01-07"] == pytest.approx(math.log(50))
    assert hrv.trend_mean_ln(ln, "2026-01-07") is None  # 2 nights in 7 (Dec 31 is outside)
    ln["2026-01-05"] = math.log(30.0)
    assert hrv.avg_7d_ms(ln, "2026-01-07") == pytest.approx((50 * 40 * 30) ** (1 / 3))


def test_range_is_exp_of_baseline_ln_half_sd():
    ln = {(date(2026, 1, 1) + timedelta(days=i)).isoformat(): math.log(40.0 + (i % 2) * 20) for i in range(14)}
    base = hrv.baseline_as_of(ln, "2026-01-14", window_days=28, min_required=7)
    low, high = hrv.range_ms(base)
    assert low == pytest.approx(math.exp(base.mean - 0.5 * base.stddev))
    assert high == pytest.approx(math.exp(base.mean + 0.5 * base.stddev))
    assert hrv.range_ms(hrv.baseline_as_of(ln, "2026-01-03", window_days=28, min_required=7)) is None


def _ln_series(values_by_offset: dict[int, float]) -> dict[str, float]:
    return hrv.to_ln({_day(o): v for o, v in values_by_offset.items()})


def test_steadiness_needs_five_nights_in_the_last_seven():
    ln = _ln_series({o: 50.0 + o for o in (0, 1, 2, 3)})
    assert hrv.steadiness(ln, today_str())["status"] == "not_enough_nights"
    ln = _ln_series({o: 50.0 + o for o in (0, 1, 2, 3, 4)})
    assert hrv.steadiness(ln, today_str())["status"] == "not_enough_history"  # only 5 nights of history


def test_steadiness_needs_thirty_nights_then_compares_with_own_p80():
    # 40 calm nights, then a choppy last week: above own p80 -> less steady.
    calm = {o: 50.0 + (o % 2) for o in range(7, 40)}
    choppy = {o: 50.0 + (25 if o % 2 else -20) for o in range(7)}
    ln = _ln_series({**calm, **choppy})
    out = hrv.steadiness(ln, today_str())
    assert out["status"] == "less_steady"
    assert out["cv_pct"] > out["usual_cv_pct_p80"] > 0
    # All-calm weeks: this week equals the usual, not above its p80 -> steady.
    ln = _ln_series({o: 50.0 + (o % 2) for o in range(40)})
    assert hrv.steadiness(ln, today_str())["status"] == "steady"
    # 29 nights of history is not enough.
    ln = _ln_series({o: 50.0 + (o % 2) for o in range(29)})
    assert hrv.steadiness(ln, today_str())["status"] == "not_enough_history"


def test_percentile_interpolates():
    assert hrv.percentile([1, 2, 3, 4, 5], 80) == pytest.approx(4.2)


def test_blend_fewer_than_three_nights_is_last_night_only_and_trend_never_stands_in():
    kw = dict(resting_heart_rate_z=None, sleep_z=None, weights={"hrv": 1.0}, centre=70, slope=12)
    both = compute_recovery_score(hrv_z=1.0, hrv_trend_z=0.0, hrv_blend=0.5, **kw)
    assert both.subscores["hrv"] == 76.0  # 0.5 * 82 + 0.5 * 70
    assert both.hrv_parts == {"last_night": 82.0, "trend": 70.0, "blend": 0.5}
    last_only = compute_recovery_score(hrv_z=1.0, hrv_trend_z=None, hrv_blend=0.5, **kw)
    assert last_only.subscores["hrv"] == 82.0 and last_only.hrv_parts["trend"] is None
    trend_only = compute_recovery_score(hrv_z=None, hrv_trend_z=1.0, hrv_blend=0.5, **kw)
    assert trend_only.subscores["hrv"] is None and trend_only.valid is False


# ------------------------------------------------------- recovery agreement


def _history(conn, nights: int = 35) -> None:
    for o in range(nights):
        _hrv(conn, o, 48 + (o * 7) % 11)
        _vital(conn, "resting_heart_rate_bpm", _day(o), 56 + (o % 4))
        _sleep(conn, o, 7 + (o % 3) * 0.25)


def test_compute_recovery_agrees_with_recovery_by_day_and_exposes_parts(tmp_db):
    _history(tmp_db)
    tmp_db.commit()
    rec = compute_recovery(tmp_db)
    assert rec["score"] == recovery_by_day(tmp_db, [_day(0)])[_day(0)]
    parts = rec["hrv_parts"]
    assert parts["blend"] == 0.5 and parts["last_night"] is not None and parts["trend"] is not None
    assert rec["subscores"]["hrv"] == pytest.approx(0.5 * parts["last_night"] + 0.5 * parts["trend"], abs=0.06)


def test_recovery_with_under_three_recent_nights_uses_last_night_only(tmp_db):
    for o in range(7, 35):
        _hrv(tmp_db, o, 50 + o % 5)
    _hrv(tmp_db, 0, 60)
    _hrv(tmp_db, 1, 61)  # 2 nights in the last 7
    tmp_db.commit()
    rec = compute_recovery(tmp_db)
    assert rec["hrv_parts"]["trend"] is None
    assert rec["subscores"]["hrv"] == rec["hrv_parts"]["last_night"]
    assert rec["score"] == recovery_by_day(tmp_db, [_day(0)])[_day(0)]


def test_a_day_without_its_own_hrv_gets_no_hrv_part(tmp_db):
    for o in range(1, 35):
        _hrv(tmp_db, o, 50 + o % 5)
    tmp_db.commit()
    assert recovery_by_day(tmp_db, [_day(0)])[_day(0)] is None  # nothing else exists either


def test_trend_pulls_a_one_off_bad_night_up(tmp_db):
    for o in range(1, 35):
        _hrv(tmp_db, o, 50 + o % 5)
    _hrv(tmp_db, 0, 30)
    tmp_db.commit()
    parts = compute_recovery(tmp_db)["hrv_parts"]
    assert parts["last_night"] < parts["trend"]


# ------------------------------------------------------------------- API


def test_vitals_hrv_trend_shape_and_position(tmp_db):
    for o in range(7, 40):
        _hrv(tmp_db, o, 50 + (o % 5) - 2)
    for o in range(7):
        _hrv(tmp_db, o, 30)  # a week well under the usual
    tmp_db.commit()
    body = TestClient(app).get("/api/vitals?days=14").json()["hrv_trend"]
    assert set(body) == {
        "nights_in_7", "avg_7d_ms", "range_low_ms", "range_high_ms", "position",
        "days_below", "recent", "verdict", "line", "range_line", "steadiness",
    }
    assert body["nights_in_7"] == 7 and body["avg_7d_ms"] == pytest.approx(30.0, abs=0.1)
    assert body["position"] == "below" and body["days_below"] >= 1
    assert len(body["line"]) == 14 and {"date", "value"} == set(body["line"][0])
    assert {"date", "low", "high"} == set(body["range_line"][0])
    assert set(body["steadiness"]) == {"status", "cv_pct", "usual_cv_pct_p80"}


@pytest.mark.parametrize(
    ("trend", "recent", "verdict"),
    [
        ("below", "inside", "bouncing_back"),
        ("below", "above", "bouncing_back"),
        ("below", "below", "still_low"),
        ("inside", "below", "dipping"),
        ("above", "below", "dipping"),
        ("inside", "inside", "normal"),
        ("inside", "above", "normal"),
        ("above", "inside", "above_usual"),
        ("above", "above", "above_usual"),
        (None, "inside", None),
        ("below", None, None),
    ],
)
def test_hrv_verdict_table(trend, recent, verdict):
    assert hrv.verdict_of(trend, recent) == verdict


def test_position_on_the_limits_is_inside():
    assert [hrv.position_of(v, (50, 60)) for v in (49.9, 50, 60, 60.1)] == ["below", "inside", "inside", "above"]


def test_recent_nights_are_the_latest_three_within_five_days():
    ln = hrv.to_ln({_day(1): 40.0, _day(2): 50.0, _day(4): 60.0, _day(5): 999.0})
    avg, dates = hrv.recent_nights(ln, _day(0))  # last night not synced yet
    assert dates == [_day(4), _day(2), _day(1)]
    assert avg == pytest.approx((40 * 50 * 60) ** (1 / 3))  # averaged on the log scale
    del ln[_day(4)]
    assert hrv.recent_nights(ln, _day(0)) is None


def _dip_then(conn, last_three: float) -> dict:
    for o in range(7, 40):
        _hrv(conn, o, 50 + (o % 5) - 2)
    for o in range(3, 7):
        _hrv(conn, o, 30)
    for o in range(3):
        _hrv(conn, o, last_three)
    conn.commit()
    return TestClient(app).get("/api/vitals").json()["hrv_trend"]


def test_recovered_nights_read_bouncing_back_while_the_average_lags(tmp_db):
    body = _dip_then(tmp_db, 50)
    assert body["position"] == "below" and body["verdict"] == "bouncing_back"
    assert body["recent"]["dates"] == [_day(2), _day(1), _day(0)]
    assert body["recent"]["avg_ms"] == pytest.approx(50, abs=0.1)


def test_coach_reads_the_same_verdict_as_the_page(tmp_db):
    from app.coach_tools import insights, reads

    page = _dip_then(tmp_db, 30)
    assert page["verdict"] == "still_low"
    tool = reads.get_metric_trend("hrv", 14)["trend_7d"]
    assert tool["verdict"] == "still_low" and tool["recent"] == page["recent"]
    assert "still low" in insights._hrv_lines(page)[0]


def test_every_verdict_has_coach_words():
    from app.coach_tools.insights import HRV_VERDICT_WORDS

    pos = ("below", "inside", "above")
    assert set(HRV_VERDICT_WORDS) == {hrv.verdict_of(a, b) for a in pos for b in pos}


def test_vitals_hrv_trend_empty(tmp_db):
    body = TestClient(app).get("/api/vitals").json()["hrv_trend"]
    assert body["avg_7d_ms"] is None and body["position"] is None and body["line"] == []
    assert body["recent"] is None and body["verdict"] is None
    assert body["steadiness"]["status"] == "not_enough_nights"


def test_vitals_position_inside_and_above(tmp_db):
    for o in range(7, 40):
        _hrv(tmp_db, o, 50 + (o % 5) - 2)
    for o in range(7):
        _hrv(tmp_db, o, 50)
    tmp_db.commit()
    assert TestClient(app).get("/api/vitals").json()["hrv_trend"]["position"] == "inside"
    for o in range(7):
        _hrv(tmp_db, o, 90)
    tmp_db.commit()
    assert TestClient(app).get("/api/vitals").json()["hrv_trend"]["position"] == "above"


def test_summary_and_insights_recovery_carry_hrv_parts(tmp_db):
    _history(tmp_db)
    tmp_db.commit()
    for path in ("/api/summary", "/api/insights"):
        parts = TestClient(app).get(path).json()["recovery"]["hrv_parts"]
        assert set(parts) == {"last_night", "trend", "blend"}


# ------------------------------------------------------ min per group / r


def test_min_per_group_blocks_a_habit_ticked_once():
    flags = [True] + [False] * 19
    values = [30.0] + [50.0 + i for i in range(19)]
    res = correlate_journal_factor(flags, values, factor="f", metric="m", min_sample_size=14, min_per_group=5)
    assert res.sufficient is False and res.r is None
    assert (res.n_yes, res.n_no, res.n) == (1, 19, 20)
    assert res.diff is not None
    ok = correlate_journal_factor(
        [True] * 5 + [False] * 9, [40.0] * 5 + [50.0 + i for i in range(9)],
        factor="f", metric="m", min_sample_size=14, min_per_group=5,
    )
    assert ok.sufficient is True and ok.mean_yes == 40.0 and ok.diff == pytest.approx(-14.0)


def test_insights_correlation_rows_have_new_fields(tmp_db):
    body = TestClient(app).get("/api/insights").json()
    rows = body["journal_correlations"]
    assert {r["source"] for r in rows} == {"journal", "auto"}
    assert {"factor", "metric", "r", "n", "sufficient", "n_yes", "n_no", "mean_yes", "mean_no", "diff"} <= set(rows[0])
    assert {r["factor"] for r in rows if r["source"] == "auto"} == {
        "workout_day", "very_active_day", "short_sleep", "late_bedtime",
    }


# --------------------------------------------------------- auto factors


def _row(rows, factor, metric="heart_rate_variability_ms"):
    return next(r for r in rows if r["factor"] == factor and r["metric"] == metric)


def _workout(conn, offset: int) -> None:
    d = _day(offset)
    conn.execute(
        "INSERT INTO workouts VALUES (?, ?, ?, ?)",
        (f"w-{d}", f"{d}T18:00:00+07:00", f"{d}T18:40:00+07:00", json.dumps({"exercise_type": "RUNNING"})),
    )


def _summary(conn, offset: int, azm: int = 20) -> None:
    conn.execute(
        "INSERT OR REPLACE INTO daily_summary VALUES (?, ?)",
        (_day(offset), json.dumps({"steps": 8000, "active_zone_minutes_by_zone": {"CARDIO": azm}})),
    )


def test_workout_day_pairs_with_next_day_hrv(tmp_db):
    # Workout on even day offsets; HRV is 60 the day AFTER a workout, 40 otherwise.
    for o in range(1, 41):
        _summary(tmp_db, o)
        if o % 2 == 0:
            _workout(tmp_db, o)
    for o in range(40):
        _hrv(tmp_db, o, 60 if (o + 1) % 2 == 0 else 40)
    tmp_db.commit()
    row = _row(compute_journal_correlations(tmp_db), "workout_day")
    assert row["source"] == "auto" and row["sufficient"] is True
    assert row["mean_yes"] == 60.0 and row["mean_no"] == 40.0 and row["diff"] == 20.0
    # Pairing with the SAME day instead would give the opposite sign.


def test_very_active_day_is_top_quarter_of_own_window_and_pairs_next_day(tmp_db):
    for o in range(1, 41):
        _summary(tmp_db, o, azm=100 if o % 4 == 0 else 20)
    for o in range(40):
        _hrv(tmp_db, o, 70 if (o + 1) % 4 == 0 else 45)
    tmp_db.commit()
    row = _row(compute_journal_correlations(tmp_db), "very_active_day")
    assert row["sufficient"] is True and row["mean_yes"] == 70.0 and row["mean_no"] == 45.0


def test_short_sleep_pairs_with_the_same_night(tmp_db):
    # Short (5.5 h vs usual 8 h) every 4th night; HRV filed under the wake date is low that same morning.
    for o in range(40):
        short = o % 4 == 0
        _sleep(tmp_db, o, 5.5 if short else 8.0)
        _hrv(tmp_db, o, 35 if short else 55)
    tmp_db.commit()
    row = _row(compute_journal_correlations(tmp_db), "short_sleep")
    assert row["source"] == "auto" and row["sufficient"] is True
    assert row["mean_yes"] == 35.0 and row["mean_no"] == 55.0 and row["diff"] == -20.0
    assert row["n_yes"] >= 5


def test_late_bedtime_handles_past_midnight_and_pairs_with_the_same_night(tmp_db):
    # Usual bedtime 23:30; every 4th night 01:00 (past midnight, 90 min later).
    for o in range(40):
        late = o % 4 == 0
        _sleep(tmp_db, o, 7.5, bed_hour=1.0 if late else -0.5)
        _hrv(tmp_db, o, 38 if late else 52)
    tmp_db.commit()
    row = _row(compute_journal_correlations(tmp_db), "late_bedtime")
    assert row["sufficient"] is True and row["mean_yes"] == 38.0 and row["mean_no"] == 52.0


def test_a_slightly_later_bedtime_is_not_late(tmp_db):
    for o in range(40):
        _sleep(tmp_db, o, 7.5, bed_hour=-0.5 + (0.5 if o % 2 else 0.0))  # 30 min swing only
        _hrv(tmp_db, o, 50)
    tmp_db.commit()
    row = _row(compute_journal_correlations(tmp_db), "late_bedtime")
    assert row["n_yes"] == 0 and row["sufficient"] is False


def test_auto_factor_needs_five_yes_days(tmp_db):
    for o in range(40):
        short = o in (3, 9)  # only two short nights
        _sleep(tmp_db, o, 5.5 if short else 8.0)
        _hrv(tmp_db, o, 50)
    tmp_db.commit()
    row = _row(compute_journal_correlations(tmp_db), "short_sleep")
    assert row["n_yes"] == 2 and row["sufficient"] is False and row["r"] is None


def test_config_documents_new_keys():
    cfg = load_config()
    assert cfg["recovery_score"]["hrv_trend_blend"] == 0.5
    assert cfg["journal_correlation"]["min_per_group"] == 5


# --------------------------------------------------------- RH-06: only clear findings


def _corr(flags, values):
    from app.metrics.journal_correlation import correlate_journal_factor

    return correlate_journal_factor(flags, values, factor="f", metric="m", min_sample_size=14, min_per_group=5)


def test_clear_needs_to_beat_chance_and_a_big_enough_difference():
    from app.metrics.service import is_clear

    rule = {"significance_z": 1.96, "min_rel_diff": 0.02}
    # Strong: yes nights 40, no nights ~50 -> r far beyond 1.96/sqrt(14).
    strong = _corr([True] * 7 + [False] * 7, [40.0, 41, 39, 40, 42, 38, 40] + [50.0, 51, 49, 50, 52, 48, 50])
    assert is_clear(strong, **rule) is True
    # Noise: the two groups overlap completely -> |r| under the chance line.
    noise = _corr([True, False] * 7, [50.0, 51, 49, 50, 52, 48, 50, 51, 49, 50, 48, 52, 50, 50])
    assert noise.sufficient and abs(noise.r) < 1.96 / 14**0.5
    assert is_clear(noise, **rule) is False
    # Certain but tiny: perfectly separated, yet only 0.5% apart -> not worth showing.
    tiny = _corr([True] * 7 + [False] * 7, [99.5] * 7 + [100.0] * 7)
    assert abs(tiny.r) > 0.9
    assert is_clear(tiny, **rule) is False
    # Too few nights on one side never counts, however strong.
    few = _corr([True] * 3 + [False] * 11, [40.0] * 3 + [50.0] * 11)
    assert is_clear(few, **rule) is False


def test_the_chance_line_lowers_as_nights_add_up():
    from app.metrics.service import is_clear

    rule = {"significance_z": 1.96, "min_rel_diff": 0.02}
    # Same modest pattern (yes nights ~3 ms lower amid noise), short vs long history.
    def pattern(reps):
        flags, values = [], []
        for i in range(reps):
            for j, (flag, v) in enumerate([(True, 47.0), (False, 50.0), (False, 46.0), (True, 51.0), (False, 54.0), (True, 43.0)]):
                flags.append(flag)
                values.append(v + (i % 3) - 1)
        return _corr(flags, values)

    short, long = pattern(3), pattern(20)
    assert short.r == pytest.approx(long.r, abs=0.05)
    assert is_clear(short, **rule) is False
    assert is_clear(long, **rule) is True


def test_insights_rows_carry_clear_and_the_threshold(tmp_db):
    body = TestClient(app).get("/api/insights").json()
    assert all("clear" in r for r in body["journal_correlations"])
    assert body["thresholds"]["correlation_significance_z"] == 1.96


def test_digest_gets_the_page_verdict_and_nothing_without_one(tmp_db):
    from app.chat import digest

    assert digest.digest_prompt() == digest.DIGEST_PROMPT
    assert _dip_then(tmp_db, 50)["verdict"] == "bouncing_back"
    assert "bouncing back" in digest.digest_prompt()
