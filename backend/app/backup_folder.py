"""Choosing where backups are saved (R8-08): validation, moving existing backups, native pickers.

The chosen folder lives in the `backup_dir` app setting (absent = default `settings.backup_dir`).
Backups left behind when the user chooses "leave them" are remembered in `backup_dir_previous`.
"""

import logging
import os
import shutil
import subprocess
import sys
from pathlib import Path

from app import app_settings, backup
from app.config import settings
from app.db import session as db_session

logger = logging.getLogger(__name__)

REPO_ROOT = Path(__file__).resolve().parents[2]
PICK_TIMEOUT_SECONDS = 300
_CLOUD_WORDS = ("dropbox", "google drive", "googledrive", "onedrive", "icloud", "mobile documents", "nextcloud", "pcloud")


class FolderError(Exception):
    """A folder can't be used / moved; the message is shown to the user."""


class PickerUnavailable(Exception):
    """No native picker on this machine."""


def _inside(path: Path, parent: Path) -> bool:
    return path == parent or parent in path.parents


def _cloud_warning(path: Path) -> str | None:
    for part in path.parts:
        low = part.lower()
        if any(w in low for w in _CLOUD_WORDS) or low == "mega" or low.startswith("mega "):
            return (
                "This looks like a cloud-synced folder. Backups hold your encrypted Google sign-in, "
                "so it's safer on a local or external drive. You can still choose it."
            )
    return None


def validate_folder(raw: str, *, allow_repo: bool = False) -> dict:
    """Check a folder without changing any setting. May create the folder (and parents)."""
    text = (raw or "").strip()
    if not text:
        return {"ok": False, "error": "Enter a folder path."}
    path = Path(text).expanduser()
    if not path.is_absolute():
        return {"ok": False, "error": "Use a full path, starting with / (or ~)."}
    path = path.resolve()
    if path.exists() and not path.is_dir():
        return {"ok": False, "path": str(path), "error": "That is a file, not a folder."}
    if not allow_repo:
        if _inside(path, REPO_ROOT):
            return {"ok": False, "path": str(path), "error": "Choose a folder outside the app's own folder."}
        if _inside(path, db_session.DB_PATH.resolve().parent):
            return {"ok": False, "path": str(path), "error": "Choose a folder other than the one holding the live database."}
    try:
        path.mkdir(parents=True, exist_ok=True)
        probe = path / f".fitbit-port-write-test-{os.getpid()}"
        probe.write_bytes(b"ok")
        probe.unlink()
    except OSError as exc:
        return {"ok": False, "path": str(path), "error": f"Can't write to that folder ({exc.strerror or exc})."}
    out: dict = {"ok": True, "path": str(path)}
    warning = _cloud_warning(path)
    if warning:
        out["warning"] = warning
    return out


def _backup_files(folder: Path) -> list[Path]:
    return [*backup.list_backups(folder), *backup.list_kept_backups(folder)]


def _count(folder: Path) -> dict:
    files = _backup_files(folder)
    return {"count": len(files), "bytes": sum(f.stat().st_size for f in files)}


def check_folder(raw: str) -> dict:
    result = validate_folder(raw)
    if result["ok"]:
        result["existing_backups"] = _count(backup.effective_backup_dir()[0])
    return result


def _delete_setting(key: str) -> None:
    from app.db.session import get_connection

    with get_connection() as conn:
        conn.execute("DELETE FROM app_settings WHERE key = ?", (key,))
        conn.commit()


def folder_info() -> dict:
    cur, status = backup.effective_backup_dir()
    older = None
    prev = backup._read_setting(backup.PREVIOUS_DIR_KEY)
    if prev and Path(prev).is_dir() and Path(prev).resolve() != cur.resolve():
        counts = _count(Path(prev))
        if counts["count"]:
            older = {"dir": prev, **counts}
    return {
        "path": str(cur),
        "default_path": str(settings.backup_dir),
        "status": status,
        "is_default": status == "default",
        "chosen_path": backup._read_setting(backup.BACKUP_DIR_KEY),
        "older_backups": older,
    }


def _move_files(files: list[Path], dest: Path) -> None:
    """Copy each file, verify its size, then delete the originals. On any failure, remove the
    copies made so far and raise (originals untouched)."""
    made: list[Path] = []
    try:
        for src in files:
            target = dest / src.name
            if target.exists():
                raise FolderError(f"The new folder already has a file named {src.name}. Nothing was moved.")
            tmp = dest / (src.name + ".moving.tmp")
            made.append(tmp)
            shutil.copyfile(src, tmp)
            if tmp.stat().st_size != src.stat().st_size:
                raise FolderError(f"Copying {src.name} didn't finish. Nothing was moved.")
            tmp.replace(target)
            made.remove(tmp)
            made.append(target)
    except BaseException as exc:
        for p in made:
            p.unlink(missing_ok=True)
        if isinstance(exc, FolderError):
            raise
        raise FolderError(f"Couldn't copy the backups ({exc}). Nothing was moved or changed.") from exc
    for src in files:
        try:
            src.unlink()
        except OSError:
            logger.warning("copied %s but could not delete the original", src, exc_info=True)


def apply_folder(raw: str | None, move: bool) -> dict:
    """Switch the backup folder (`raw`, or the default when None), optionally moving the backups."""
    result = validate_folder(raw or str(settings.backup_dir), allow_repo=raw is None)
    if not result["ok"]:
        raise FolderError(result["error"])
    new = Path(result["path"])
    cur, _ = backup.effective_backup_dir()
    files = _backup_files(cur) if cur.resolve() != new else []
    if move and files:
        _move_files(files, new)
    if raw is None:
        _delete_setting(backup.BACKUP_DIR_KEY)
    else:
        app_settings.set_settings({backup.BACKUP_DIR_KEY: str(new)})
    prev = backup._read_setting(backup.PREVIOUS_DIR_KEY)
    if not move and files:
        app_settings.set_settings({backup.PREVIOUS_DIR_KEY: str(cur)})
    elif prev and Path(prev).resolve() == new:
        _delete_setting(backup.PREVIOUS_DIR_KEY)
    out = {"ok": True, "path": str(new), "moved": len(files) if move else 0, "left": 0 if move else len(files)}
    if result.get("warning"):
        out["warning"] = result["warning"]
    return out


# -- native pickers --------------------------------------------------------------------------


def _run(argv: list[str]) -> str | None:
    proc = subprocess.run(argv, capture_output=True, text=True, timeout=PICK_TIMEOUT_SECONDS, check=False)  # noqa: S603
    if proc.returncode != 0:  # zenity/kdialog: 1 = cancelled; osascript: -128 "User canceled"
        return None
    return proc.stdout.strip() or None


# kind -> (is a folder?, title, zenity filter, kdialog filter)
_PICKERS = {
    "folder": (True, "Choose a backup folder", None, None),
    "file": (False, "Choose a FitBit Port backup", "FitBit Port backup | *.db.gz *.db", "*.db.gz *.db|FitBit Port backup"),
    "takeout-zip": (False, "Choose the Google Takeout export (.zip), or several parts", "Takeout export | *.zip", "*.zip|Takeout export"),
    "takeout-folder": (True, "Choose the extracted Google Takeout folder", None, None),
}


def pick_path(kind: str) -> str | None:
    """Show a native picker (see _PICKERS). Returns the path, or None when cancelled.
    Raises PickerUnavailable when this machine has no picker."""
    paths = pick_paths(kind, multiple=False)
    return paths[0] if paths else None


def pick_paths(kind: str, multiple: bool = False) -> list[str]:
    """Like pick_path, but may return several files (Takeout splits big exports into parts).
    An empty list means cancelled. Raises PickerUnavailable when this machine has no picker."""
    is_dir, title, zfilter, kfilter = _PICKERS[kind]
    multiple = multiple and not is_dir
    out: str | None = None
    if sys.platform != "darwin":
        if shutil.which("zenity"):
            argv = ["zenity", "--file-selection", f"--title={title}"]
            argv += ["--directory"] if is_dir else [f"--file-filter={zfilter}"]
            if multiple:
                argv += ["--multiple", "--separator=\n"]
            out = _run(argv)
        elif shutil.which("kdialog"):
            if is_dir:
                out = _run(["kdialog", "--getexistingdirectory", str(Path.home()), "--title", title])
            else:
                argv = ["kdialog", "--getopenfilename", str(Path.home()), kfilter, "--title", title]
                if multiple:
                    argv[1:1] = ["--multiple", "--separate-output"]
                out = _run(argv)
        else:
            raise PickerUnavailable("No file picker is available here.")
    elif shutil.which("osascript"):
        if multiple:
            script = (f'set f to choose file with prompt "{title}" with multiple selections allowed\n'
                      "set out to {}\nrepeat with x in f\nset end of out to POSIX path of x\nend repeat\n"
                      'set AppleScript\'s text item delimiters to linefeed\nreturn out as text')
            out = _run(["osascript", "-e", script])
        else:
            script = f'POSIX path of (choose {"folder" if is_dir else "file"} with prompt "{title}")'
            out = _run(["osascript", "-e", script])
    else:
        raise PickerUnavailable("No file picker is available here.")
    return [line for line in (out or "").splitlines() if line.strip()]
