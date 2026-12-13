"""Stream CSV rows out of one or more Takeout zips, or an extracted folder (D-T1, RT-01).

Never unpacks anything and never opens a file outside the list in `mapping.TYPES`, the three
`User*` files and the profile: a member is opened only through `Export.rows`, which refuses any
name that is not one of those. Sensitive files (locations, weather, social, surveys, device events)
are not even listed.
"""

import csv
import io
import os
import re
import zipfile
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path

PHYSICAL = "Physical Activity_GoogleData"
HEALTH = "Health Fitness Data_GoogleData"
PROFILE_DIR = "User Profile_GoogleData"
PROFILE_FILE = "user_profile.csv"
# The only top-level folders of the export that are looked into at all.
TOP_DIRS = (PHYSICAL, HEALTH, PROFILE_DIR)

_HEALTH_FILE = re.compile(r"^(UserSleeps|UserSleepStages|UserExercises)_[0-9-]+\.csv$")

BACKUP_HINT = (
    "That is a FitBit Port backup, not a Takeout export. To use it, choose Restore… on the Backups card."
)


class TakeoutError(Exception):
    """The export can't be read; the message is shown to the user."""


class FormatChanged(TakeoutError):
    """A file's columns are not the ones this importer knows."""


@dataclass(frozen=True)
class Member:
    source: str  # path of the zip, or of the folder
    name: str  # member name inside the zip, or path inside the folder
    rel: str  # normalised "<top dir>/<...>"


def _rel(parts: list[str]) -> str | None:
    """`Takeout/Google Health/<Top>/<rest>` -> `<Top>/<rest>`, or None when it is not under a
    folder this importer looks into."""
    for i, p in enumerate(parts):
        if p in TOP_DIRS:
            return "/".join(parts[i:])
    return None


def _wanted(rel: str, type_folders: frozenset[str]) -> bool:
    parts = rel.split("/")
    if parts[0] == PROFILE_DIR:
        return rel == f"{PROFILE_DIR}/{PROFILE_FILE}"
    if parts[0] == HEALTH:
        return len(parts) == 2 and bool(_HEALTH_FILE.match(parts[1]))
    if parts[0] == PHYSICAL:
        return len(parts) == 3 and parts[1] in type_folders and parts[2].lower().endswith(".csv")
    return False


class Export:
    """One export, made of one or more zips and/or folders (Takeout splits big exports in parts)."""

    def __init__(self, paths: list[str], type_folders: frozenset[str]):
        if not paths:
            raise TakeoutError("Choose the .zip file (or the extracted folder) from Google Takeout.")
        self._zips: dict[str, zipfile.ZipFile] = {}
        self._members: dict[str, Member] = {}  # rel -> member (first part wins)
        self._type_folders = type_folders
        try:
            for raw in paths:
                self._add(Path(raw).expanduser())
        except BaseException:
            self.close()
            raise
        if not self._members:
            self.close()
            raise TakeoutError(
                "No Google Health data found in that file. Choose the Takeout .zip (or its extracted folder) "
                "from a Google Health export."
            )

    # -- opening the sources -------------------------------------------------------------------

    def _add(self, path: Path) -> None:
        if not path.exists():
            raise TakeoutError("That file or folder doesn't exist any more. Choose it again.")
        if path.is_dir():
            self._add_folder(path)
            return
        low = path.name.lower()
        if low.endswith((".db.gz", ".db")):
            raise TakeoutError(BACKUP_HINT)
        if not low.endswith(".zip"):
            raise TakeoutError("That isn't a Takeout export. Choose the .zip you downloaded, or the extracted folder.")
        try:
            z = zipfile.ZipFile(path)
        except (zipfile.BadZipFile, OSError) as exc:
            raise TakeoutError("That .zip can't be read (is the download complete?).") from exc
        self._zips[str(path)] = z
        for info in z.infolist():
            if info.is_dir():
                continue
            rel = _rel(info.filename.split("/"))
            if rel and _wanted(rel, self._type_folders):
                self._members.setdefault(rel, Member(str(path), info.filename, rel))

    def _add_folder(self, root: Path) -> None:
        # Walk only into the folders this importer reads; the sensitive ones are never entered.
        for dirpath, dirnames, filenames in os.walk(root):
            here = Path(dirpath)
            if here.name == PHYSICAL:
                dirnames[:] = [d for d in dirnames if d in self._type_folders]
            elif here.name in (HEALTH, PROFILE_DIR) or here.parent.name == PHYSICAL:
                dirnames[:] = []
            else:
                dirnames[:] = [d for d in dirnames if d in ("Takeout", "Google Health", *TOP_DIRS)]
            for fn in filenames:
                full = here / fn
                parts = list(full.relative_to(root).parts)
                rel = _rel(([root.name] if root.name in TOP_DIRS else []) + parts)
                if rel and _wanted(rel, self._type_folders):
                    self._members.setdefault(rel, Member(str(root), str(full), rel))

    def close(self) -> None:
        for z in self._zips.values():
            z.close()
        self._zips.clear()

    def __enter__(self):
        return self

    def __exit__(self, *exc) -> None:
        self.close()

    # -- listing and reading -------------------------------------------------------------------

    def files(self, folder: str) -> list[Member]:
        """The members of a type folder (`Steps`) in date order."""
        prefix = f"{PHYSICAL}/{folder}/"
        return sorted((m for r, m in self._members.items() if r.startswith(prefix)), key=lambda m: m.rel)

    def health_files(self, kind: str) -> list[Member]:
        """`UserSleeps`, `UserSleepStages` or `UserExercises` files in date order."""
        prefix = f"{HEALTH}/{kind}_"
        return sorted((m for r, m in self._members.items() if r.startswith(prefix)), key=lambda m: m.rel)

    def has_profile(self) -> bool:
        return f"{PROFILE_DIR}/{PROFILE_FILE}" in self._members

    def _open(self, member: Member):
        if not _wanted(member.rel, self._type_folders):  # belt and braces: never open anything else
            raise TakeoutError("Refusing to open a file the importer doesn't use.")
        if member.source in self._zips:
            return self._zips[member.source].open(member.name)
        return open(member.name, "rb")

    def rows(self, member: Member, required: tuple[str, ...]) -> Iterator[dict[str, str]]:
        """Rows of one CSV as dicts. Raises FormatChanged if a required column is missing."""
        with self._open(member) as raw:
            text = io.TextIOWrapper(raw, encoding="utf-8-sig", newline="")
            reader = csv.DictReader(text)
            header = reader.fieldnames or []
            missing = [c for c in required if c not in header]
            if missing:
                kind = member.rel.split("/")[1] if member.rel.count("/") >= 2 else member.rel.split("/")[-1]
                raise FormatChanged(
                    f"This export's format changed: the {kind} file has no column '{missing[0]}'. "
                    "This version of FitBit Port can't read it."
                )
            yield from reader

    def profile_id(self) -> str | None:
        """`encoded_fitbit_id` from the profile (the only field read), or None."""
        member = self._members.get(f"{PROFILE_DIR}/{PROFILE_FILE}")
        if member is None:
            return None
        with self._open(member) as raw:
            reader = csv.DictReader(io.TextIOWrapper(raw, encoding="utf-8-sig", newline=""))
            if "encoded_fitbit_id" not in (reader.fieldnames or []):
                return None
            for row in reader:
                value = (row.get("encoded_fitbit_id") or "").strip()
                return value or None
        return None
