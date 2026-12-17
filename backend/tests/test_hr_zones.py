"""Heart-rate zones 1-5 and time in zone for a workout (0.13.x RA-04, RA-05). Throwaway `tmp_db` only."""

from datetime import date, timedelta

from app.metrics import hr_zones as hz

DAY = date(2026, 6, 15)  # a fixed day: every test gives its own made-up data


def _setting(conn, key, value):
    conn.execute("INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)", (key, value))


def _vital(conn, day, metric, value):
    conn.execute("INSERT OR REPLACE INTO vitals_daily VALUES (?, ?, ?)", (day.isoformat(), metric, value))


def _minute(conn, day, hh, avg):
    conn.execute(
        "INSERT OR REPLACE INTO heart_rate_minutes VALUES (?, ?, ?, ?, 3, 0, 0, 0, NULL)",
        (f"{day.isoformat()}T{hh:02d}:00", avg, avg, avg),
    )


def _born(conn, age):
    _setting(conn, "profile_birth_date", DAY.replace(year=DAY.year - age).isoformat())


# ---------------------------------------------------------------- max heart rate


def test_the_setting_wins_over_everything(tmp_db):
    _setting(tmp_db, "profile_max_hr", "188")
    _born(tmp_db, 30)
    _minute(tmp_db, DAY, 10, 199)
    _vital(tmp_db, DAY, "heart_rate_zone_peak_max_bpm", 170)
    assert hz.max_heart_rate(tmp_db, DAY) == (188, "setting")


def test_age_estimate(tmp_db):
    _born(tmp_db, 40)
    assert hz.max_heart_rate(tmp_db, DAY) == (180, "age")  # 208 - 0.7 x 40


def test_age_estimate_is_raised_to_the_highest_minute_average_reached(tmp_db):
    _born(tmp_db, 40)
    _minute(tmp_db, DAY - timedelta(days=89), 9, 186)  # the oldest day in the window counts
    assert hz.max_heart_rate(tmp_db, DAY) == (186, "reached")


def test_a_reading_outside_the_window_or_not_higher_is_ignored(tmp_db):
    _born(tmp_db, 40)
    _minute(tmp_db, DAY - timedelta(days=90), 9, 200)  # 91 days back: outside
    _minute(tmp_db, DAY + timedelta(days=1), 9, 200)  # after the day: outside
    _minute(tmp_db, DAY, 9, 179)  # lower than the estimate
    assert hz.max_heart_rate(tmp_db, DAY) == (180, "age")


def test_the_day_itself_counts_for_reached(tmp_db):
    _born(tmp_db, 40)
    _minute(tmp_db, DAY, 23, 190)
    assert hz.max_heart_rate(tmp_db, DAY) == (190, "reached")


def test_fitbit_peak_maximum_from_the_nearest_earlier_day(tmp_db):
    _vital(tmp_db, DAY - timedelta(days=40), "heart_rate_zone_peak_max_bpm", 185)
    _vital(tmp_db, DAY - timedelta(days=3), "heart_rate_zone_peak_max_bpm", 191)
    _vital(tmp_db, DAY + timedelta(days=2), "heart_rate_zone_peak_max_bpm", 150)  # later: never used
    assert hz.max_heart_rate(tmp_db, DAY) == (191, "fitbit")


def test_reached_needs_a_birth_date(tmp_db):
    _minute(tmp_db, DAY, 9, 199)
    assert hz.max_heart_rate(tmp_db, DAY) is None  # no setting, no age, no Fitbit value


def test_no_max_at_all(tmp_db):
    assert hz.max_heart_rate(tmp_db, DAY) is None
    assert hz.estimate_max_hr(None, DAY) is None


def test_an_unreadable_setting_or_birth_date_falls_through(tmp_db):
    _setting(tmp_db, "profile_max_hr", "lots")
    _setting(tmp_db, "profile_birth_date", "not-a-date")
    _vital(tmp_db, DAY, "heart_rate_zone_peak_max_bpm", 190)
    assert hz.max_heart_rate(tmp_db, DAY) == (190, "fitbit")


# ---------------------------------------------------------------- resting heart rate


def test_resting_is_the_days_else_the_nearest_earlier_within_30_days(tmp_db):
    assert hz.resting_heart_rate(tmp_db, DAY) is None
    _vital(tmp_db, DAY - timedelta(days=31), "resting_heart_rate_bpm", 70)
    assert hz.resting_heart_rate(tmp_db, DAY) is None  # too old
    _vital(tmp_db, DAY - timedelta(days=30), "resting_heart_rate_bpm", 62)
    _vital(tmp_db, DAY - timedelta(days=5), "resting_heart_rate_bpm", 58.4)
    _vital(tmp_db, DAY + timedelta(days=1), "resting_heart_rate_bpm", 50)  # later: never used
    assert hz.resting_heart_rate(tmp_db, DAY) == (58, (DAY - timedelta(days=5)).isoformat())
    _vital(tmp_db, DAY, "resting_heart_rate_bpm", 57.0)
    assert hz.resting_heart_rate(tmp_db, DAY) == (57, DAY.isoformat())


# ---------------------------------------------------------------- bounds, zone_of


def test_bounds_follow_the_heart_rate_reserve():
    assert hz.zone_bounds(60, 190) == [[125, 138], [138, 151], [151, 164], [164, 177], [177, 190]]


def test_bounds_are_whole_bpm_and_each_zone_starts_where_the_last_ended():
    b = hz.zone_bounds(57, 187)
    assert all(isinstance(x, int) for pair in b for x in pair)
    assert all(b[i][1] == b[i + 1][0] for i in range(4))
    assert b[0][0] == round(57 + 0.5 * 130) and b[4][1] == 187


def test_no_bounds_when_max_is_not_above_resting():
    assert hz.zone_bounds(80, 80) is None
    assert hz.zone_bounds(90, 80) is None


def test_zone_of_edges():
    b = hz.zone_bounds(60, 190)
    assert hz.zone_of(124.9, b) == 0 and hz.zone_of(125, b) == 1
    assert hz.zone_of(137.9, b) == 1 and hz.zone_of(138, b) == 2
    assert hz.zone_of(176.9, b) == 4 and hz.zone_of(177, b) == 5
    assert hz.zone_of(190, b) == 5 and hz.zone_of(230, b) == 5  # above max is still zone 5
    assert hz.zone_of(0, b) == 0


# ---------------------------------------------------------------- zones_for_day


def test_zones_for_day_contract(tmp_db):
    _setting(tmp_db, "profile_max_hr", "190")
    earlier = DAY - timedelta(days=2)
    _vital(tmp_db, earlier, "resting_heart_rate_bpm", 60.0)
    assert hz.zones_for_day(tmp_db, DAY) == {
        "bounds": [[125, 138], [138, 151], [151, 164], [164, 177], [177, 190]],
        "resting": 60, "resting_date": earlier.isoformat(), "max": 190, "max_source": "setting",
    }


def test_no_zones_without_resting_or_max_or_a_sensible_pair(tmp_db):
    _setting(tmp_db, "profile_max_hr", "190")
    assert hz.zones_for_day(tmp_db, DAY) is None  # no resting
    _vital(tmp_db, DAY, "resting_heart_rate_bpm", 195)
    assert hz.zones_for_day(tmp_db, DAY) is None  # resting above max
    tmp_db.execute("DELETE FROM app_settings")
    _vital(tmp_db, DAY, "resting_heart_rate_bpm", 60)
    assert hz.zones_for_day(tmp_db, DAY) is None  # no max


# ---------------------------------------------------------------- workout_hr

B = hz.zone_bounds(60, 190)


def _rows(spec):
    """(minute, avg, min, max) with min = avg - 2 and max = avg + 3."""
    return [(t, float(a), int(a) - 2, int(a) + 3) for t, a in spec]


def test_workout_hr_counts_minutes_in_each_zone():
    rows = _rows([(600, 100), (601, 130), (602, 140), (603, 155), (604, 170), (605, 185), (606, 188)])
    out = hz.workout_hr(rows, 600, 607, B)
    assert out == {"avg": 153, "max": 191, "zone_minutes": [1, 1, 1, 1, 2], "below_minutes": 1, "coverage": 1.0}


def test_workout_hr_range_is_start_inclusive_end_exclusive():
    rows = _rows([(599, 150), (600, 150), (609, 150), (610, 150)])
    out = hz.workout_hr(rows, 600, 610, B)
    assert sum(out["zone_minutes"]) == 2 and out["coverage"] == 0.2


def test_workout_hr_with_gaps_reports_coverage():
    rows = _rows([(600, 130), (601, 130), (605, 130)])
    out = hz.workout_hr(rows, 600, 612, B)
    assert out["coverage"] == 0.25  # 3 of 12
    assert out["zone_minutes"] == [3, 0, 0, 0, 0] and out["below_minutes"] == 0


def test_workout_hr_with_no_minutes_is_none():
    assert hz.workout_hr(_rows([(500, 100)]), 600, 640, B) is None
    assert hz.workout_hr([], 600, 640, B) is None


def test_workout_hr_without_zones_still_gives_avg_max_coverage():
    out = hz.workout_hr(_rows([(600, 100), (601, 111)]), 600, 604, None)
    assert out == {"avg": 106, "max": 114, "zone_minutes": None, "below_minutes": None, "coverage": 0.5}


def test_a_zero_length_workout_does_not_divide_by_zero():
    assert hz.workout_hr(_rows([(600, 100)]), 600, 600, B) is None
