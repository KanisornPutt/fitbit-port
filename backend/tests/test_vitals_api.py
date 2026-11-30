from datetime import datetime, timedelta

from fastapi.testclient import TestClient

from app.api._queries import TZ
from app.main import app


def _insert_vital(tmp_db, metric: str, date_str: str, value: float) -> None:
    tmp_db.execute(
        "INSERT INTO vitals_daily (date, metric, value) VALUES (?, ?, ?)",
        (date_str, metric, value),
    )


def test_vitals_returns_points_and_rolling_averages(tmp_db):
    today = datetime.now(TZ).date()
    for i, value in enumerate([40, 42, 44, 46, 48, 50, 52]):  # last 7 days, oldest first
        day = (today - timedelta(days=6 - i)).isoformat()
        _insert_vital(tmp_db, "heart_rate_variability_ms", day, value)
    tmp_db.commit()

    response = TestClient(app).get("/api/vitals")

    assert response.status_code == 200
    body = response.json()
    hrv = body["metrics"]["heart_rate_variability_ms"]
    assert len(hrv["points"]) == 7
    assert hrv["latest"] == 52
    assert hrv["avg_7d"] == sum([40, 42, 44, 46, 48, 50, 52]) / 7


def test_vitals_days_param_limits_points_but_not_avg28(tmp_db):
    today = datetime.now(TZ).date()
    for i in range(10):
        day = (today - timedelta(days=9 - i)).isoformat()
        _insert_vital(tmp_db, "resting_heart_rate_bpm", day, 60 + i)
    tmp_db.commit()

    response = TestClient(app).get("/api/vitals", params={"days": 3})

    body = response.json()
    rhr = body["metrics"]["resting_heart_rate_bpm"]
    assert len(rhr["points"]) == 3
    assert rhr["avg_28d"] == sum(60 + i for i in range(10)) / 10


def test_vitals_handles_no_data(tmp_db):
    response = TestClient(app).get("/api/vitals")

    assert response.status_code == 200
    body = response.json()
    for metric_data in body["metrics"].values():
        assert metric_data["points"] == []
        assert metric_data["latest"] is None
    # No history at all, so every anomaly flag (FR-024) should honestly
    # report insufficient data rather than guessing.
    for flag in body["anomaly_flags"].values():
        assert flag["status"] == "insufficient_baseline"
        assert flag["flagged"] is False


def test_vitals_anomaly_flags_cover_the_vitals_metrics(tmp_db):
    response = TestClient(app).get("/api/vitals")

    assert response.status_code == 200
    body = response.json()
    assert set(body["anomaly_flags"].keys()) == {
        "resting_heart_rate_bpm",
        "heart_rate_variability_ms",
        "oxygen_saturation_avg_pct",
        "respiratory_rate_breaths_per_min",
        "skin_temp_nightly_celsius",
    }


def test_vitals_flags_carry_direction_z_threshold_and_usual_range_from_config(tmp_db):
    today = datetime.now(TZ).date()
    for i in range(20):
        _insert_vital(tmp_db, "resting_heart_rate_bpm", (today - timedelta(days=25 - i)).isoformat(), 55 + (i % 3))
    tmp_db.commit()

    flags = TestClient(app).get("/api/vitals").json()["anomaly_flags"]

    rhr = flags["resting_heart_rate_bpm"]
    assert rhr["direction"] == "above"
    assert flags["heart_rate_variability_ms"]["direction"] == "below"
    assert rhr["z_threshold"] == 2.0
    base = rhr["baseline"]
    assert rhr["usual_range"]["low"] == base["mean"] - 2.0 * base["stddev"]
    assert rhr["usual_range"]["high"] == base["mean"] + 2.0 * base["stddev"]
    # No history: no usual range yet.
    assert flags["heart_rate_variability_ms"]["usual_range"] is None
