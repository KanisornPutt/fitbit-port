"""Loads metrics/config.yaml (FR-020/NFR-016): thresholds and weights for the
metrics layer live here, not hardcoded in the pure functions, so they can be
retuned without a code change."""

import copy
from functools import lru_cache
from pathlib import Path

import yaml

CONFIG_PATH = Path(__file__).parent / "config.yaml"


@lru_cache(maxsize=4)
def _parsed(path: Path, _mtime_ns: int, _size: int) -> dict:
    return yaml.safe_load(path.read_text())


def load_config(path: Path = CONFIG_PATH) -> dict:
    """The parsed file, parsed again only when it changes (parsing takes about 45 ms, and one
    page load asks many times). Each caller gets its own copy, so changing it affects no one."""
    stat = path.stat()
    return copy.deepcopy(_parsed(path, stat.st_mtime_ns, stat.st_size))
