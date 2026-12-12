"""Log files (requirements-logging RL-01, RL-04)."""

import logging
import subprocess

import pytest
from fastapi.testclient import TestClient

from app.api import logs as logs_api
from app.config import settings
from app.logging_setup import setup_logging
from app.main import app

api = TestClient(app)


@pytest.fixture
def log_dir(tmp_path, monkeypatch):
    folder = tmp_path / "logs"
    monkeypatch.setattr(settings, "log_dir", folder)
    return folder


def _ours(logger_name: str) -> list[logging.Handler]:
    return [h for h in logging.getLogger(logger_name).handlers if getattr(h, "_fitbit_port_handler", False)]


def test_setup_writes_app_lines_to_the_file_in_the_expected_format(log_dir):
    path = setup_logging("backend")
    logging.getLogger("app.main").info("database backup written: %s", "/tmp/x.db")
    for h in _ours("app"):
        h.flush()
    text = path.read_text()
    assert path == log_dir / "backend.log"
    assert "INFO app.main: database backup written: /tmp/x.db" in text
    # local-time stamp first: YYYY-MM-DD HH:MM:SS
    assert text[4] == "-" and text[10] == " " and text[13] == ":"


def test_setup_twice_does_not_duplicate_lines(log_dir):
    setup_logging("backend")
    path = setup_logging("backend")
    assert len(_ours("app")) == 2  # one file + one stderr
    assert len(_ours("uvicorn.error")) == 1
    logging.getLogger("app.x").warning("once")
    for h in _ours("app"):
        h.flush()
    assert path.read_text().count("once") == 1


def test_access_log_is_not_written_to_the_file(log_dir):
    path = setup_logging("backend")
    logging.getLogger("uvicorn.access").warning("GET /api/summary 200")
    logging.getLogger("uvicorn.error").error("uvicorn trouble")
    for h in _ours("uvicorn.error"):
        h.flush()
    text = path.read_text()
    assert "GET /api/summary" not in text
    assert "uvicorn trouble" in text


def test_rotation_keeps_exactly_three_old_files(log_dir):
    setup_logging("backend", max_bytes=200, backup_count=3)
    log = logging.getLogger("app.rotate")
    for i in range(100):
        log.warning("line %03d %s", i, "x" * 40)
    names = sorted(p.name for p in log_dir.iterdir())
    assert names == ["backend.log", "backend.log.1", "backend.log.2", "backend.log.3"]


def test_log_level_comes_from_settings(log_dir, monkeypatch):
    monkeypatch.setattr(settings, "log_level", "warning")
    path = setup_logging("backend")
    logging.getLogger("app.lvl").info("hidden")
    logging.getLogger("app.lvl").warning("shown")
    for h in _ours("app"):
        h.flush()
    text = path.read_text()
    assert "shown" in text and "hidden" not in text
    monkeypatch.setattr(settings, "log_level", "INFO")
    setup_logging("backend")


def test_mcp_logs_to_its_own_file_and_never_stdout(log_dir, capsys):
    path = setup_logging("mcp")
    logging.getLogger("mcp_server.server").warning("tool failed")
    for h in _ours("mcp_server"):
        h.flush()
    out = capsys.readouterr()
    assert path.name == "mcp.log" and "tool failed" in path.read_text()
    assert out.out == ""
    assert "tool failed" in out.err


def test_get_logs_lists_only_log_files_with_sizes(log_dir):
    log_dir.mkdir()
    (log_dir / "backend.log").write_text("abc")
    (log_dir / "backend.log.1").write_text("hello")
    (log_dir / "notes.txt").write_text("not a log")
    body = api.get("/api/logs").json()
    assert body["path"] == str(log_dir)
    assert [f["name"] for f in body["files"]] == ["backend.log", "backend.log.1"]
    assert body["total_bytes"] == 8


def test_get_logs_with_no_folder_yet(log_dir):
    body = api.get("/api/logs").json()
    assert body["files"] == [] and body["total_bytes"] == 0


def test_delete_all_empties_current_removes_old_and_touches_nothing_else(log_dir, tmp_path):
    log_dir.mkdir()
    (log_dir / "backend.log").write_text("current")
    (log_dir / "backend.log.1").write_text("old")
    (log_dir / "mcp.log.2").write_text("old")
    decoy = log_dir / "keep.txt"
    decoy.write_text("decoy")
    outside = tmp_path / "outside.log"
    outside.write_text("outside")
    (log_dir / "linked.log").symlink_to(outside)

    body = api.post("/api/logs/delete-all").json()

    assert (log_dir / "backend.log").read_text() == ""
    assert not (log_dir / "backend.log.1").exists()
    assert not (log_dir / "mcp.log.2").exists()
    assert decoy.read_text() == "decoy"
    assert outside.read_text() == "outside"
    assert body["total_bytes"] == 0


def test_lines_after_delete_all_land_in_a_fresh_file(log_dir):
    path = setup_logging("backend")
    log = logging.getLogger("app.d")
    log.warning("before")
    api.post("/api/logs/delete-all")
    log.warning("after")
    for h in _ours("app"):
        h.flush()
    text = path.read_text()
    assert "before" not in text and "after" in text
    assert "\x00" not in text  # appended at the new end, not at the old offset


def test_reveal_opens_the_folder(log_dir, monkeypatch):
    calls = []
    monkeypatch.setattr(logs_api, "_opener", lambda: "/usr/bin/xdg-open")
    monkeypatch.setattr(subprocess, "Popen", lambda argv, **kw: calls.append(argv))
    assert api.post("/api/logs/reveal").status_code == 200
    assert calls == [["/usr/bin/xdg-open", str(log_dir)]]


def test_reveal_without_a_file_manager(log_dir, monkeypatch):
    monkeypatch.setattr(logs_api, "_opener", lambda: None)
    body = api.get("/api/logs").json()
    assert body["can_reveal"] is False and "file manager" in body["reveal_unavailable_reason"]
    assert api.post("/api/logs/reveal").status_code == 501


def test_reveal_refused_in_demo_mode(log_dir, monkeypatch):
    monkeypatch.setattr(settings, "sync_enabled", False)
    assert api.post("/api/logs/reveal").status_code == 501
    assert api.get("/api/logs").json()["can_reveal"] is False


# --- RL-08: sync summary and coach timing lines -------------------------------------------

def test_sync_summary_line():
    from app.sync.worker import describe_sync

    results = [
        {"data_type": "steps", "status": "ok", "count": 96},
        {"data_type": "heart_rate", "status": "ok", "count": 340},
        {"data_type": "weight", "status": "ok", "count": 0},
        {"data_type": "sleep", "status": "error", "error": "HTTP 500"},
    ]
    assert describe_sync(results, 12.34) == (
        "sync done in 12.3s: 3 of 4 data types ok, failed: sleep; 436 rows stored (heart_rate 340, steps 96)"
    )
    assert describe_sync([{"data_type": "steps", "status": "ok", "count": 0}], 1) == (
        "sync done in 1.0s: 1 of 1 data types ok; 0 rows stored"
    )


def _rec(**kw):
    from app.chat.usage import UsageRecord

    return UsageRecord(started_at="2026-12-12T00:00:00+00:00", model="opus", **kw)


def test_coach_timing_lines():
    from app.chat.service import describe_run

    assert describe_run(_rec(duration_ms=8240, num_turns=3, tools=["get_day", "get_goals"])) == (
        "coach chat answered in 8.2s (opus, 3 turns, 2 tools)"
    )
    assert describe_run(_rec(duration_ms=90000, error_code="timeout", run_kind="page_note")) == (
        "coach page_note failed after 90.0s: timeout (opus, 0 tools)"
    )
    assert describe_run(_rec(duration_ms=3100, aborted=True, num_turns=1)) == "coach chat stopped after 3.1s (opus, 1 turn, 0 tools)"
    assert describe_run(_rec(error_code="busy")) == "coach chat refused: busy (opus)"
    assert "turn cap reached" in describe_run(_rec(duration_ms=1, num_turns=6, cap_reached=True))
