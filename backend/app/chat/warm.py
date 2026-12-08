"""Warm coach clients (R8-05): one live Claude Code process per active conversation.

Every chat message used to start a fresh Claude Code process (and our MCP tool server)
and resume the session. A `ClaudeSDKClient` kept alive between messages skips that
start-up. The pool is keyed by conversation id; a client is reused only while its
"option fingerprint" (model, local date, playbook text) still matches, is never shared
by two messages at once, and is discarded after any error, timeout or early exit.
"""

import asyncio
import contextlib
import contextvars
import logging
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any

from claude_agent_sdk import ClaudeSDKClient

from app.config import settings

logger = logging.getLogger(__name__)

# Set by the chat service around one message so the engine knows which conversation
# it belongs to (ChatRequest has no such field). Unset = one-shot path.
current_conversation: contextvars.ContextVar[str | None] = contextvars.ContextVar(
    "current_conversation", default=None
)


@dataclass
class RunHolder:
    """What the permission callback of a warm client looks at: the CURRENT message.
    Set before each message, cleared after."""

    run: Any = None
    validate: Any = None


@dataclass
class WarmEntry:
    conversation_id: str
    fingerprint: tuple
    client: Any = None
    holder: RunHolder = field(default_factory=RunHolder)
    busy: bool = True
    last_used: float = field(default_factory=time.monotonic)
    session_id: str | None = None
    """Claude Code session this client is on, once it has answered."""
    cumulative_cost: float | None = None
    """`total_cost_usd` of the last result: the CLI reports it per live session."""


OptionsFactory = Callable[[WarmEntry], Any]


class WarmPool:
    def __init__(self, client_factory: Callable[[Any], Any] = ClaudeSDKClient):
        self._client_factory = client_factory
        self._entries: dict[str, WarmEntry] = {}

    def __len__(self) -> int:
        return len(self._entries)

    def get(self, conversation_id: str) -> WarmEntry | None:
        return self._entries.get(conversation_id)

    async def checkout(
        self, conversation_id: str, fingerprint: tuple,
        make_options: OptionsFactory,
        session_id: str | None = None,
    ) -> WarmEntry | None:
        """A connected, exclusively held entry, or None (busy, no room, or it could
        not start: the caller then uses the one-shot path)."""
        entry = self._entries.get(conversation_id)
        if entry is not None:
            if entry.busy:
                return None
            # A different stored session means another path moved the conversation on.
            same_session = entry.session_id is None or entry.session_id == session_id
            if entry.fingerprint == fingerprint and same_session:
                entry.busy = True
                return entry
            await self.discard(entry)
        if len(self._entries) >= max(1, settings.coach_warm_max):
            idle = [e for e in self._entries.values() if not e.busy]
            if not idle:
                return None
            await self.discard(min(idle, key=lambda e: e.last_used))
        entry = WarmEntry(conversation_id, fingerprint)
        self._entries[conversation_id] = entry  # reserves the slot while connecting
        try:
            entry.client = self._client_factory(make_options(entry))
            await entry.client.connect()
        except BaseException:
            await self.discard(entry)
            raise
        return entry

    def release(self, entry: WarmEntry) -> None:
        entry.holder.run = entry.holder.validate = None
        entry.last_used = time.monotonic()
        entry.busy = False

    async def discard(self, entry: WarmEntry) -> None:
        """Close the client for good (never reused)."""
        if self._entries.get(entry.conversation_id) is entry:
            del self._entries[entry.conversation_id]
        entry.holder.run = entry.holder.validate = None
        client, entry.client = entry.client, None
        if client is not None:
            with contextlib.suppress(BaseException):
                await asyncio.shield(client.disconnect())

    def discard_nowait(self, entry: WarmEntry) -> None:
        asyncio.get_running_loop().create_task(self.discard(entry))

    async def sweep(self, now: float | None = None) -> int:
        """Close idle clients unused for `coach_warm_idle_s`."""
        now = time.monotonic() if now is None else now
        stale = [
            e for e in self._entries.values()
            if not e.busy and now - e.last_used >= settings.coach_warm_idle_s
        ]
        for e in stale:
            await self.discard(e)
        return len(stale)

    async def close_all(self) -> None:
        for e in list(self._entries.values()):
            await self.discard(e)


pool = WarmPool()


async def sweeper(interval_s: float = 30.0, target: WarmPool | None = None) -> None:
    """Background loop started by the app's lifespan."""
    target = target or pool
    while True:
        await asyncio.sleep(interval_s)
        try:
            await target.sweep()
        except Exception:
            logger.exception("warm coach sweep failed")
