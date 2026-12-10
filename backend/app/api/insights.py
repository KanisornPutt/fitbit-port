"""Insights page backing endpoint (FR-026): journal-vs-metric correlations,
plus the same recovery/anomaly/training-load/sedentary derived metrics shown
elsewhere, gathered in one place (this data also feeds the coach, FR-031)."""

from fastapi import APIRouter

from app.api._vital_meta import annotate_flags
from app.db.session import get_connection
from app.metrics.config import load_config
from app.metrics.service import compute_insights

router = APIRouter(prefix="/api", tags=["insights"])


@router.get("/insights")
def get_insights() -> dict:
    with get_connection() as conn:
        cfg = load_config()
        result = compute_insights(conn, cfg)
    result["anomaly_flags"] = annotate_flags(result["anomaly_flags"], cfg)
    # Thresholds the page explains itself with (R2-13), from config.yaml.
    result["thresholds"] = {
        "correlation_min_entries": cfg["journal_correlation"]["min_sample_size"],
        "correlation_min_per_group": cfg["journal_correlation"]["min_per_group"],
        "correlation_significance_z": cfg["journal_correlation"]["significance_z"],
        "sedentary_min_streak_days": cfg["sedentary"]["min_consecutive_days"],
        # Same lookback compute_training_load uses.
        "training_lookback_days": max(cfg["training_load"]["min_days"], 14),
    }
    return result
