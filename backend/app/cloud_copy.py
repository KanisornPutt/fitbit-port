"""Keep copies of a server's backups on this computer (R14-D02, D-D6).

    python -m app.cloud_copy      fetch the newest backup, if it isn't here yet

Runs on its own, from `make copy-now` or the hourly timer (`make copy-on`): no app, no Google.
It only reads from the server, apart from telling it which copy is saved here. A copy counts
only once its checksum and SQLite's own check pass; until then it sits in a `.partial` file.
"""

import fcntl
import gzip
import hashlib
import http.client
import ipaddress
import json
import os
import shutil
import sqlite3
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import urlsplit

from app import backup
from app.config import settings

TIMEOUT_S = 30
RETRY_WAITS_S = (20, 60)
"""After waking up, the network can take a moment."""


class CopyError(Exception):
    """Plain words for the log. Never holds the key."""


class Unreachable(CopyError):
    """No answer from the server: worth trying again shortly."""


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """The key must never follow a redirect to another address."""

    def redirect_request(self, *args, **kwargs):
        return None


_opener = urllib.request.build_opener(_NoRedirect)


def _this_computer(host: str | None) -> bool:
    try:
        return ipaddress.ip_address(host or "").is_loopback
    except ValueError:
        return False


def _base_url() -> str:
    url = settings.cloud_copy_url.strip().rstrip("/")
    parts = urlsplit(url)
    if parts.scheme != "https" and not (parts.scheme == "http" and _this_computer(parts.hostname)):
        raise CopyError("CLOUD_COPY_URL must start with https://")
    if not settings.cloud_copy_key.strip():
        raise CopyError("CLOUD_COPY_KEY is empty")
    return url


def _request(path: str, headers: dict[str, str] | None = None, body: dict | None = None):
    data = json.dumps(body).encode() if body is not None else None
    request = urllib.request.Request(
        _base_url() + path, data=data,
        headers={"X-Copy-Key": settings.cloud_copy_key.strip(), **(headers or {}),
                 **({"Content-Type": "application/json"} if data else {})},
    )
    try:
        return _opener.open(request, timeout=TIMEOUT_S)
    except urllib.error.HTTPError as exc:
        if exc.code == 304:
            return None
        if exc.code == 404:
            raise CopyError("the server refused: copies are off there, or the key is wrong") from None
        if exc.code in (502, 503, 504):
            raise Unreachable(f"the server isn't ready ({exc.code})") from None
        raise CopyError(f"the server answered {exc.code}") from None
    except (OSError, http.client.HTTPException) as exc:  # includes URLError and timeouts
        raise Unreachable(f"can't reach the server ({getattr(exc, 'reason', exc)})") from None


def _check(partial: Path, sha256: str) -> None:
    with partial.open("rb") as f:
        if not sha256 or hashlib.file_digest(f, "sha256").hexdigest() != sha256:
            raise CopyError("the download is damaged or incomplete")
    unpacked = partial.with_name(partial.name + ".db")
    try:
        with gzip.open(partial, "rb") as fin, unpacked.open("wb") as fout:
            shutil.copyfileobj(fin, fout, 1024 * 1024)
        # immutable: nobody else uses this file, so SQLite leaves no -wal/-shm files behind
        conn = sqlite3.connect(f"file:{unpacked}?mode=ro&immutable=1", uri=True)
        try:
            ok = conn.execute("PRAGMA quick_check").fetchone()[0] == "ok"
            conn.execute("SELECT COUNT(*) FROM daily_summary").fetchone()
        finally:
            conn.close()
    except (OSError, EOFError, sqlite3.Error) as exc:
        raise CopyError(f"the copy isn't a working FitBit Port backup ({exc})") from None
    finally:
        unpacked.unlink(missing_ok=True)
    if not ok:
        raise CopyError("the copy's database is damaged")


def pull(folder: Path | None = None) -> Path | None:
    """Fetch the newest backup. Returns the new file, or None when it was here already."""
    folder = folder or settings.cloud_copy_dir
    folder.mkdir(parents=True, exist_ok=True)
    folder.chmod(0o700)
    with (folder / ".lock").open("w") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            raise CopyError("another copy is already running") from None
        return _pull_locked(folder)


def _pull_locked(folder: Path) -> Path | None:
    have = [p.name for p in backup.list_backups(folder)]
    response = _request("/api/backup/latest", {"If-None-Match": f'"{have[-1]}"'} if have else None)
    if response is None:
        _tell_server(have[-1])
        return None
    partial = folder / ".partial"
    try:
        with response:
            name = (response.headers.get("ETag") or "").strip('"')
            if not (name.endswith(".gz") and backup.parse_backup_time(name)):
                raise CopyError("the server sent an unexpected file name")
            try:
                with open(partial, "wb", opener=lambda p, flags: os.open(p, flags, 0o600)) as f:
                    shutil.copyfileobj(response, f, 1024 * 1024)
                    f.flush()
                    os.fsync(f.fileno())
            except (OSError, http.client.HTTPException) as exc:
                raise Unreachable(f"the download stopped ({exc})") from None
            _check(partial, response.headers.get("X-Backup-SHA256") or "")
        dest = folder / name
        partial.replace(dest)
    finally:
        partial.unlink(missing_ok=True)
    backup.prune(folder)
    _tell_server(name)
    return dest


def _tell_server(name: str) -> None:
    """For the status in the server's app. The copy is safe either way, and the next hourly
    check tells it again."""
    try:
        with _request("/api/backup/copied", body={"name": name}):
            pass
    except CopyError as exc:
        print(f"Cloud copy: couldn't tell the server ({exc})", file=sys.stderr)


def main() -> int:
    if not settings.cloud_copy_url.strip():
        print("Cloud copy is off: CLOUD_COPY_URL isn't set in backend/.env")
        return 0
    for wait in (*RETRY_WAITS_S, None):
        try:
            new = pull()
        except Unreachable as exc:
            if wait is not None:
                time.sleep(wait)
                continue
            print(f"Cloud copy failed: {exc}", file=sys.stderr)
            return 1
        except CopyError as exc:
            print(f"Cloud copy failed: {exc}", file=sys.stderr)
            return 1
        print(f"Cloud copy saved: {new}" if new else "Cloud copy: already up to date")
        return 0
    return 1


if __name__ == "__main__":
    sys.exit(main())
