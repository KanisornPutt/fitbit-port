"""Takeout reader (RT-01): zips, folders, parts, header check and the files it must never open.
Fixture: invented values with the real column headers (tests/fixtures/takeout_gh)."""

import shutil
import zipfile
from pathlib import Path

import pytest

from app.sync.takeout import job
from app.sync.takeout import mapping as m
from app.sync.takeout.reader import TOP_DIRS, Export, FormatChanged, TakeoutError

FIXTURE = Path(__file__).parent / "fixtures" / "takeout_gh"


def make_zip(dest: Path, *, only: tuple[str, ...] | None = None, skip: tuple[str, ...] = ()) -> Path:
    """Zip the fixture (or only the paths containing one of `only`)."""
    with zipfile.ZipFile(dest, "w", zipfile.ZIP_DEFLATED) as z:
        for f in sorted(FIXTURE.rglob("*")):
            if f.is_file():
                rel = f.relative_to(FIXTURE).as_posix()
                if (only is None or any(o in rel for o in only)) and not any(s in rel for s in skip):
                    z.write(f, rel)
    return dest


def open_export(*paths) -> Export:
    return Export([str(p) for p in paths], m.TYPE_FOLDERS)


def test_zip_and_folder_give_the_same_files(tmp_path):
    z = make_zip(tmp_path / "takeout.zip")
    with open_export(z) as a, open_export(FIXTURE) as b:
        for folder in ("Steps", "Heart Rate", "Daily Resting Heart Rate"):
            assert [x.rel for x in a.files(folder)] == [x.rel for x in b.files(folder)] != []
        assert [x.rel for x in a.health_files("UserSleeps")] == [x.rel for x in b.health_files("UserSleeps")] != []
        assert a.profile_id() == b.profile_id() == "TESTID01"


def test_parts_are_read_as_one_export(tmp_path):
    p1 = make_zip(tmp_path / "takeout-1-001.zip", only=("Steps", "User Profile"))
    p2 = make_zip(tmp_path / "takeout-1-002.zip", only=("Heart Rate/", "UserSleeps"))
    with open_export(p1, p2) as ex:
        assert ex.files("Steps") and ex.files("Heart Rate") and ex.health_files("UserSleeps")
        assert ex.profile_id() == "TESTID01"


def test_sensitive_files_are_never_opened(tmp_path, tmp_db, monkeypatch):
    z = make_zip(tmp_path / "takeout.zip")
    opened: list[str] = []
    real_open = zipfile.ZipFile.open

    def spy(self, name, *a, **kw):
        opened.append(name if isinstance(name, str) else name.filename)
        return real_open(self, name, *a, **kw)

    monkeypatch.setattr(zipfile.ZipFile, "open", spy)
    job.check([str(z)])  # reads the profile and every imported type
    assert opened, "nothing was read"
    forbidden = ("Location", "Social", "SURVEYS", "Weather", "Device")
    assert not [n for n in opened if any(w in n for w in forbidden)]
    assert all(n.split("/")[2] in TOP_DIRS for n in opened)


def test_folder_never_enters_sensitive_directories(tmp_path, monkeypatch):
    seen: list[str] = []
    real_walk = __import__("os").walk

    def spy(top, *a, **kw):
        for dirpath, dirnames, filenames in real_walk(top, *a, **kw):
            seen.append(dirpath)
            yield dirpath, dirnames, filenames

    monkeypatch.setattr("app.sync.takeout.reader.os.walk", spy)
    with open_export(FIXTURE):
        pass
    assert not [d for d in seen if any(w in d for w in ("Location", "Social", "SURVEYS"))]


def test_unknown_header_is_reported_as_a_format_change(tmp_path):
    root = tmp_path / "x"
    shutil.copytree(FIXTURE, root)
    steps = next((root / "Takeout/Google Health/Physical Activity_GoogleData/Steps").glob("*.csv"))
    steps.write_text(steps.read_text().replace("steps,data source", "step_count,data source", 1))
    from app.sync.takeout import plan

    with open_export(root) as ex, pytest.raises(FormatChanged, match="format changed"):
        list(plan._read_intervals(plan.Ctx(ex, None), "steps"))  # type: ignore[arg-type]


def test_backup_file_points_to_restore(tmp_path):
    f = tmp_path / "fitbit-2026-12-01.db.gz"
    f.write_bytes(b"x")
    with pytest.raises(TakeoutError, match="Restore"):
        open_export(f)


def test_not_a_takeout_file_and_missing_path(tmp_path):
    txt = tmp_path / "notes.txt"
    txt.write_text("hi")
    with pytest.raises(TakeoutError, match="isn't a Takeout"):
        open_export(txt)
    with pytest.raises(TakeoutError, match="doesn't exist"):
        open_export(tmp_path / "gone.zip")
    empty = tmp_path / "empty.zip"
    with zipfile.ZipFile(empty, "w") as z:
        z.writestr("Takeout/Other/readme.txt", "x")
    with pytest.raises(TakeoutError, match="No Google Health data"):
        open_export(empty)
    with pytest.raises(TakeoutError):
        open_export()
