"""Resource builders and prompt text (R4-05, R4-06). Temp DB only."""

import json
from datetime import timedelta

from app.api._queries import today_str
from app.coach_tools import prompts, resources
from app.coach_tools.reads import _today
from tests.test_coach_tools_reads import _day, _typical_day


def _set_goal(conn, metric: str, target: float) -> None:
    conn.execute("INSERT INTO goals (metric, target, created_at) VALUES (?, ?, ?)", (metric, target, f"{_day(40)}T00:00:00+07:00"))
    conn.commit()


def test_hm_formats_minutes():
    assert resources.hm(435) == "7h 15m"
    assert resources.hm(425) == "7h 05m"
    assert resources.hm(None) is None


def test_profile_on_empty_db_is_valid_and_small(tmp_db):
    text = resources.profile_me()
    profile = json.loads(text)

    assert profile["goals"] == []
    assert profile["sleep_target"] is None
    assert set(profile["usual_ranges"]) == {"rhr", "hrv", "spo2", "breathing_rate", "skin_temp"}
    assert all(v is None for v in profile["usual_ranges"].values())
    assert "calm" in profile["journal"]["feelings"]["pleasant"]
    assert "work" in profile["journal"]["factors"]
    assert "gym" in profile["journal"]["habits"]
    assert profile["journal"]["mood_scale"]["5"] == "Pleasant"
    assert len(text.encode()) < 1500


def test_profile_with_goals_and_usual_ranges(tmp_db):
    _typical_day(tmp_db, _day(0))
    _set_goal(tmp_db, "steps", 8000)
    _set_goal(tmp_db, "sleep_minutes_per_night", 435)

    profile = json.loads(resources.profile_me())

    assert [g["metric"] for g in profile["goals"]] == ["steps"]
    assert profile["goals"][0]["target"] == 8000 and profile["goals"][0]["period"] == "day"
    assert profile["sleep_target"] == "7h 15m"
    low, high = profile["usual_ranges"]["rhr"]
    assert low < 56.0 < high


def test_summary_week_one_line_per_day_with_missing_wording(tmp_db):
    text = resources.summary_week()
    lines = text.splitlines()

    assert len(lines) == 1 + 7
    assert lines[1].startswith((_today() - timedelta(days=6)).isoformat())
    assert lines[-1].startswith(today_str())
    assert "not synced yet" in lines[-1]
    assert "not recorded" in lines[1]
    assert "mood not logged" in lines[1]
    assert " 0" not in text.replace("0m", "").replace("2026-", "")  # never a made-up zero
    assert "diagnosis" in lines[0]


def test_summary_week_with_data_is_compact(tmp_db):
    _typical_day(tmp_db, _day(1))

    text = resources.summary_week()
    yesterday = next(line for line in text.splitlines() if line.startswith(_day(1)))

    assert "sleep 7h 05m" in yesterday
    assert "steps 9,123" in yesterday
    assert "mood Mildly pleasant" in yesterday
    assert len(text.encode()) < 1500


def test_prompts_name_tools_and_carry_boundary():
    morning = prompts.morning_checkin()
    evening = prompts.evening_reflection()
    weekly = prompts.weekly_review()

    # Last night's sleep is filed under the wake-up day, i.e. today.
    assert 'get_day("today")' in morning and "get_goals" in morning
    assert 'get_day("yesterday")' not in morning
    assert "last_synced" in morning
    assert 'get_day("today")' in evening and "log_journal" in evening
    assert "confirmation" in evening and "WAIT" in evening
    assert "summary://week" in weekly and "get_metric_trend" in weekly and "get_goals" in weekly
    for name in ("sleep", "recovery", "rhr", "hrv"):
        assert f'"{name}"' in weekly
    for text in (morning, evening, weekly):
        assert "at most 4 tool calls" in text
        assert "worth paying attention to" in text and "never a diagnosis" in text
        assert "doctor" in text and "AFib" in text
        assert "Never invent a figure" in text and "not synced yet" in text
        assert "7h 15m" in text and "one concrete suggestion" in text


def test_weekly_review_weeks_ago_changes_window():
    past = prompts.weekly_review(2)

    assert "days=28" in past
    assert "2 week(s) ago" in past
    assert "summary://week resource covers only the most recent" in past


def test_weekly_review_covers_tries_without_scolding():
    from app.coach_tools.prompts import weekly_review

    for weeks_ago in (0, 2):
        text = weekly_review(weeks_ago)
        assert "get_coach_notes" in text and '"try"' in text
        assert "isn't enough" in text and "never scold" in text
        assert "at most 4 tool calls" in text
