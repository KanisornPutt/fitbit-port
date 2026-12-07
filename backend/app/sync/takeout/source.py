"""Read-only access to a Takeout export: a .zip, a folder, or a folder of .zip parts.

Nothing is ever extracted or copied: members are read into memory one at a time
(capped), so the only thing written anywhere is the database.
"""

import os
import re
import zipfile
from dataclasses import dataclass
from pathlib import Path, PurePosixPath

MAX_MEMBER_BYTES = 400 * 1024 * 1024


class SourceError(Exception):
    """Plain-words problem with the export (shown to the user)."""


@dataclass(frozen=True)
class Entry:
    key: str  # stable id: "<container>::<inner path>"
    path: str  # inner path with forward slashes
    container: int


# --- classification by name ------------------------------------------------

# prefix of the JSON file name -> data type (None = known, deliberately not imported)
_JSON_PREFIXES: dict[str, str | None] = {
    "sleep-": "sleep",
    "steps-": "steps",
    "distance-": "distance",
    "calories-": "total-calories",
    "resting_heart_rate-": "resting-heart-rate",
    "exercise-": "workouts",
    "heart_rate-": None,  # intraday heart rate: huge, the app stores daily resting HR
    "altitude-": None,
    "sedentary_minutes-": None,
    "lightly_active_minutes-": None,
    "moderately_active_minutes-": None,
    "very_active_minutes-": None,
    "time_in_heart_rate_zones-": None,
    "demographic_vo2_max-": None,
    "swim_lengths_data-": None,
    "height-": None,
    "weight-": None,
    "water-": None,
    "sleep_score": None,
    "estimated_oxygen_variation-": None,
}
_IGNORED_SUFFIXES = (".html", ".htm", ".txt", ".md", ".ds_store", ".png", ".jpg", ".pdf")
_DATE_IN_NAME = re.compile(r"\d{4}-\d{2}(-\d{2})?")


def classify(path: str) -> str | None | bool:
    """Data type for a file inside the export; None = known but not imported;
    False = unknown (reported to the user); "" = ignorable noise."""
    pure = PurePosixPath(path)
    name = pure.name.lower()
    dirs = " / ".join(p.lower() for p in pure.parts[:-1])
    if name.startswith(".") or name.endswith(_IGNORED_SUFFIXES):
        return ""
    if name.endswith(".json"):
        for prefix, kind in _JSON_PREFIXES.items():
            if name.startswith(prefix):
                return kind
        return False
    if name.endswith(".csv"):
        if "daily heart rate variability summary" in name:
            return "heart-rate-variability"
        if "daily spo2" in name or ("daily" in name and "oxygen saturation" in name):
            return "oxygen-saturation"
        if "respiratory rate summary" in name and "daily" in name:
            return "respiratory-rate"
        if "computed temperature" in name:
            return "skin-temperature"
        if name.startswith("active zone minutes") and "active zone minutes" in dirs + " " + name:
            return "active-zone-minutes"
        known_skip = ("heart rate variability details", "minute spo2", "device temperature",
                      "respiratory rate details", "daily readiness", "sleep score")
        if any(name.startswith(k) for k in known_skip):
            return None
        return False
    return False


# --- containers --------------------------------------------------------------


class ExportSource:
    def __init__(self, path: Path):
        self.root = path
        self._zips: list[zipfile.ZipFile] = []
        self._zip_by_idx: dict[int, zipfile.ZipFile] = {}
        self._names: list[str] = []
        self._dir: Path | None = None
        self.entries: list[Entry] = []
        if path.is_dir():
            self._dir = path
            self._scan_dir(path)
            for z in sorted(p for p in path.iterdir() if p.is_file() and p.suffix.lower() == ".zip"):
                self._add_zip(z)
        else:
            self._add_zip(path)

    def _scan_dir(self, root: Path) -> None:
        idx = len(self._names)
        self._names.append("")
        for dirpath, dirnames, filenames in os.walk(root, followlinks=False):
            dirnames[:] = [d for d in dirnames if not (Path(dirpath) / d).is_symlink()]
            for fn in filenames:
                full = Path(dirpath) / fn
                if full.is_symlink() or full.suffix.lower() == ".zip":
                    continue
                rel = full.relative_to(root).as_posix()
                self.entries.append(Entry(f"::{rel}", rel, idx))

    def _add_zip(self, path: Path) -> None:
        try:
            z = zipfile.ZipFile(path)
        except (zipfile.BadZipFile, OSError) as exc:
            raise SourceError(f"{path.name} is not a readable zip file.") from exc
        idx = len(self._names)
        self._zips.append(z)
        self._names.append(path.name)
        self._zip_by_idx[idx] = z
        for info in z.infolist():
            if info.is_dir():
                continue
            name = info.filename.replace("\\", "/")
            parts = PurePosixPath(name).parts
            if name.startswith("/") or ".." in parts:
                continue
            self.entries.append(Entry(f"{path.name}::{name}", name, idx))

    def read(self, entry: Entry) -> bytes:
        if entry.container in self._zip_by_idx:
            z = self._zip_by_idx[entry.container]
            info = next((i for i in z.infolist() if i.filename.replace("\\", "/") == entry.path), None)
            if info is None:
                raise SourceError(f"{entry.path} is missing from the zip.")
            if info.file_size > MAX_MEMBER_BYTES:
                raise SourceError(f"{entry.path} is too large to read ({info.file_size // 1_000_000} MB).")
            with z.open(info) as fh:
                return fh.read()
        assert self._dir is not None
        full = (self._dir / entry.path).resolve()
        if self._dir.resolve() not in full.parents:
            raise SourceError(f"{entry.path} is outside the export folder.")
        if full.stat().st_size > MAX_MEMBER_BYTES:
            raise SourceError(f"{entry.path} is too large to read.")
        return full.read_bytes()

    def close(self) -> None:
        for z in self._zips:
            z.close()
