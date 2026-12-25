"""LS-06: the faster minute maths and the cached config give the same answers as before."""

import random
from collections import defaultdict
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import pytest

from app.metrics import config, sedentary

TZ = ZoneInfo("Asia/Bangkok")


def _reference(intervals):
    """The original, slower steps_by_minute."""
    per_source = defaultdict(lambda: defaultdict(float))
    for start, end, source, count in intervals:
        span = (end - start).total_seconds()
        if span <= 0:
            per_source[source][start.strftime("%Y-%m-%dT%H:%M")] += count
            continue
        cursor = start
        while cursor < end:
            minute = cursor.replace(second=0, microsecond=0)
            stop = min(end, minute + timedelta(minutes=1))
            per_source[source][minute.strftime("%Y-%m-%dT%H:%M")] += count * ((stop - cursor).total_seconds() / span)
            cursor = stop
    merged = {}
    for minutes in per_source.values():
        for key, value in minutes.items():
            merged[key] = max(merged.get(key, 0.0), value)
    return merged


def test_steps_by_minute_matches_the_original():
    rng = random.Random(7)
    base = datetime(2026, 12, 1, 23, 0, tzinfo=TZ)
    intervals = []
    for i in range(600):
        start = base + timedelta(minutes=i, seconds=rng.choice([0, 0, 3, 59]), microseconds=rng.choice([0, 0, 500_000]))
        seconds = rng.choice([0, 30, 60, 60, 61, 119.5, 600])
        intervals.append((start, start + timedelta(seconds=seconds), rng.choice(["FITBIT", "PHONE"]), rng.choice([0, 7, 113])))
    want, got = _reference(intervals), sedentary.steps_by_minute(intervals)
    assert got.keys() == want.keys()
    assert got == pytest.approx(want)


def test_day_minute_keys():
    keys = sedentary.day_minute_keys("2026-12-26")
    start = datetime(2026, 12, 26, tzinfo=TZ)
    assert keys == [sedentary.minute_key(start + timedelta(minutes=i)) for i in range(1440)]
    assert sedentary.day_minute_keys("2026-12-26", 61)[-1] == "2026-12-26T01:00"


def test_config_copies_are_separate_and_edits_are_picked_up(tmp_path):
    path = tmp_path / "c.yaml"
    path.write_text("a: {b: 1}")
    config.load_config(path)["a"]["b"] = 99
    assert config.load_config(path) == {"a": {"b": 1}}
    path.write_text("a: {b: 22}")
    assert config.load_config(path) == {"a": {"b": 22}}
