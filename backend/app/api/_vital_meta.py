"""Per-vital anomaly metadata (R2-12): the direction that counts as "worse",
the z threshold, and the resulting usual range, all read from
metrics/config.yaml so the frontend never duplicates them. Shared by
/api/vitals, /api/summary and /api/insights so Today and Vitals agree."""

from app.metrics.config import load_config


def annotate_flags(flags: dict[str, dict], cfg: dict | None = None) -> dict[str, dict]:
    cfg = cfg or load_config()
    z = cfg["anomaly_flags"]["z_score_threshold"]
    directions = cfg["anomaly_flags_metrics"]
    out = {}
    for metric, flag in flags.items():
        base = flag["baseline"]
        mean, sd = base.get("mean"), base.get("stddev")
        usual = None
        if flag["status"] == "ok" and base.get("valid") and mean is not None and sd is not None:
            usual = {"low": mean - z * sd, "high": mean + z * sd}
        out[metric] = {
            **flag,
            "direction": directions.get(metric, "above"),
            "z_threshold": z,
            "usual_range": usual,
        }
    return out
