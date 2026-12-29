"""Vitals trends page backing endpoint (FR-024): 7/28-day lines for HRV, RHR,
SpO2, breathing rate, and skin temperature. Anomaly flags are a later phase."""

from fastapi import APIRouter, Query

from app import rhythm
from app.api._queries import hrv_quality, metric_summary
from app.api._vital_meta import annotate_flags
from app.db.session import get_connection
from app.api._queries import cutoff_str, today_str
from app.metrics.early_warning import compute_early_warning, early_warning_by_day
from app.metrics.service import compute_anomaly_flags, compute_hrv_trend

router = APIRouter(prefix="/api", tags=["vitals"])

VITALS_METRICS = [
    "heart_rate_variability_ms",
    "resting_heart_rate_bpm",
    "oxygen_saturation_avg_pct",
    "respiratory_rate_breaths_per_min",
    "skin_temp_nightly_celsius",
]


@router.get("/vitals")
def get_vitals(days: int = Query(28, ge=1, le=365)) -> dict:
    with get_connection() as conn:
        metrics = {metric: metric_summary(conn, metric, days) for metric in VITALS_METRICS}
        anomaly_flags = annotate_flags(compute_anomaly_flags(conn))
        hrv_trend = compute_hrv_trend(conn, days)
        hrv_q = hrv_quality(conn)
        # 0.12.2 REW-02: the early-warning signal now, and each night in range it was on.
        early_warning = compute_early_warning(conn)
        rhythm_alerts = rhythm.alerts(conn)
        early_warning_days = early_warning_by_day(conn, cutoff_str(days), today_str())
    return {
        "days": days,
        "metrics": metrics,
        "anomaly_flags": anomaly_flags,
        "hrv_trend": hrv_trend,
        "hrv_quality": hrv_q,
        "early_warning": early_warning,
        "early_warning_days": early_warning_days,
        # RR-04: every irregular-rhythm alert, and whether Google has them on (None = not known).
        "rhythm": {"alerts": rhythm_alerts, "status": rhythm.status()},
    }
