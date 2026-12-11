"""R11-02/R11-04: night figures and the sleep score. Pure functions, synthetic nights only."""

from datetime import date, datetime, timedelta

import pytest

from app.metrics import sleep_quality as sq
from app.metrics.config import load_config

CFG = load_config()
BASE = datetime(2026, 12, 1, 23, 0)


def night(parts, start=BASE, **extra):
    """parts = [(type, minutes), ...] -> (payload, start_iso, end_iso)."""
    t, stages = start, []
    for kind, mins in parts:
        stages.append({"start": t.isoformat(), "end": (t + timedelta(minutes=mins)).isoformat(), "type": kind})
        t += timedelta(minutes=mins)
    return {"type": "STAGES", "stages": stages, **extra}, start.isoformat(), t.isoformat()


GOOD = [("AWAKE", 10), ("LIGHT", 150), ("DEEP", 80), ("REM", 100), ("LIGHT", 60), ("REM", 40), ("AWAKE", 6)]


def metrics_of(parts, **extra):
    payload, s, e = night(parts, **extra)
    return sq.night_metrics(payload, s, e, None, CFG["sleep_score"])


def test_lights_out_awake_is_latency_not_an_awakening():
    m = metrics_of(GOOD)
    assert m["latency_min"] == 10
    assert m["full_awakenings"] == 0
    assert m["waso_min"] == 0  # the final wake is not counted either


def test_full_awakenings_need_five_minutes_and_split_from_short_stages():
    m = metrics_of(
        [("AWAKE", 5), ("LIGHT", 120), ("AWAKE", 7), ("DEEP", 90), ("AWAKE", 3), ("REM", 120), ("AWAKE", 2)],
        short_awakenings=[],
    )
    assert m["full_awakenings"] == 1 and m["full_awakening_min"] == 7
    assert m["waso_min"] == 10
    assert (m["restless_count"], m["restless_min"]) == (1, 3)  # the 3-min AWAKE stage


def test_restlessness_counts_short_awakenings_and_is_none_when_not_stored():
    s0 = BASE + timedelta(hours=2)
    short = [{"start": (s0 + timedelta(minutes=i * 20)).isoformat(), "end": (s0 + timedelta(minutes=i * 20, seconds=90)).isoformat()} for i in range(3)]
    assert metrics_of(GOOD, short_awakenings=short)["restless_count"] == 3
    assert metrics_of(GOOD, short_awakenings=short)["restless_min"] == 4.5
    assert metrics_of(GOOD)["restless_count"] is None  # stored before the re-fetch: "—"
    assert metrics_of(GOOD, short_awakenings=[])["restless_count"] == 0


def test_efficiency_and_stage_shares():
    m = metrics_of(GOOD)
    assert m["in_bed_min"] == 446 and m["asleep_min"] == 430
    assert m["efficiency_pct"] == pytest.approx(430 / 446 * 100, abs=0.1)
    assert m["deep_pct"] == pytest.approx(80 / 430 * 100, abs=0.1)
    assert m["rem_pct"] == pytest.approx(140 / 430 * 100, abs=0.1)


def test_classic_or_empty_nights_have_no_metrics():
    assert sq.night_metrics({"type": "CLASSIC", "stages": []}, BASE.isoformat(), BASE.isoformat()) is None
    assert sq.night_metrics({"type": "STAGES", "stages": [{"start": BASE.isoformat(), "end": (BASE + timedelta(hours=1)).isoformat(), "type": "AWAKE"}]},
                            BASE.isoformat(), (BASE + timedelta(hours=1)).isoformat()) is None


def test_heart_rate_figures():
    payload, s, e = night(GOOD)
    hr = []
    t = BASE
    for i in range(446):
        # first 40 min of sleep restless-high, then calm 52, one dip to 48 at minute 200
        bpm = 70 if i < 50 else (48 if 200 <= i < 206 else 52)
        hr.append(((t + timedelta(minutes=i)).strftime("%Y-%m-%dT%H:%M"), bpm))
    m = sq.night_metrics(payload, s, e, hr, CFG["sleep_score"])
    assert m["sleep_hr"] is not None and 50 < m["sleep_hr"] < 56
    assert m["low5_bpm"] == 48
    assert m["low5_time"] == (BASE + timedelta(minutes=200)).strftime("%H:%M")
    # calm = asleep minutes with HR <= average + 5; the 70 bpm stretch is not calm
    assert m["sound_minutes"] < m["asleep_min"]
    assert m["time_to_sound_minutes"] is not None and m["time_to_sound_minutes"] >= 50


def test_age_group():
    today = date(2026, 12, 12)
    assert sq.age_group(None, today) == "adult"
    assert sq.age_group(date(2005, 1, 1), today) == "young_adult"
    assert sq.age_group(date(1990, 1, 1), today) == "adult"
    assert sq.age_group(date(1961, 12, 13), today) == "adult"  # turns 65 tomorrow
    assert sq.age_group(date(1961, 12, 12), today) == "older_adult"


def test_circular_median_wraps_midnight():
    assert sq.circular_median_minutes([23 * 60 + 30, 30, 23 * 60 + 50, 10, 0]) == pytest.approx(0, abs=15)


def prior(n=14, **over):
    row = {"bed_minute": 23 * 60, "restless_count": 10, "sleep_hr": 55.0, "hrv": 40.0, "sound_pct": 90.0,
           "low5_bpm": 50.0, "time_to_sound_minutes": 20, **over}
    return [dict(row, sleep_hr=row["sleep_hr"] + (i % 3) * 0.5, hrv=row["hrv"] + (i % 4), restless_count=row["restless_count"] + i % 3) for i in range(n)]


def score(parts, history=None, *, goal=None, group="adult", hrv=40.0, hr=55.0, **extra):
    m = metrics_of(parts, **extra)
    m["hrv"], m["sleep_hr"] = hrv, hr
    return sq.score_night(m, history if history is not None else prior(), goal_minutes=goal, age_group=group, cfg=CFG)


def test_good_night_scores_great_with_parts_summing_to_the_total():
    q = score(GOOD, short_awakenings=[{"start": (BASE + timedelta(hours=3)).isoformat(), "end": (BASE + timedelta(hours=3, minutes=1)).isoformat()}] * 10)
    assert q["band"] == "Great" and q["score"] >= 85
    assert [p["key"] for p in q["parts"]] == ["duration", "continuity", "restoration", "depth", "regularity"]
    assert [p["max"] for p in q["parts"]] == [35, 25, 20, 10, 10]
    got = sum(p["points"] for p in q["parts"])
    assert q["score"] == round(got)
    keys = [m["key"] for m in q["measures"]]
    assert keys == ["time_asleep", "latency", "full_awakenings", "waso", "restlessness", "sleeping_hr", "hrv", "deep_pct",
                    "rem_pct", "bedtime", "time_to_sound_sleep", "sound_pct", "lowest_hr", "efficiency"]
    assert q["age_group"] == "adult" and q["age_group_source"] == "default"


def test_short_or_stageless_nights_get_no_score():
    assert score([("AWAKE", 5), ("LIGHT", 120), ("AWAKE", 5)]) is None  # 2 h asleep
    assert sq.score_night(None, [], goal_minutes=None, age_group="adult", cfg=CFG) is None


def test_missing_parts_are_left_out_and_the_rest_rescaled():
    q = score(GOOD, history=[])  # no history: no heart parts, restlessness or regularity
    by = {p["key"]: p for p in q["parts"]}
    assert by["restoration"]["points"] is None and by["regularity"]["points"] is None
    assert q["score"] is not None
    avail = sum(p["max"] for p in q["parts"] if p["points"] is not None)
    assert q["score"] == round(sum(p["points"] for p in q["parts"] if p["points"] is not None) / avail * 100)
    assert q["bedtime_offset_minutes"] is None and q["bedtime_note"] is None


def test_duration_uses_goal_then_age_group_target():
    short = [("AWAKE", 5), ("LIGHT", 200), ("DEEP", 50), ("REM", 100), ("AWAKE", 5)]  # 350 min asleep
    d = lambda q: next(p for p in q["parts"] if p["key"] == "duration")["points"]
    assert d(score(short)) < 35  # target 7 h
    assert d(score(short, goal=330)) == 35
    assert next(m for m in score(short, goal=330)["measures"] if m["key"] == "time_asleep")["note"].endswith("(your goal)")


def test_older_adult_standards_change_the_thresholds():
    parts = [("AWAKE", 5), ("LIGHT", 150), ("AWAKE", 45), ("DEEP", 90), ("REM", 110), ("LIGHT", 60), ("AWAKE", 5)]
    adult, older = score(parts), score(parts, group="older_adult")
    waso = lambda q: next(m for m in q["measures"] if m["key"] == "waso")
    assert waso(adult)["verdict"] == "Low" and waso(older)["verdict"] == "Fair"  # 45 min: >= 41 vs < 51
    assert older["age_group"] == "older_adult"


def test_earlier_bedtime_notes_follow_the_10pm_rule():
    hist = prior(bed_minute=2 * 60)  # usual: 2 AM
    late_enough = score(GOOD, hist, )  # GOOD starts at 23:00 -> 3 h earlier than usual
    assert late_enough["bedtime_offset_minutes"] == -180 and late_enough["bedtime_note"] == "good_change"
    assert "regularity" in late_enough["most_lost"]
    payload, s, e = night(GOOD, start=datetime(2026, 12, 1, 20, 0))
    m = sq.night_metrics(payload, s, e)
    m["hrv"], m["sleep_hr"] = 40, 55
    early = sq.score_night(m, prior(bed_minute=23 * 60), goal_minutes=None, age_group="adult", cfg=CFG)
    assert early["bedtime_offset_minutes"] == -180 and early["bedtime_note"] == "before_10pm"
    steady = score(GOOD, prior(bed_minute=23 * 60 + 10))
    assert steady["bedtime_note"] is None and abs(steady["bedtime_offset_minutes"]) <= 30


def test_later_bedtime_costs_points_without_a_note():
    q = score(GOOD, prior(bed_minute=20 * 60))  # usual 8 PM, tonight 11 PM
    assert q["bedtime_offset_minutes"] == 180 and q["bedtime_note"] is None
    assert next(p for p in q["parts"] if p["key"] == "regularity")["points"] == 0


def test_most_lost_lists_at_most_two_parts_biggest_first():
    awful = [("AWAKE", 70), ("LIGHT", 150), ("AWAKE", 30), ("LIGHT", 60), ("AWAKE", 30), ("LIGHT", 60), ("AWAKE", 30), ("LIGHT", 40), ("AWAKE", 6)]
    q = score(awful)
    assert len(q["most_lost"]) == 2
    lost = {p["key"]: p["max"] - p["points"] for p in q["parts"]}
    assert lost[q["most_lost"][0]] >= lost[q["most_lost"][1]] >= 2
    assert q["band"] == "Low"


def test_usual_based_verdicts_and_values():
    q = score(GOOD, prior(), hr=70.0, hrv=10.0)
    by = {m["key"]: m for m in q["measures"]}
    assert by["sleeping_hr"]["verdict"] == "Low" and by["sleeping_hr"]["source"] == "usual" and by["sleeping_hr"]["usual"] is not None
    assert by["hrv"]["verdict"] == "Low"
    assert by["latency"]["source"] == "standard" and by["latency"]["good"] == [0, 30]
    assert by["restlessness"]["value"] is None and by["restlessness"]["verdict"] is None  # not stored
    assert by["bedtime"]["extra"] == "11:00 PM"
    assert q["measures"][-1]["part"] == "unscored"
