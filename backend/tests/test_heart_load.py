"""Heart load (our own Cardio Load): the maths, the weeks, the API, the goal and the coach.
Every database here is the throwaway `tmp_db`; every number is invented."""

import json
import math
from datetime import date, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from app import retention
from app.api._queries import TZ, today_str
from app.coach_tools import get_day
from app.coach_tools.insights import _finding_text, _training_lines
from app.main import app
from app.metrics import goals as goal_metrics
from app.metrics import heart_load as hl
from app.metrics import hr_zones

RESTING, MAXHR = 60, 190  # reserve 130
AVG = 130  # x = 70 / 130 = 0.5385 for the minutes below
MINUTE = hl.minute_load(70 / 130, None)  # about 1.0646: one counted minute at AVG


def _client():
    return TestClient(app)


def _today() -> date:
    return date.fromisoformat(today_str())


def _monday(back_weeks: int = 0) -> date:
    return hl.week_start(_today()) - timedelta(weeks=back_weeks)


def _profile(conn, first: date, last: date, resting: int = RESTING, max_hr: int | None = MAXHR) -> None:
    """A resting rate on every day, and the user's own max heart rate."""
    day = first - timedelta(days=1)
    while day <= last:
        conn.execute("INSERT OR REPLACE INTO vitals_daily VALUES (?, 'resting_heart_rate_bpm', ?)", (day.isoformat(), resting))
        day += timedelta(days=1)
    if max_hr is not None:
        conn.execute("INSERT OR REPLACE INTO app_settings VALUES ('profile_max_hr', ?)", (str(max_hr),))
    conn.commit()


def _iso(day: date, minute_of_day: int) -> str:
    return datetime(day.year, day.month, day.day, tzinfo=TZ).replace(hour=minute_of_day // 60, minute=minute_of_day % 60).isoformat()


def _minutes(conn, day: date, start: int, n: int, avg: float = AVG, steps: bool = True) -> None:
    """`n` minutes of heart rate from minute-of-day `start`, with steps in all of them (or none)."""
    rows = [(f"{day.isoformat()}T{(start + i) // 60:02d}:{(start + i) % 60:02d}", int(avg) - 2, avg, int(avg) + 2, 3, int(avg * 3), 1, 50, None) for i in range(n)]
    conn.executemany("INSERT OR REPLACE INTO heart_rate_minutes VALUES (?,?,?,?,?,?,?,?,?)", rows)
    if steps and n:
        conn.execute(
            "INSERT OR REPLACE INTO steps_intervals VALUES (?, ?, 'FITBIT', ?)",
            (_iso(day, start), _iso(day, start + n), 20 * n),
        )


def _week(conn, monday: date, counted_minutes: list[int | None]) -> None:
    """One week: for each day, that many counted minutes (None = no heart-rate data that day)."""
    for i, n in enumerate(counted_minutes):
        if n is not None:
            _minutes(conn, monday + timedelta(days=i), 12 * 60, n)
    conn.commit()


# ------------------------------------------------------------------ the per-minute maths (D-C1)


@pytest.mark.parametrize(
    ("sex", "b", "k"),
    [("male", 0.64, 1.92), ("female", 0.86, 1.67), (None, 0.75, 1.8), ("other", 0.75, 1.8)],
)
def test_minute_load_uses_the_constants_of_each_sex(sex, b, k):
    x = 0.5
    assert hl.minute_load(x, sex) == pytest.approx(x * b * math.exp(k * x))


def test_the_three_curves_give_these_numbers_at_half_the_reserve():
    assert hl.minute_load(0.5, "male") == pytest.approx(0.8357, abs=1e-3)
    assert hl.minute_load(0.5, "female") == pytest.approx(0.9913, abs=1e-3)
    assert hl.minute_load(0.5, None) == pytest.approx(0.9223, abs=1e-3)


def test_higher_heart_rates_count_more_than_their_share():
    assert hl.minute_load(0.9, None) / hl.minute_load(0.45, None) > 2.5


def test_below_forty_percent_of_the_reserve_adds_nothing():
    assert hl.minute_load(0.399, None) == 0.0
    assert hl.minute_load(0.4, None) == pytest.approx(0.4 * 0.75 * math.exp(1.8 * 0.4))
    assert hl.reserve_fraction(250, 60, 190) == 1.0  # capped at the max
    assert hl.reserve_fraction(100, 190, 190) is None


def test_a_day_adds_up_its_counted_minutes_with_the_users_sex(tmp_db):
    day = _today() - timedelta(days=2)
    _profile(tmp_db, day, day)
    _minutes(tmp_db, day, 12 * 60, 10)
    tmp_db.commit()
    got = hl.day_loads(tmp_db, day, day)[day.isoformat()]
    assert got["source"] == "live" and got["minutes"] == 10
    assert got["load"] == pytest.approx(10 * MINUTE)
    tmp_db.execute("INSERT INTO app_settings VALUES ('profile_sex', 'female')")
    assert hl.day_loads(tmp_db, day, day)[day.isoformat()]["load"] == pytest.approx(10 * hl.minute_load(70 / 130, "female"))


def test_a_minute_just_under_forty_percent_does_not_count_and_forty_does(tmp_db):
    day = _today() - timedelta(days=2)
    _profile(tmp_db, day, day)
    _minutes(tmp_db, day, 12 * 60, 5, avg=111.9)  # 39.9% of 130
    _minutes(tmp_db, day, 13 * 60, 5, avg=112.0)  # 40.0%
    tmp_db.commit()
    got = hl.day_loads(tmp_db, day, day)[day.isoformat()]
    assert got["minutes"] == 5
    assert got["load"] == pytest.approx(5 * hl.minute_load(0.4, None))


# ------------------------------------------------------------------ steps or workout (D-C2)


def test_a_minute_needs_steps_within_two_minutes_or_a_workout(tmp_db):
    day = _today() - timedelta(days=2)
    _profile(tmp_db, day, day)
    # 30 high minutes from 10:00 with steps only in minute 10:10
    _minutes(tmp_db, day, 10 * 60, 30, steps=False)
    tmp_db.execute(
        "INSERT INTO steps_intervals VALUES (?, ?, 'FITBIT', 30)", (_iso(day, 10 * 60 + 10), _iso(day, 10 * 60 + 11))
    )
    tmp_db.commit()
    got = hl.day_loads(tmp_db, day, day)[day.isoformat()]
    assert got["minutes"] == 5  # 10:08 to 10:12: the minute and 2 either side
    # a workout makes the rest of its minutes count
    tmp_db.execute(
        "INSERT INTO workouts VALUES ('w1', ?, ?, ?)", (_iso(day, 10 * 60 + 20), _iso(day, 10 * 60 + 30), json.dumps({}))
    )
    tmp_db.commit()
    assert hl.day_loads(tmp_db, day, day)[day.isoformat()]["minutes"] == 15


def test_sitting_with_a_high_heart_rate_and_no_steps_is_not_load(tmp_db):
    day = _today() - timedelta(days=2)
    _profile(tmp_db, day, day)
    _minutes(tmp_db, day, 15 * 60, 40, steps=False)
    tmp_db.commit()
    got = hl.day_loads(tmp_db, day, day)[day.isoformat()]
    assert got["load"] == 0.0 and got["minutes"] == 0 and got["source"] == "live"


def test_phone_style_step_intervals_that_span_minutes_count_every_minute_they_cover(tmp_db):
    day = _today() - timedelta(days=2)
    _profile(tmp_db, day, day)
    _minutes(tmp_db, day, 9 * 60, 10, steps=False)
    tmp_db.execute("INSERT INTO steps_intervals VALUES (?, ?, 'PHONE', 100)", (_iso(day, 9 * 60), _iso(day, 9 * 60 + 10)))
    tmp_db.commit()
    assert hl.day_loads(tmp_db, day, day)[day.isoformat()]["minutes"] == 10


# ------------------------------------------------------------------ unknown, not zero


def test_a_day_without_a_resting_rate_or_a_max_is_unknown_not_zero(tmp_db):
    day = _today() - timedelta(days=2)
    _minutes(tmp_db, day, 12 * 60, 10)  # minutes, but no resting rate, no max
    tmp_db.commit()
    assert hl.day_loads(tmp_db, day, day)[day.isoformat()] == {"load": None, "minutes": 0, "source": None}
    tmp_db.execute("INSERT INTO vitals_daily VALUES (?, 'resting_heart_rate_bpm', 60)", (day.isoformat(),))
    tmp_db.commit()  # resting but still no max (no setting, no birth date, no Fitbit peak)
    assert hl.day_loads(tmp_db, day, day)[day.isoformat()]["load"] is None
    tmp_db.execute("INSERT INTO vitals_daily VALUES (?, 'heart_rate_zone_peak_max_bpm', 190)", (day.isoformat(),))
    tmp_db.commit()
    assert hl.day_loads(tmp_db, day, day)[day.isoformat()]["load"] == pytest.approx(10 * MINUTE)


def test_a_day_without_minutes_or_a_saved_value_is_unknown(tmp_db):
    day = _today() - timedelta(days=2)
    _profile(tmp_db, day, day)
    assert hl.day_loads(tmp_db, day, day)[day.isoformat()] == {"load": None, "minutes": 0, "source": None}


def test_the_day_totals_match_the_zone_helpers_even_with_a_reached_max(tmp_db):
    """The bulk resting / max answers equal hr_zones' per-day ones (age based max raised by a high minute)."""
    first = _today() - timedelta(days=20)
    tmp_db.execute("INSERT INTO app_settings VALUES ('profile_birth_date', '1990-06-01')")
    for i in range(0, 20, 3):
        tmp_db.execute("INSERT INTO vitals_daily VALUES (?, 'resting_heart_rate_bpm', ?)", ((first + timedelta(days=i)).isoformat(), 55 + i % 4))
    _minutes(tmp_db, first + timedelta(days=5), 8 * 60, 4, avg=199)  # above 208 - 0.7 x age
    _minutes(tmp_db, first + timedelta(days=12), 8 * 60, 4, avg=150)
    tmp_db.commit()
    last = _today()
    day_max = {r[0]: r[1] for r in tmp_db.execute("SELECT substr(minute, 1, 10), MAX(avg_bpm) FROM heart_rate_minutes GROUP BY 1")}
    bounds = hl._Bounds(tmp_db, first, last, day_max)
    for n in range(21):
        day = first + timedelta(days=n)
        rest = hr_zones.resting_heart_rate(tmp_db, day)
        top = hr_zones.max_heart_rate(tmp_db, day)
        assert bounds.resting(day) == (rest[0] if rest else None)
        assert bounds.max(day) == (top[0] if top else None)


# ------------------------------------------------------------------ saved values after freeing


def test_a_days_load_is_saved_before_its_minutes_are_freed(tmp_db):
    old = date(_today().year - 1, 3, 3)
    _profile(tmp_db, old, old)
    _minutes(tmp_db, old, 12 * 60, 10)
    tmp_db.commit()
    live = hl.day_loads(tmp_db, old, old)[old.isoformat()]
    assert live["source"] == "live"

    cutoff = (old + timedelta(days=10)).isoformat()
    retention.derive(tmp_db, cutoff)
    assert tmp_db.execute("SELECT load, minutes FROM heart_load_daily WHERE date = ?", (old.isoformat(),)).fetchone() == (
        pytest.approx(live["load"]), 10,
    )
    retention.delete_old(tmp_db, cutoff)
    tmp_db.commit()
    assert tmp_db.execute("SELECT COUNT(*) FROM heart_rate_minutes").fetchone()[0] == 0

    after = hl.day_loads(tmp_db, old, old)[old.isoformat()]
    assert after["source"] == "saved" and after["load"] == pytest.approx(live["load"]) and after["minutes"] == 10


def test_saving_never_writes_unknown_days_or_overwrites_a_freed_day(tmp_db):
    old = date(_today().year - 1, 3, 3)
    _minutes(tmp_db, old, 12 * 60, 10)  # no resting, no max: unknown
    tmp_db.execute("INSERT INTO heart_load_daily VALUES ('2000-01-01', 7.5, 3, 'x')")
    tmp_db.commit()
    assert hl.save_days(tmp_db, old, old + timedelta(days=3)) == 0
    # a day freed earlier (no minutes now) keeps its saved value when more days are saved
    hl.save_days(tmp_db, date(2000, 1, 1), date(2000, 1, 3))
    assert tmp_db.execute("SELECT load FROM heart_load_daily WHERE date = '2000-01-01'").fetchone()[0] == 7.5


def test_an_import_that_drops_minutes_saves_their_load_first(tmp_db):
    day = _today() - timedelta(days=400)
    _profile(tmp_db, day, day)
    _minutes(tmp_db, day, 12 * 60, 6)
    tmp_db.commit()
    retention.derive_and_drop_days(tmp_db, ["heart_rate_minutes", "steps_intervals"], [day.isoformat()])
    tmp_db.commit()
    row = tmp_db.execute("SELECT load FROM heart_load_daily WHERE date = ?", (day.isoformat(),)).fetchone()
    assert row[0] == pytest.approx(6 * MINUTE)
    assert hl.day_loads(tmp_db, day, day)[day.isoformat()]["source"] == "saved"


# ------------------------------------------------------------------ target, status, weeks (D-C5)


def test_the_target_is_the_mean_of_the_last_four_good_weeks_and_needs_three():
    assert hl.weekly_target([]) is None
    assert hl.weekly_target([(100, 7), (200, 7)]) is None  # the 2-week start: no target yet
    assert hl.weekly_target([(100, 7), (200, 7), (300, 7)]) == 200  # the 3-week start
    assert hl.weekly_target([(500, 7), (100, 7), (200, 7), (300, 7), (400, 7)]) == 250  # only the last 4
    assert hl.weekly_target([(100, 7), (999, 3), (200, 7), (300, 7)]) == 200  # a 3-day week is left out
    assert hl.weekly_target([(100, 7), (999, 3), (200, 3), (300, 7)]) is None  # then only 2 are left
    assert hl.weekly_target([(100, 4), (200, 4), (300, 4), (400, 4)]) == 250  # 4 days is enough


@pytest.mark.parametrize(
    ("pct", "status"),
    [(0, "under"), (79, "under"), (80, "maintaining"), (95, "maintaining"), (110, "maintaining"),
     (111, "building"), (150, "building"), (151, "too_much"), (400, "too_much"), (None, None)],
)
def test_every_status_band_edge(pct, status):
    assert hl.status_for(pct) == status


def test_pct_rounds_to_a_whole_number_and_needs_a_target():
    assert hl._pct(79.6, 100) == 80 and hl._pct(79.4, 100) == 79
    assert hl._pct(10, None) is None and hl._pct(10, 0) is None


def test_weeks_in_the_database_with_the_three_week_start_and_left_out_weeks(tmp_db):
    last = _monday(1)  # a finished week to judge
    _profile(tmp_db, last - timedelta(weeks=8), last + timedelta(days=6))
    full = [10] * 7
    _week(tmp_db, last - timedelta(weeks=4), full)  # W-4
    _week(tmp_db, last - timedelta(weeks=3), full)  # W-3
    _week(tmp_db, last - timedelta(weeks=2), [10, 10, 10, None, None, None, None])  # only 3 days: left out
    _week(tmp_db, last - timedelta(weeks=1), full)  # W-1
    _week(tmp_db, last, [15] * 7)  # the week judged
    got = hl.weeks_payload(tmp_db, 1, in_week_of=last)["weeks"][-1]
    # 3 good previous weeks (W-4, W-3, W-1) -> a target
    assert got["target"] == pytest.approx(70 * MINUTE, abs=0.1)
    assert got["total"] == pytest.approx(105 * MINUTE, abs=0.1)
    assert got["pct"] == 150 and got["status"] == "building"  # the 150 edge belongs to building
    assert got["partial"] is False and got["to_go"] is None and got["days_left"] == 0
    assert got["days_with_data"] == 7 and len(got["days"]) == 7 and got["days"][0]["date"] == last.isoformat()

    # one fewer good week: no target, no pct, no status
    tmp_db.execute("DELETE FROM heart_rate_minutes WHERE minute >= ? AND minute < ?", ((last - timedelta(weeks=1)).isoformat(), last.isoformat()))
    tmp_db.commit()
    again = hl.weeks_payload(tmp_db, 1, in_week_of=last)["weeks"][-1]
    assert again["target"] is None and again["pct"] is None and again["status"] is None and again["finding"] is None


def test_a_week_with_four_days_counts_and_three_does_not(tmp_db):
    last = _monday(1)
    _profile(tmp_db, last - timedelta(weeks=8), last + timedelta(days=6))
    for k in (4, 3, 2):
        _week(tmp_db, last - timedelta(weeks=k), [10] * 7)
    _week(tmp_db, last - timedelta(weeks=1), [10, 10, 10, 10, None, None, None])  # 4 days: half a week
    _week(tmp_db, last, [10] * 7)
    got = hl.weeks_payload(tmp_db, 1, in_week_of=last)["weeks"][-1]
    assert got["target"] == pytest.approx((70 * 3 + 40) / 4 * MINUTE, abs=0.1)


def test_the_current_week_is_partial_with_days_left_and_to_go(tmp_db):
    mon = _monday(0)
    _profile(tmp_db, mon - timedelta(weeks=8), mon + timedelta(days=6))
    for k in (4, 3, 2, 1):
        _week(tmp_db, mon - timedelta(weeks=k), [10] * 7)
    _minutes(tmp_db, _today(), 12 * 60, 10)
    tmp_db.commit()
    body = hl.weeks_payload(tmp_db, 8)
    assert [w["start"] for w in body["weeks"]][-1] == mon.isoformat() and len(body["weeks"]) == 8
    week = body["weeks"][-1]
    assert week["partial"] is True and week["days_left"] == 6 - _today().weekday()
    assert week["to_go"] == pytest.approx(week["target"] - week["total"], abs=0.1)
    assert week["days"][_today().weekday()]["load"] == pytest.approx(10 * MINUTE, abs=0.1)
    assert all(d["load"] is None for d in week["days"][_today().weekday() + 1 :])  # future days
    assert body["today"] == today_str() and body["recovery_normal"] == 70


# ------------------------------------------------------------------ findings (D-C8)


def _w(pct, start, days_scores=None):
    base = date.fromisoformat(start)
    return {
        "start": start, "end": (base + timedelta(days=6)).isoformat(), "pct": pct,
        "days": [{"date": (base + timedelta(days=i)).isoformat(), "load": 1} for i in range(7)],
    }


def _scores(week, values):
    """Recovery for the last days of `week` (Mon..Sun), oldest first of `values` on the last days."""
    days = [d["date"] for d in week["days"]][-len(values):]
    return dict(zip(days, values, strict=True))


LONG_AGO = date(2024, 1, 1)  # every week below is finished by today


def test_spike_needs_over_150_and_two_of_the_last_three_scores_below_normal():
    week = _w(160, "2024-01-01")
    for scores, kind in [
        ([60, 65, 80], "spike_recovery_dropping"),  # 2 of 3 below 70
        ([60, 80, 90], "high_recovering_well"),  # only 1 below: not a spike; average 76.7 >= 70
        ([50, 52, 55], "spike_recovery_dropping"),
    ]:
        got = hl._finding(week, [], _scores(week, scores), 70, _today())
        assert got["kind"] == kind and got["pct"] == 160
    spike = hl._finding(week, [], _scores(week, [60, 65, 80]), 70, _today())
    assert spike["recovery"] == [60, 65, 80]


def test_spike_at_exactly_150_is_not_a_spike():
    week = _w(150, "2024-01-01")
    got = hl._finding(week, [], _scores(week, [40, 40, 40]), 70, _today())
    assert got is None  # 150 is "building", below the spike line; and not "high, recovering well" either


def test_only_the_last_three_days_with_a_score_are_looked_at():
    week = _w(170, "2024-01-01")
    scores = _scores(week, [30, 30, 30, 30, 90, 90, 90])  # early low days don't matter
    assert hl._finding(week, [], scores, 70, _today())["kind"] == "high_recovering_well"
    gappy = {week["days"][i]["date"]: v for i, v in [(0, 90), (1, 30), (3, 50), (5, 40)]}  # no score on days 2, 4, 6
    got = hl._finding(week, [], gappy, 70, _today())
    assert got["kind"] == "spike_recovery_dropping" and got["recovery"] == [30, 50, 40]


def test_high_and_recovering_well_needs_over_110_and_an_average_at_or_above_normal():
    for pct, scores, expect in [
        (111, [70, 70, 70], "high_recovering_well"),  # an average exactly at normal counts
        (110, [80, 80, 80], None),  # 110 is still "maintaining"
        (130, [75, 60, 71], None),  # average 68.7 is under normal (and only 1 low day: no spike)
        (130, [90, 60, 71], "high_recovering_well"),  # average 73.7
    ]:
        week = _w(pct, "2024-01-01")
        got = hl._finding(week, [], _scores(week, scores), 70, _today())
        assert (got["kind"] if got else None) == expect


def test_below_usual_for_three_weeks_needs_this_week_and_the_two_before_under_80_and_a_finished_week():
    history = [_w(70, "2023-12-18"), _w(79, "2023-12-25")]
    week = _w(60, "2024-01-01")
    got = hl._finding(week, history, {}, 70, _today())
    assert got == {"kind": "below_usual_3_weeks", "pct": 60, "recovery": [], "weeks_pct": [70, 79, 60]}
    # 80 in the middle breaks the run
    assert hl._finding(week, [_w(70, "2023-12-18"), _w(80, "2023-12-25")], {}, 70, _today()) is None
    # an unknown week breaks it too
    assert hl._finding(week, [_w(None, "2023-12-18"), _w(70, "2023-12-25")], {}, 70, _today()) is None
    # a week still running counts only once finished
    running = _w(60, hl.week_start(_today()).isoformat())
    assert hl._finding(running, history, {}, 70, _today()) is None


def test_no_target_means_no_finding():
    week = _w(None, "2024-01-01")
    assert hl._finding(week, [], {week["days"][-1]["date"]: 10}, 70, _today()) is None


def test_findings_reach_the_payload_with_recovery_fields(tmp_db, monkeypatch):
    last = _monday(1)
    _profile(tmp_db, last - timedelta(weeks=8), last + timedelta(days=6))
    for k in (4, 3, 2, 1):
        _week(tmp_db, last - timedelta(weeks=k), [10] * 7)
    _week(tmp_db, last, [20] * 7)  # 200%
    scores = {(last + timedelta(days=i)).isoformat(): v for i, v in enumerate([75, 72, 70, 74, 60, 65, 68])}
    from app.metrics import service

    monkeypatch.setattr(service, "recovery_by_day", lambda conn, dates, cfg=None: {d: scores.get(d) for d in dates})
    week = hl.weeks_payload(tmp_db, 1, in_week_of=last)["weeks"][-1]
    assert week["status"] == "too_much" and week["pct"] == 200
    assert week["recovery_days"] == 7 and week["recovery_low_days"] == 3  # 60, 65, 68 (70 is not below 70)
    assert week["recovery_avg"] == pytest.approx(sum(scores.values()) / 7, abs=0.1)
    assert week["finding"] == {
        "kind": "spike_recovery_dropping", "pct": 200, "recovery": [60, 65, 68], "weeks_pct": [None, 100, 200],  # two weeks before it: no target yet
    }


# ------------------------------------------------------------------ API


def test_api_validates_weeks_and_defaults_to_eight(tmp_db):
    c = _client()
    for bad in (0, 27, -1, "x"):
        assert c.get("/api/heart-load", params={"weeks": bad}).status_code == 422
    body = c.get("/api/heart-load").json()
    assert len(body["weeks"]) == 8 and set(body) == {"today", "recovery_normal", "weeks"}
    assert len(c.get("/api/heart-load", params={"weeks": 1}).json()["weeks"]) == 1
    assert len(c.get("/api/heart-load", params={"weeks": 26}).json()["weeks"]) == 26


def test_api_week_object_has_every_contract_field(tmp_db):
    week = _client().get("/api/heart-load", params={"weeks": 2}).json()["weeks"][-1]
    assert set(week) == {
        "start", "end", "partial", "days", "total", "days_with_data", "target", "pct", "status", "to_go",
        "days_left", "recovery_avg", "recovery_low_days", "recovery_days", "finding",
    }
    assert [list(d) for d in week["days"]] == [["date", "load"]] * 7


# ------------------------------------------------------------------ workouts in /api/heart-rate/day


def test_workout_load_is_the_sum_over_its_counted_minutes(tmp_db):
    day = _today() - timedelta(days=1)
    _profile(tmp_db, day, day)
    _minutes(tmp_db, day, 18 * 60, 10, steps=False)  # 10 minutes at AVG
    _minutes(tmp_db, day, 18 * 60 + 10, 5, avg=100, steps=False)  # below the floor
    tmp_db.execute("INSERT INTO workouts VALUES ('w', ?, ?, ?)", (_iso(day, 18 * 60), _iso(day, 18 * 60 + 15), json.dumps({})))
    tmp_db.commit()
    body = _client().get("/api/heart-rate/day", params={"date": day.isoformat()}).json()
    assert body["workouts"][0]["hr"]["load"] == pytest.approx(10 * MINUTE, abs=0.1)


def test_workout_load_is_null_without_a_max_heart_rate(tmp_db):
    day = _today() - timedelta(days=1)
    _minutes(tmp_db, day, 18 * 60, 10, steps=False)
    tmp_db.execute("INSERT INTO workouts VALUES ('w', ?, ?, ?)", (_iso(day, 18 * 60), _iso(day, 18 * 60 + 10), json.dumps({})))
    tmp_db.commit()
    body = _client().get("/api/heart-rate/day", params={"date": day.isoformat()}).json()
    assert body["workouts"][0]["hr"]["load"] is None


# ------------------------------------------------------------------ profile sex


def test_profile_sex_is_saved_cleared_and_validated_and_changes_only_when_sent(tmp_db):
    c = _client()
    assert c.get("/api/profile").json()["sex"] is None
    assert c.put("/api/profile", json={"sex": "female"}).json()["sex"] == "female"
    assert c.put("/api/profile", json={"birth_date": "1990-01-01"}).json()["sex"] == "female"  # not in the body: kept
    assert c.put("/api/profile", json={"max_hr": 190}).json()["sex"] == "female"
    assert c.put("/api/profile", json={"sex": "male"}).json()["sex"] == "male"
    assert c.put("/api/profile", json={"sex": "robot"}).status_code == 422
    assert c.put("/api/profile", json={"sex": None}).json()["sex"] is None
    assert tmp_db.execute("SELECT 1 FROM app_settings WHERE key = 'profile_sex'").fetchone() is None
    # birth date behaviour is unchanged: left out clears it, as before
    c.put("/api/profile", json={"birth_date": "1990-01-01"})
    assert c.put("/api/profile", json={"sex": "male"}).json()["birth_date"] is None


# ------------------------------------------------------------------ goal


def test_goal_that_follows_the_target_is_stored_without_a_number(tmp_db):
    c = _client()
    mon = _monday(0)
    _profile(tmp_db, mon - timedelta(weeks=8), mon + timedelta(days=6))
    for k in (4, 3, 2, 1):
        _week(tmp_db, mon - timedelta(weeks=k), [10] * 7)
    r = c.post("/api/goals", json={"metric": "heart_load", "follow_target": True})
    assert r.status_code == 200, r.text
    goal = r.json()
    assert tmp_db.execute("SELECT target FROM goals WHERE id = ?", (goal["id"],)).fetchone() == (None,)
    assert goal["follow_target"] is True and goal["kind"] == "weekly_total" and goal["period"] == "week"
    assert goal["effective_target"] == pytest.approx(70 * MINUTE, abs=0.1)
    assert goal["target"] == goal["effective_target"]
    assert len(goal["past_weeks"]) == 8 and goal["past_weeks"][-1]["met"] is True  # 7 days at the usual
    assert len(goal["daily"]) == 7

    listed = c.get("/api/goals").json()["goals"]
    assert listed[0]["follow_target"] is True and listed[0]["effective_target"] == goal["effective_target"]

    # a number turns the following off, follow_target turns it on again
    fixed = c.patch(f"/api/goals/{goal['id']}", json={"target": 400}).json()
    assert fixed["follow_target"] is False and fixed["target"] == 400 and fixed["effective_target"] == 400
    assert tmp_db.execute("SELECT target FROM goals WHERE id = ?", (goal["id"],)).fetchone() == (400,)
    follow = c.patch(f"/api/goals/{goal['id']}", json={"follow_target": True}).json()
    assert follow["follow_target"] is True
    assert tmp_db.execute("SELECT target FROM goals WHERE id = ?", (goal["id"],)).fetchone() == (None,)
    # nothing in the body: nothing changes
    assert c.patch(f"/api/goals/{goal['id']}", json={}).json()["follow_target"] is True


def test_goal_with_a_number_and_the_refused_combinations(tmp_db):
    c = _client()
    r = c.post("/api/goals", json={"metric": "heart_load", "target": 500})
    assert r.status_code == 200 and r.json()["follow_target"] is False and r.json()["target"] == 500
    assert r.json()["effective_target"] == 500
    gid = r.json()["id"]
    assert c.post("/api/goals", json={"metric": "heart_load", "follow_target": True}).status_code == 400  # one per kind
    assert c.patch(f"/api/goals/{gid}", json={"follow_target": True, "target": 300}).status_code == 400
    assert c.patch(f"/api/goals/{gid}", json={"days_per_week": 3}).status_code == 400
    assert c.patch(f"/api/goals/{gid}", json={"follow_target": False}).json()["target"] == 500  # a number stays a number
    c.patch(f"/api/goals/{gid}", json={"follow_target": True})
    assert c.patch(f"/api/goals/{gid}", json={"follow_target": False}).status_code == 400  # no number to fall back on
    assert tmp_db.execute("SELECT target FROM goals WHERE id = ?", (gid,)).fetchone() == (None,)
    # other metrics can't follow, and still need a number
    assert c.post("/api/goals", json={"metric": "steps", "follow_target": True}).status_code == 400
    assert c.post("/api/goals", json={"metric": "steps"}).status_code == 422
    assert c.post("/api/goals", json={"metric": "heart_load", "target": 0}).status_code == 400
    assert c.post("/api/goals", json={"metric": "heart_load", "target": 500, "days_per_week": 3}).status_code == 400
    steps = c.post("/api/goals", json={"metric": "steps", "target": 8000}).json()
    assert c.patch(f"/api/goals/{steps['id']}", json={"follow_target": True}).status_code == 400


def test_a_following_goal_without_a_target_yet_has_no_progress(tmp_db):
    goal = _client().post("/api/goals", json={"metric": "heart_load", "follow_target": True}).json()
    assert goal["follow_target"] is True and goal["effective_target"] is None and goal["target"] is None
    assert goal["current"] is None and goal["progress"] is None and goal["met"] is None


def test_goal_series_for_heart_load_returns_daily_loads(tmp_db):
    day = _today() - timedelta(days=1)
    _profile(tmp_db, day, day)
    _minutes(tmp_db, day, 12 * 60, 10)
    tmp_db.commit()
    body = _client().get("/api/goals/series", params={"metric": "heart_load", "days": 7}).json()
    assert body["points"] == [{"date": day.isoformat(), "value": pytest.approx(10 * MINUTE, abs=0.1)}]


def test_the_coach_set_goal_for_heart_load_takes_a_number(tmp_db):
    from app.coach_tools import set_goal

    out = set_goal("heart_load", 450)
    assert out["action"] == "created" and out["after"]["target"] == 450
    assert set_goal("heart_load", 450)["action"] == "unchanged"
    assert set_goal("heart_load", 500)["after"]["target"] == 500
    goal_metrics.update_goal(tmp_db, out["after"]["id"], follow_target=True)
    assert set_goal("heart_load", 450)["action"] == "updated"  # following -> a number is a change


# ------------------------------------------------------------------ insights + coach


def test_insights_training_load_is_the_eight_weeks(tmp_db):
    body = _client().get("/api/insights").json()
    assert list(body["training_load"]) == ["weeks"]
    assert [w["start"] for w in body["training_load"]["weeks"]] == [w["start"] for w in _client().get("/api/heart-load").json()["weeks"]]
    assert "training_lookback_days" not in body["thresholds"]


def test_load_metric_is_gone_from_the_config():
    from app.metrics.config import load_config

    assert "training_load" not in load_config()


def test_get_day_has_the_heart_load_block(tmp_db):
    mon = _monday(0)
    day = _today()
    _profile(tmp_db, mon - timedelta(weeks=8), mon + timedelta(days=6))
    for k in (4, 3, 2, 1):
        _week(tmp_db, mon - timedelta(weeks=k), [10] * 7)
    _minutes(tmp_db, day, 12 * 60, 10)
    tmp_db.commit()
    block = get_day("today")["heart_load"]
    assert set(block) == {"day", "week_total", "week_target", "week_pct", "week_status"}
    assert block["day"] == pytest.approx(10 * MINUTE, abs=0.1)
    assert block["week_total"] == pytest.approx(10 * MINUTE, abs=0.1)
    assert block["week_target"] == pytest.approx(70 * MINUTE, abs=0.1)
    assert block["week_pct"] == hl._pct(10 * MINUTE, 70 * MINUTE) and block["week_status"] == "under"


def test_get_day_heart_load_is_null_without_data_and_works_for_a_past_week(tmp_db):
    block = get_day("today")["heart_load"]
    assert block == {"day": None, "week_total": None, "week_target": None, "week_pct": None, "week_status": None}
    past = _monday(3) + timedelta(days=2)
    _profile(tmp_db, past - timedelta(weeks=8), past)
    for k in (4, 3, 2, 1):
        _week(tmp_db, _monday(3) - timedelta(weeks=k), [10] * 7)
    _minutes(tmp_db, past, 12 * 60, 20)
    tmp_db.commit()
    got = get_day(past.isoformat())["heart_load"]
    assert got["day"] == pytest.approx(20 * MINUTE, abs=0.1) and got["week_target"] == pytest.approx(70 * MINUTE, abs=0.1)


def test_the_coach_insights_text_reads_the_findings(tmp_db):
    from app.coach_tools.insights import get_insights

    text = get_insights()["summary"]
    assert "Heart load: no usual week yet" in text
    spike = {"kind": "spike_recovery_dropping", "pct": 180, "recovery": [55, 60, 66], "weeks_pct": [100, 110, 180]}
    assert "Load spike with recovery dropping: 180%" in _finding_text(spike, 70)
    assert "risk" in _finding_text(spike, 70) and "injury" not in _finding_text(spike, 70).lower()
    assert "recovering well" in _finding_text({**spike, "kind": "high_recovering_well"}, 70)
    assert "3 weeks in a row (60%, 70%, 75%)" in _finding_text(
        {"kind": "below_usual_3_weeks", "pct": 75, "recovery": [], "weeks_pct": [60, 70, 75]}, 70
    )
    week = {"start": "2026-01-05", "total": 300.0, "target": 250.0, "pct": 120, "status": "building", "days_left": 2, "finding": None}
    lines = _training_lines({"weeks": [{**week, "pct": 90, "status": "maintaining"}, week]})
    assert "300 of a usual 250 (120%)" in lines[0] and "building fitness" in lines[0]


def test_the_playbook_explains_heart_load():
    from pathlib import Path

    import app.coach_tools as tools

    text = (Path(tools.__file__).parent / "playbook.md").read_text()
    assert "Heart load" in text and "not Google's Cardio Load" in text and "trend over weeks" in text


# ------------------------------------------------------------------ wipe


def test_wipe_clears_the_saved_loads_and_the_sex(tmp_db):
    from app import wipe

    assert "heart_load_daily" in wipe.PERSON_TABLES and "profile_sex" in wipe.PERSON_SETTING_KEYS
    tmp_db.execute("INSERT INTO heart_load_daily VALUES ('2025-01-01', 5, 2, 'x')")
    tmp_db.execute("INSERT INTO app_settings VALUES ('profile_sex', 'male')")
    tmp_db.commit()
    wipe.clear_data(tmp_db)
    assert tmp_db.execute("SELECT COUNT(*) FROM heart_load_daily").fetchone()[0] == 0
    assert tmp_db.execute("SELECT COUNT(*) FROM app_settings WHERE key = 'profile_sex'").fetchone()[0] == 0


# ------------------------------------------------------------------ demo


def test_the_demo_seed_shows_all_four_statuses_and_a_spike_with_dropping_recovery(tmp_path, monkeypatch):
    import subprocess
    import sys
    from pathlib import Path

    from app.db import session as db_session

    backend = Path(__file__).resolve().parents[1]
    out = tmp_path / "demo.db"
    subprocess.run(
        [sys.executable, str(backend / "scripts" / "seed_demo.py"), "--out", str(out)],
        check=True, cwd=backend, capture_output=True,
    )
    monkeypatch.setattr(db_session, "DB_PATH", out)
    with db_session.get_connection() as conn:
        weeks = hl.weeks_payload(conn, 8)["weeks"]
    statuses = [w["status"] for w in weeks]
    assert set(statuses) >= {"under", "maintaining", "building", "too_much"}, statuses
    spikes = [w for w in weeks if w["finding"] and w["finding"]["kind"] == "spike_recovery_dropping"]
    assert spikes, [w["finding"] for w in weeks]
