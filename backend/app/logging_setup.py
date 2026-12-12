"""Log files (requirements-logging RL-01).

`setup_logging(process)` sends the app's own loggers (`app.*`, `mcp_server.*`) to a rotating
file `<log_dir>/<process>.log` and to stderr, and adds the file to uvicorn's error logger.
Uvicorn's access log is left alone: it stays in the terminal or journal, never in the file (D5).

Calling it again replaces the handlers it added before, so `--reload`, tests and a changed
`log_dir` never duplicate lines.
"""

import logging
import sys
from logging.handlers import RotatingFileHandler
from pathlib import Path

from app.config import log_dir_path, settings

MAX_BYTES = 5 * 1024 * 1024  # D2: 5 MB per file...
BACKUP_COUNT = 3  # ...and 3 old files
FORMAT = "%(asctime)s %(levelname)s %(name)s: %(message)s"
DATE_FORMAT = "%Y-%m-%d %H:%M:%S"  # local time, like the rest of the app

APP_LOGGERS = ("app", "mcp_server")
UVICORN_ERROR = "uvicorn.error"
_TAG = "_fitbit_port_handler"


def _tagged(handler: logging.Handler) -> logging.Handler:
    setattr(handler, _TAG, True)
    handler.setFormatter(logging.Formatter(FORMAT, DATE_FORMAT))
    return handler


def _remove_ours(logger: logging.Logger) -> None:
    for h in list(logger.handlers):
        if getattr(h, _TAG, False):
            logger.removeHandler(h)
            h.close()


def setup_logging(process: str, *, max_bytes: int = MAX_BYTES, backup_count: int = BACKUP_COUNT) -> Path:
    """Set up logging for one process (`backend` or `mcp`); returns the log file's path."""
    folder = log_dir_path()
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"{process}.log"
    level = logging.getLevelName(settings.log_level.upper())
    if not isinstance(level, int):
        level = logging.INFO

    # One file handler per process, shared by every logger below, so rotation happens once.
    file_handler = _tagged(RotatingFileHandler(path, maxBytes=max_bytes, backupCount=backup_count, encoding="utf-8"))
    stderr_handler = _tagged(logging.StreamHandler(sys.stderr))

    for name in APP_LOGGERS:
        logger = logging.getLogger(name)
        _remove_ours(logger)
        logger.addHandler(file_handler)
        logger.addHandler(stderr_handler)
        logger.setLevel(level)

    # Uvicorn's error logger already prints to stderr itself; only add the file.
    uv = logging.getLogger(UVICORN_ERROR)
    _remove_ours(uv)
    uv.addHandler(file_handler)
    return path
