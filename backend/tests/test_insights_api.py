import json
from datetime import datetime, timedelta

from fastapi.testclient import TestClient

from app.api._queries import TZ
from app.main import app


def _insert_vital(conn, metric: str, date_str: str, value: float) -> None:
    conn.execute(
        "INSERT INTO vitals_daily (date, metric, value) VALUES (?, ?, ?)",
        (date_str, metric, value),
    )


def _insert_journal(conn, date_str: str, **fields) -> None:
    entry = {
        "date": date_str,
        "caffeine": False,
        "alcohol": False,
        "late_meal": False,
        "stress": False,
        "gym": False,
        "note": "",
        "felt_rating": 3,
        **fields,
    }
    conn.execute(
        "INSERT INTO journal (date, entry_json) VALUES (?, ?)",
        (date_str, json.dumps(entry)),
    )


def test_insights_reports_not_enough_data_with_no_history(tmp_db):
    response = TestClient(app).get("/api/insights")

    assert response.status_code == 200
    body = response.json()

    assert body["recovery"]["status"] == "insufficient_data"
    assert body["recovery"]["score"] is None

    for metric_result in body["anomaly_flags"].values():
        assert metric_result["status"] == "insufficient_baseline"
        assert metric_result["flagged"] is False

    weeks = body["training_load"]["weeks"]
    assert len(weeks) == 8 and weeks[-1]["partial"] is True
    assert all(w["target"] is None and w["status"] is None and w["finding"] is None for w in weeks)

    for correlation in body["journal_correlations"]:
        assert correlation["sufficient"] is False
        assert correlation["r"] is None


def test_insights_journal_correlations_stay_insufficient_with_only_two_entries(tmp_db):
    # Mirrors the real journal's current state (FR-018): ~2 days of entries
    # should never surface a correlation, only honestly report low n.
    today = datetime.now(TZ).date()
    _insert_journal(tmp_db, (today - timedelta(days=2)).isoformat(), alcohol=True)
    _insert_journal(tmp_db, (today - timedelta(days=1)).isoformat(), alcohol=False)
    tmp_db.commit()

    response = TestClient(app).get("/api/insights")

    assert response.status_code == 200
    body = response.json()
    for correlation in body["journal_correlations"]:
        assert correlation["sufficient"] is False
        assert correlation["n"] <= 2


def test_insights_recovery_valid_once_enough_vitals_history(tmp_db):
    today = datetime.now(TZ).date()
    for i in range(10):
        day = (today - timedelta(days=9 - i)).isoformat()
        _insert_vital(tmp_db, "heart_rate_variability_ms", day, 40 + i)
        _insert_vital(tmp_db, "resting_heart_rate_bpm", day, 60 - i * 0.5)
    tmp_db.commit()

    response = TestClient(app).get("/api/insights")

    assert response.status_code == 200
    body = response.json()
    assert body["recovery"]["valid"] is True
    assert body["recovery"]["status"] == "ok"
    assert body["recovery"]["score"] is not None
    # sleep has no history yet, so that subscore should still be missing
    assert body["recovery"]["subscores"]["sleep"] is None


def test_insights_anomaly_flags_rhr_after_sustained_rise(tmp_db):
    today = datetime.now(TZ).date()
    # Baseline history sits entirely before the 14-night anomaly lookback
    # window, so the later spike nights can't pull the baseline toward them.
    baseline_values = [55.0, 56.0, 54.0, 55.0, 56.0, 54.0, 55.0]
    for i, value in enumerate(baseline_values):
        day = (today - timedelta(days=20 - i)).isoformat()
        _insert_vital(tmp_db, "resting_heart_rate_bpm", day, value)
    # last two nights spike well above baseline + 2 stddev
    _insert_vital(tmp_db, "resting_heart_rate_bpm", (today - timedelta(days=1)).isoformat(), 70.0)
    _insert_vital(tmp_db, "resting_heart_rate_bpm", today.isoformat(), 71.0)
    tmp_db.commit()

    response = TestClient(app).get("/api/insights")

    assert response.status_code == 200
    rhr_result = response.json()["anomaly_flags"]["resting_heart_rate_bpm"]
    assert rhr_result["status"] == "ok"
    assert rhr_result["flagged"] is True
    assert rhr_result["consecutive_count"] >= 2


def test_insights_returns_thresholds_from_config(tmp_db, monkeypatch):
    from app.api import insights as insights_api
    from app.metrics.config import load_config

    body = TestClient(app).get("/api/insights").json()
    assert body["thresholds"] == {
        "correlation_min_entries": 14,
        "correlation_min_per_group": 5,
        "correlation_significance_z": 1.96,
        "sedentary_min_streak_days": 3,
    }

    cfg = load_config()
    cfg["journal_correlation"]["min_sample_size"] = 21
    cfg["sedentary"]["min_consecutive_days"] = 5
    monkeypatch.setattr(insights_api, "load_config", lambda: cfg)
    body = TestClient(app).get("/api/insights").json()
    assert body["thresholds"] == {
        "correlation_min_entries": 21,
        "correlation_min_per_group": 5,
        "correlation_significance_z": 1.96,
        "sedentary_min_streak_days": 5,
    }
