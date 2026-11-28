"""Loads metrics/config.yaml (FR-020/NFR-016): thresholds and weights for the
metrics layer live here, not hardcoded in the pure functions, so they can be
retuned without a code change."""

from pathlib import Path

import yaml

CONFIG_PATH = Path(__file__).parent / "config.yaml"


def load_config(path: Path = CONFIG_PATH) -> dict:
    return yaml.safe_load(path.read_text())
