"""On/off switch for the optional background service (R7-02).

Drives the systemd *user* unit `fitbit-port.service` (see
docs/guides/background-service.md). Only fixed argument lists are run, with no
shell and no user input, user-level systemd only (never sudo), and every call
has a timeout. Failures come back as `ServiceError` with a plain-words message.
"""

import os
import shutil
import subprocess
import threading
from pathlib import Path

SERVICE_NAME = "fitbit-port.service"
UNIT_DIR = Path.home() / ".config" / "systemd" / "user"
REPO_DIR = Path(__file__).resolve().parents[2]
UNIT_TEMPLATE = REPO_DIR / "deploy" / "fitbit-port.service.in"
SYSTEMCTL_TIMEOUT = 15
STOP_DELAY_SECONDS = 2.0


class ServiceError(RuntimeError):
    """A systemctl step failed or the switch can't be used here."""


def unit_path() -> Path:
    return UNIT_DIR / SERVICE_NAME


def _systemctl_path() -> str | None:
    return shutil.which("systemctl")


def _systemctl(*args: str) -> subprocess.CompletedProcess:
    exe = _systemctl_path()
    if exe is None:
        raise ServiceError("systemctl isn't available on this system.")
    try:
        return subprocess.run(
            [exe, "--user", *args],
            capture_output=True,
            text=True,
            timeout=SYSTEMCTL_TIMEOUT,
            check=False,
        )
    except subprocess.TimeoutExpired as exc:
        raise ServiceError("systemd didn't answer in time.") from exc
    except OSError as exc:
        raise ServiceError("systemctl couldn't be run on this system.") from exc


def _checked(*args: str) -> None:
    result = _systemctl(*args)
    if result.returncode != 0:
        detail = (result.stderr or result.stdout or "").strip().splitlines()
        suffix = f" ({detail[-1]})" if detail else ""
        raise ServiceError(f"systemd refused to {args[0]} the service{suffix}.")


def served_by_service() -> bool:
    """True when this process is the service itself: systemd sets INVOCATION_ID
    for units it starts, and the unit's MainPID is our pid or one of our
    ancestors (the unit runs `uv run uvicorn`, so MainPID is uv, our parent)."""
    if not os.environ.get("INVOCATION_ID"):
        return False
    try:
        result = _systemctl("show", "-p", "MainPID", "--value", SERVICE_NAME)
    except ServiceError:
        return False
    if result.returncode != 0 or not result.stdout.strip().isdigit():
        return False
    return int(result.stdout.strip()) in _self_and_ancestors()


def _self_and_ancestors(depth: int = 4) -> set[int]:
    """Our pid and up to `depth` parent pids (via /proc on Linux; just ppid elsewhere)."""
    pids = {os.getpid()}
    pid = os.getpid()
    for _ in range(depth):
        try:
            with open(f"/proc/{pid}/stat") as fh:
                # Field 4 is the parent pid; the command name (field 2) may contain spaces.
                pid = int(fh.read().rsplit(")", 1)[1].split()[1])
        except (OSError, ValueError, IndexError):
            pids.add(os.getppid())
            break
        if pid <= 1:
            break
        pids.add(pid)
    return pids


def status() -> dict:
    """{state: on|off|not_installed|unavailable, running, served_by_service}."""
    if _systemctl_path() is None:
        return {"state": "unavailable", "running": False, "served_by_service": False}
    try:
        enabled = _systemctl("is-enabled", SERVICE_NAME).stdout.strip() == "enabled"
        running = _systemctl("is-active", SERVICE_NAME).stdout.strip() == "active"
    except ServiceError:
        return {"state": "unavailable", "running": False, "served_by_service": False}
    if not unit_path().exists():
        state = "not_installed"
    elif enabled and running:
        state = "on"
    else:
        state = "off"
    return {"state": state, "running": running, "served_by_service": served_by_service()}


def render_unit() -> str:
    """The unit file, rendered like `make service-install` does."""
    uv = shutil.which("uv")
    if uv is None:
        raise ServiceError("uv wasn't found on PATH, so the service can't be installed.")
    return UNIT_TEMPLATE.read_text().replace("@REPO_DIR@", str(REPO_DIR)).replace("@UV_BIN@", uv)


def install_unit() -> None:
    text = render_unit()
    UNIT_DIR.mkdir(parents=True, exist_ok=True)
    unit_path().write_text(text)
    _checked("daemon-reload")


def enable() -> dict:
    """Install the unit if it's missing, then enable it at login and start it."""
    if _systemctl_path() is None:
        raise ServiceError("systemctl isn't available on this system.")
    if not unit_path().exists():
        install_unit()
    _checked("enable", "--now", SERVICE_NAME)
    return status()


def _stop_later() -> None:
    try:
        _systemctl("stop", SERVICE_NAME)
    except ServiceError:
        pass


def disable() -> dict:
    """Disable at login. If this process is the service, reply first and stop
    ~2 s later (so the response gets out); otherwise stop it right away."""
    if _systemctl_path() is None:
        raise ServiceError("systemctl isn't available on this system.")
    if not unit_path().exists():
        return status()
    if served_by_service():
        _checked("disable", SERVICE_NAME)
        timer = threading.Timer(STOP_DELAY_SECONDS, _stop_later)
        timer.daemon = True
        timer.start()
        return {**status(), "stopping": True}
    _checked("disable", "--now", SERVICE_NAME)
    return status()
