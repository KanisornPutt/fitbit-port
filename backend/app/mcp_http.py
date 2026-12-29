"""The coach's MCP server over HTTP at `/mcp` (R14-G01), for Claude on another computer.

The same server object as `make mcp`, so tools, prompts and resources can't drift apart. Off
unless `MCP_SHARE_KEY` is set. Every request stands alone (no sessions, plain JSON answers), so
a restart of the server doesn't break a running Claude."""

import logging
from contextlib import asynccontextmanager, contextmanager

from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

from app import share_key
from app.config import settings

PATH = "/mcp"


def _bearer(scope: Scope) -> str:
    for name, value in scope["headers"]:
        if name == b"authorization":
            kind, _, token = value.decode("latin-1").partition(" ")
            return token.strip() if kind.lower() == "bearer" else ""
    return ""


@contextmanager
def _root_logging_kept():
    """The MCP library switches on INFO logging for every library in the process, which would
    write each Google request's address to the server's log. Undo that."""
    root = logging.getLogger()
    level, handlers = root.level, root.handlers[:]
    try:
        yield
    finally:
        root.setLevel(level)
        root.handlers[:] = handlers


class McpEndpoint:
    def __init__(self) -> None:
        self._inner: ASGIApp | None = None

    @asynccontextmanager
    async def running(self):
        """Holds the MCP server open for the app's lifetime; does nothing when it is off."""
        if not share_key.enabled(settings.mcp_share_key):
            yield
            return
        from mcp.server.transport_security import TransportSecuritySettings
        with _root_logging_kept():
            from mcp_server.server import mcp

        inner = mcp.streamable_http_app(
            streamable_http_path=PATH, stateless_http=True, json_response=True,
            # The key does this job: a web page can't send it without asking first (CORS).
            transport_security=TransportSecuritySettings(enable_dns_rebinding_protection=False),
        )
        async with inner.router.lifespan_context(inner):
            self._inner = inner
            try:
                yield
            finally:
                self._inner = None

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if not share_key.matches(_bearer(scope), settings.mcp_share_key, "mcp") or self._inner is None:
            response = JSONResponse({"detail": "Not Found"}, status_code=404)
        elif scope["method"] != "POST":  # no server-to-client stream, no sessions to end
            response = JSONResponse({"detail": "Method Not Allowed"}, status_code=405, headers={"Allow": "POST"})
        else:
            response = self._inner
        await response(scope, receive, send)


endpoint = McpEndpoint()
