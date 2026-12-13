"""Takeout API (RT-05): demo mode, check, import gating, status, stop, picker."""

import pytest
from fastapi import HTTPException

from app import app_settings, backup_folder, maintenance
from app.api import takeout as api
from app.config import settings
from app.sync.takeout import job
from tests.test_takeout_reader import FIXTURE, make_zip


@pytest.fixture(autouse=True)
def live(tmp_path, tmp_db, monkeypatch):
    (tmp_path / "bk").mkdir()
    monkeypatch.setattr(settings, "backup_dir", tmp_path / "bk")
    monkeypatch.setattr(settings, "sync_enabled", True)


@pytest.fixture
def zip_path(tmp_path):
    return str(make_zip(tmp_path / "takeout.zip"))


async def test_demo_mode_refuses_everything(zip_path, monkeypatch):
    monkeypatch.setattr(settings, "sync_enabled", False)
    for call in (api.pick(None), api.check(api.PathsBody(paths=[zip_path])),
                 api.start_import(api.ImportBody(paths=[zip_path], confirmed_owner=True))):
        with pytest.raises(HTTPException) as err:
            await call
        assert err.value.status_code == 409 and "demo mode" in err.value.detail
    assert not job.is_running()


async def test_check_returns_account_and_preview(zip_path):
    out = await api.check(api.PathsBody(paths=[zip_path]))
    assert out["account"] == {"result": "ask", "how": "nothing_to_compare", "message": out["account"]["message"]}
    assert out["nothing_new"] is False and {t["type"] for t in out["types"]} >= {"steps", "sleep", "workouts"}


async def test_check_refuses_a_different_account_without_a_preview(zip_path):
    app_settings.set_settings({app_settings.ACCOUNT_LEGACY_KEY: "SOMEONEELSE"})
    out = await api.check(api.PathsBody(paths=[zip_path]))
    assert out["account"]["result"] == "refused" and out["types"] == [] and out["nothing_new"] is None


async def test_check_errors_are_422(tmp_path):
    bad = tmp_path / "x.db.gz"
    bad.write_bytes(b"x")
    with pytest.raises(HTTPException) as err:
        await api.check(api.PathsBody(paths=[str(bad)]))
    assert err.value.status_code == 422 and "Restore" in err.value.detail
    with pytest.raises(HTTPException) as err:
        await api.check(api.PathsBody(paths=["  "]))
    assert err.value.status_code == 422


async def test_import_is_refused_for_a_different_account(zip_path):
    app_settings.set_settings({app_settings.ACCOUNT_LEGACY_KEY: "SOMEONEELSE"})
    with pytest.raises(HTTPException) as err:
        await api.start_import(api.ImportBody(paths=[zip_path], confirmed_owner=True))  # a yes can't override
    assert err.value.status_code == 409 and "different Google account" in err.value.detail
    assert not job.is_running()


async def test_import_needs_the_one_time_confirmation(zip_path):
    with pytest.raises(HTTPException) as err:
        await api.start_import(api.ImportBody(paths=[zip_path]))
    assert err.value.status_code == 409 and "Confirm" in err.value.detail
    out = await api.start_import(api.ImportBody(paths=[zip_path], confirmed_owner=True))
    assert out["running"] is True
    await job._task
    assert api.status()["status"] == "done"


async def test_import_with_a_matching_id_needs_no_confirmation(zip_path):
    app_settings.set_settings({app_settings.ACCOUNT_LEGACY_KEY: "TESTID01"})
    await api.start_import(api.ImportBody(paths=[zip_path]))
    await job._task
    assert api.status()["status"] == "done"


async def test_import_is_refused_while_another_maintenance_runs(zip_path):
    async with maintenance.paused("something else"):
        with pytest.raises(HTTPException) as err:
            await api.start_import(api.ImportBody(paths=[zip_path], confirmed_owner=True))
    assert err.value.status_code == 503
    assert not job.is_running()


def test_stop_and_status_when_idle():
    assert api.stop() == {"result": "idle"}
    assert api.status()["status"] in ("idle", "done", "failed", "stopped") and not api.status()["running"]


async def test_stop_is_exempt_from_the_maintenance_pause():
    from fastapi.testclient import TestClient

    from app.main import app

    async with maintenance.paused("importing a Takeout export"):
        client = TestClient(app)
        assert client.post("/api/takeout/stop").status_code == 200  # not 503
        assert client.post("/api/takeout/check", json={"paths": ["x"]}).status_code == 503


async def test_picker(monkeypatch):
    monkeypatch.setattr(backup_folder, "pick_paths", lambda kind, multiple=False: ["/a/one.zip", "/a/two.zip"])
    assert await api.pick(api.PickBody(kind="zip")) == {"paths": ["/a/one.zip", "/a/two.zip"]}
    monkeypatch.setattr(backup_folder, "pick_paths", lambda kind, multiple=False: [])
    assert await api.pick(api.PickBody(kind="folder")) == {"cancelled": True}

    def none(kind, multiple=False):
        raise backup_folder.PickerUnavailable("No file picker is available here.")

    monkeypatch.setattr(backup_folder, "pick_paths", none)
    with pytest.raises(HTTPException) as err:
        await api.pick(None)
    assert err.value.status_code == 501


def test_the_folder_form_of_the_fixture_works_too():
    import asyncio

    out = asyncio.run(api.check(api.PathsBody(paths=[str(FIXTURE)])))
    assert out["account"]["result"] == "ask" and out["types"]
