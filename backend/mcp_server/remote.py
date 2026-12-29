"""Bridge for Claude Desktop, which can only start local programs (R14-G02):

    Claude Desktop <- stdio -> this process <- HTTPS + key -> /mcp on your FitBit Port server

It passes messages through unchanged and holds no data. Settings: `MCP_REMOTE_URL` and
`MCP_REMOTE_KEY` in backend/.env, so the key isn't in Claude's own config file."""

import sys

import anyio
import httpx2
from mcp.client.streamable_http import streamable_http_client
from mcp.server.stdio import stdio_server

from app.config import settings
from app.server_link import LinkError, checked_url

TIMEOUT_S = 60


class _StayUp(httpx2.AsyncHTTPTransport):
    """No connection (Wi-Fi off, the server restarting) fails that one request, not the bridge."""

    async def handle_async_request(self, request: httpx2.Request) -> httpx2.Response:
        try:
            return await super().handle_async_request(request)
        except httpx2.TransportError as exc:
            print(f"MCP bridge: can't reach the server ({type(exc).__name__})", file=sys.stderr)
            return httpx2.Response(503, request=request)


async def _pump(source, target, done: anyio.CancelScope) -> None:
    async for message in source:
        if isinstance(message, Exception):
            print(f"MCP bridge: {type(message).__name__}", file=sys.stderr)
            continue
        await target.send(message)
    done.cancel()


async def bridge(url: str, key: str) -> None:
    headers = {"Authorization": f"Bearer {key}"}
    async with (
        httpx2.AsyncClient(transport=_StayUp(), headers=headers, timeout=TIMEOUT_S, follow_redirects=False) as client,
        streamable_http_client(url, http_client=client, terminate_on_close=False) as (from_server, to_server),
        stdio_server() as (from_claude, to_claude),
        to_claude,  # closed first, or stdio_server waits forever for one more answer
        anyio.create_task_group() as tasks,
    ):
        tasks.start_soon(_pump, from_claude, to_server, tasks.cancel_scope)
        tasks.start_soon(_pump, from_server, to_claude, tasks.cancel_scope)


def main() -> int:
    try:
        url = checked_url(settings.mcp_remote_url, settings.mcp_remote_key, "MCP_REMOTE_URL", "MCP_REMOTE_KEY")
    except LinkError as exc:
        print(f"MCP bridge: {exc} (backend/.env)", file=sys.stderr)
        return 1
    anyio.run(bridge, url + "/mcp", settings.mcp_remote_key.strip())
    return 0


if __name__ == "__main__":
    sys.exit(main())
