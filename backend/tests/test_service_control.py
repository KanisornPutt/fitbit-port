"""Service on/off switch (R7-02). subprocess is always faked: no real systemctl runs."""

import subprocess

import pytest
from fastapi.testclient import TestClient

from app import service_control
from app.config import settings
from app.main import app


class FakeSystemctl:
    def __init__(self):
        self.calls: list[list[str]] = []
        self.enabled = "disabled"
        self.active = "inactive"
        self.main_pid = "0"
        self.fail_on: str | None = None

    def __call__(self, cmd, **kwargs):
        assert isinstance(cmd, list) and kwargs.get("timeout") and not kwargs.get("shell")
        self.calls.append(cmd)
        verb = cmd[2]
        if self.fail_on == verb:
            return subprocess.CompletedProcess(cmd, 1, "", "Failed to connect to bus")
        out = ""
        if verb == "is-enabled":
            out = self.enabled
        elif verb == "is-active":
            out = self.active
        elif verb == "show":
            out = self.main_pid
        elif verb == "enable":
            self.enabled, self.active = "enabled", "active"
        elif verb == "disable":
            self.enabled = "disabled"
            if "--now" in cmd:
                self.active = "inactive"
        return subprocess.CompletedProcess(cmd, 0, out + "\n", "")

    def verbs(self):
        return [c[2:] for c in self.calls]


@pytest.fixture
def fake(monkeypatch, tmp_path):
    f = FakeSystemctl()
    monkeypatch.setattr(service_control.subprocess, "run", f)
    monkeypatch.setattr(
        service_control.shutil, "which", lambda name: f"/usr/bin/{name}"
    )
    monkeypatch.setattr(service_control, "UNIT_DIR", tmp_path / "units")
    monkeypatch.delenv("INVOCATION_ID", raising=False)
    timers = []

    class FakeTimer:
        def __init__(self, delay, fn):
            self.delay, self.fn, self.daemon = delay, fn, False
            timers.append(self)

        def start(self):
            pass

    monkeypatch.setattr(service_control.threading, "Timer", FakeTimer)
    f.timers = timers
    return f


def _install(tmp_path_unit=True):
    service_control.UNIT_DIR.mkdir(parents=True, exist_ok=True)
    service_control.unit_path().write_text("[Unit]\n")


def test_unavailable_without_systemctl(fake, monkeypatch):
    monkeypatch.setattr(service_control.shutil, "which", lambda name: None)
    assert service_control.status() == {"state": "unavailable", "running": False, "served_by_service": False}
    assert fake.calls == []


def test_not_installed(fake):
    assert service_control.status()["state"] == "not_installed"


def test_on_and_off_states(fake):
    _install()
    assert service_control.status() == {"state": "off", "running": False, "served_by_service": False}
    fake.enabled, fake.active = "enabled", "active"
    assert service_control.status()["state"] == "on"
    fake.active = "inactive"
    assert service_control.status()["state"] == "off"


def test_served_by_service_needs_invocation_id_and_matching_pid(fake, monkeypatch):
    import os

    assert service_control.served_by_service() is False
    monkeypatch.setenv("INVOCATION_ID", "abc")
    fake.main_pid = "1"
    assert service_control.served_by_service() is False
    fake.main_pid = str(os.getpid())
    assert service_control.served_by_service() is True
    # The unit runs `uv run uvicorn`: MainPID is uv, our parent.
    fake.main_pid = str(os.getppid())
    assert service_control.served_by_service() is True


def test_enable_installs_missing_unit_then_enables(fake):
    result = service_control.enable()
    assert service_control.unit_path().exists()
    text = service_control.unit_path().read_text()
    assert "@REPO_DIR@" not in text and "@UV_BIN@" not in text and "/usr/bin/uv run uvicorn" in text
    assert ["daemon-reload"] in fake.verbs()
    assert ["enable", "--now", "fitbit-port.service"] in fake.verbs()
    assert result["state"] == "on"
    assert all(c[:2] == ["/usr/bin/systemctl", "--user"] for c in fake.calls)


def test_enable_without_uv_fails_plainly(fake, monkeypatch):
    monkeypatch.setattr(service_control.shutil, "which", lambda n: None if n == "uv" else f"/usr/bin/{n}")
    with pytest.raises(service_control.ServiceError, match="uv"):
        service_control.enable()


def test_disable_from_outside_stops_now(fake):
    _install()
    fake.enabled, fake.active = "enabled", "active"
    result = service_control.disable()
    assert ["disable", "--now", "fitbit-port.service"] in fake.verbs()
    assert result["state"] == "off" and "stopping" not in result
    assert fake.timers == []


def test_disable_from_the_service_itself_schedules_stop(fake, monkeypatch):
    import os

    _install()
    monkeypatch.setenv("INVOCATION_ID", "abc")
    fake.enabled, fake.active, fake.main_pid = "enabled", "active", str(os.getpid())
    result = service_control.disable()
    assert result["stopping"] is True and result["state"] == "off"
    assert ["disable", "fitbit-port.service"] in fake.verbs()
    assert not any(v[0] == "stop" for v in fake.verbs())  # not yet
    assert fake.timers[0].delay == service_control.STOP_DELAY_SECONDS
    fake.timers[0].fn()
    assert ["stop", "fitbit-port.service"] in fake.verbs()


def test_failure_is_reported_in_words(fake):
    _install()
    fake.fail_on = "disable"
    with pytest.raises(service_control.ServiceError, match="refused to disable"):
        service_control.disable()


def test_timeout_is_reported(fake, monkeypatch):
    def slow(cmd, **kw):
        raise subprocess.TimeoutExpired(cmd, 1)

    monkeypatch.setattr(service_control.subprocess, "run", slow)
    with pytest.raises(service_control.ServiceError, match="in time"):
        service_control.enable()


# API ---------------------------------------------------------------------


def test_api_get_and_put(fake):
    client = TestClient(app)
    assert client.get("/api/service").json()["state"] == "not_installed"
    on = client.put("/api/service", json={"enabled": True})
    assert on.status_code == 200 and on.json()["state"] == "on"
    off = client.put("/api/service", json={"enabled": False})
    assert off.json()["state"] == "off"


def test_api_error_is_500_with_message(fake):
    _install()
    fake.fail_on = "enable"
    r = TestClient(app).put("/api/service", json={"enabled": True})
    assert r.status_code == 500 and "refused to enable" in r.json()["detail"]


def test_api_hidden_in_demo_mode(fake, monkeypatch):
    monkeypatch.setattr(settings, "sync_enabled", False)
    client = TestClient(app)
    assert client.get("/api/service").status_code == 404
    assert client.put("/api/service", json={"enabled": True}).status_code == 404
    assert fake.calls == []
