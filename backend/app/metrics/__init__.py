"""Metrics layer (FR-012-020): pure functions for rolling baselines, anomaly
flags, recovery score, sleep consistency/debt, training load vs. recovery,
sedentary pattern detection, and journal correlation. Thresholds/weights are
read from config.yaml (via app.metrics.config.load_config), not hardcoded, so
they can be retuned without a code change (FR-020/NFR-016).

Every function here degrades to an explicit "not enough data yet" result
(valid=False / sufficient=False / status="insufficient_*") instead of
raising or guessing when there isn't enough history. app.metrics.service
wires these pure functions to the SQLite-backed query helpers for the API
layer; app.api.summary/vitals/insights surface the results to the dashboard.
"""
