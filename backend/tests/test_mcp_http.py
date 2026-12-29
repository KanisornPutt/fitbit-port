"""`/mcp` (R14-G01) and the Claude Desktop bridge (R14-G02), over real HTTP on 127.0.0.1 with a
temporary database."""

import os
import socket
import subprocess
import sys
import threading
import time

import httpx2
import pytest
import uvicorn
from mcp.client._memory import InMemoryTransport
from mcp.client.session import ClientSession
from mcp.client.stdio import StdioServerParameters, stdio_client
from mcp.client.streamable_http import streamable_http_client
from mcp.shared.exceptions import MCPError as McpError

from app.config import BACKEND_DIR, settings
from app.main import app
from mcp_server import remote
from mcp_server.server import mcp

KEY = "m" * 40
INIT = {"jsonrpc": "2.0", "id": 1, "method": "initialize",
        "params": {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "t", "version": "1"}}}
JSON = {"Accept": "application/json, text/event-stream"}


@pytest.fixture
def start(tmp_db, monkeypatch):
    """Run the app with a given key; returns its address."""
    servers = []

    def run(key: str, port: int = 0) -> str:
        monkeypatch.setattr(settings, "mcp_share_key", key)
        monkeypatch.setattr(settings, "sync_enabled", False)
        with socket.socket() as s:
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            s.bind(("127.0.0.1", port))
            port = s.getsockname()[1]
        server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning"))
        thread = threading.Thread(target=server.run, daemon=True)
        thread.start()
        servers.append((server, thread))
        for _ in range(100):
            if server.started:
                break
            time.sleep(0.05)
        return f"http://127.0.0.1:{port}"

    def stop() -> None:
        for server, thread in servers:
            server.should_exit = True
            thread.join(10)
        servers.clear()

    run.stop = stop
    yield run
    stop()


def post(url: str, key: str | None = None, **headers):
    if key is not None:
        headers["Authorization"] = f"Bearer {key}"
    return httpx2.post(url + "/mcp", json=INIT, headers={**JSON, **headers})


async def everything(session: ClientSession) -> dict:
    return {
        "tools": [t.model_dump() for t in (await session.list_tools()).tools],
        "prompts": [p.model_dump() for p in (await session.list_prompts()).prompts],
        "resources": [r.model_dump() for r in (await session.list_resources()).resources],
    }


@pytest.mark.parametrize("configured", ["", "short"])
def test_off_without_a_proper_key(start, configured):
    url = start(configured)
    assert post(url, configured or KEY).status_code == 404


def test_refuses_a_wrong_or_missing_key(start, caplog):
    url = start(KEY)
    assert post(url).status_code == 404
    assert post(url, "x" * 40).status_code == 404
    assert httpx2.post(url + "/mcp", json=INIT, headers={**JSON, "Authorization": f"Basic {KEY}"}).status_code == 404
    assert post(url, KEY).status_code == 200
    assert KEY not in caplog.text and "x" * 40 not in caplog.text


def test_a_web_page_cannot_use_it(start):
    assert post(start(KEY), KEY, Origin="https://evil.example").status_code == 403


def test_only_post(start):
    r = httpx2.get(start(KEY) + "/mcp", headers={"Authorization": f"Bearer {KEY}", "Accept": "text/event-stream"})
    assert r.status_code == 405


async def test_same_tools_as_the_local_server_and_writes_land(start):
    url = start(KEY)
    async with InMemoryTransport(mcp) as (r, w), ClientSession(r, w) as local:
        await local.initialize()
        expected = await everything(local)
    async with (
        httpx2.AsyncClient(headers={"Authorization": f"Bearer {KEY}"}) as client,
        streamable_http_client(url + "/mcp", http_client=client) as (r, w),
        ClientSession(r, w) as session,
    ):
        await session.initialize()
        assert await everything(session) == expected
        saved = await session.call_tool("log_journal", {"date": "2026-11-23", "felt_rating": 4})
        assert saved.is_error is False
        bad = await session.call_tool("log_journal", {"date": "2026-11-23", "felt_rating": 9})
        assert bad.is_error is True and "felt_rating" in bad.content[0].text
    day = httpx2.get(url + "/api/journal", params={"start": "2026-11-23", "end": "2026-11-23"}).json()
    assert [e["felt_rating"] for e in day["entries"]] == [4]


async def test_the_bridge_gives_claude_desktop_the_same_server(start):
    env = {**os.environ, "MCP_REMOTE_URL": start(KEY), "MCP_REMOTE_KEY": KEY}
    params = StdioServerParameters(command=sys.executable, args=["-m", "mcp_server.remote"], env=env, cwd=str(BACKEND_DIR))
    async with stdio_client(params) as (r, w), ClientSession(r, w) as session:
        await session.initialize()
        assert {t.name for t in (await session.list_tools()).tools} >= {"get_day", "log_journal"}
        assert (await session.call_tool("ping", {})).content[0].text == "pong"


@pytest.mark.parametrize("url,key,word", [
    ("", KEY, "https"), ("http://vm.example.ts.net", KEY, "https"), ("https://vm.example.ts.net", "", "MCP_REMOTE_KEY"),
])
def test_the_bridge_refuses_unsafe_settings(monkeypatch, capsys, url, key, word):
    monkeypatch.setattr(settings, "mcp_remote_url", url)
    monkeypatch.setattr(settings, "mcp_remote_key", key)
    assert remote.main() == 1
    err = capsys.readouterr().err
    assert word in err and KEY not in err


async def test_the_bridge_survives_a_lost_connection(start):
    """The server goes away and comes back: that request fails, the next one works."""
    env = {**os.environ, "MCP_REMOTE_URL": (url := start(KEY)), "MCP_REMOTE_KEY": KEY}
    params = StdioServerParameters(command=sys.executable, args=["-m", "mcp_server.remote"], env=env, cwd=str(BACKEND_DIR))
    async with stdio_client(params) as (r, w), ClientSession(r, w) as session:
        await session.initialize()
        start.stop()
        with pytest.raises(McpError):
            await session.call_tool("ping", {})
        start(KEY, port=int(url.rsplit(":", 1)[1]))
        assert (await session.call_tool("ping", {})).content[0].text == "pong"


def test_the_bridge_ends_when_claude_closes_it():
    env = {**os.environ, "MCP_REMOTE_URL": "http://127.0.0.1:9", "MCP_REMOTE_KEY": KEY}
    done = subprocess.run([sys.executable, "-m", "mcp_server.remote"], input=b"", capture_output=True, timeout=20, env=env, cwd=BACKEND_DIR)
    assert done.returncode == 0 and done.stdout == b""


def test_turning_it_on_leaves_other_libraries_logging_alone(tmp_path):
    """In a fresh process: the MCP library must not switch on httpx's request log."""
    code = (
        "import logging, asyncio\n"
        "from app import mcp_http\n"
        "async def go():\n"
        "    async with mcp_http.endpoint.running():\n"
        "        assert mcp_http.endpoint._inner is not None\n"
        "        print(logging.getLogger('httpx').isEnabledFor(logging.INFO), logging.getLogger().handlers)\n"
        "asyncio.run(go())\n"
    )
    env = {**os.environ, "MCP_SHARE_KEY": KEY, "DATABASE_URL": f"sqlite:///{tmp_path}/t.db", "LOG_DIR": str(tmp_path)}
    done = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, timeout=30, env=env, cwd=BACKEND_DIR)
    assert done.stdout.strip() == "False []", done.stderr
