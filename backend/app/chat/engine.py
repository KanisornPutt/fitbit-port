"""Provider-neutral chat engine interface and the events it streams.

Nothing here knows about Claude Code, so another engine (another provider, or a
scripted fake in tests) only has to implement `ChatEngine.run`.
"""

import json
from collections.abc import AsyncIterator, Callable
from dataclasses import asdict, dataclass, field
from typing import Any, Literal, Protocol

# Writes the coach may only propose in chat; the user confirms each in the app (R4-14).
CONFIRM_TOOLS = ("save_coach_note", "update_coach_note", "set_goal", "log_journal")
WAITING_MESSAGE = "Waiting for the user to confirm in the app; don't retry."

ERROR_CODES = ("rate_limited", "timeout", "engine_unavailable", "engine_error", "busy")
ErrorCode = Literal["rate_limited", "timeout", "engine_unavailable", "engine_error", "busy"]


@dataclass
class ChatRequest:
    message: str
    model: str = "opus"
    context: list[dict[str, Any]] = field(default_factory=list)
    """Pinned dashboard items (FR-028): [{label, metric?, range?, values}]."""
    resume_session_id: str | None = None
    """Engine session of the earlier messages of this conversation, if any."""
    load_earlier: Callable[[], list[dict[str, str]]] | None = field(default=None, repr=False)
    """Reads this conversation's earlier messages ([{role, text}], oldest first) from the
    app's own history. Used only when `resume_session_id` turns out not to exist here."""
    earlier: list[dict[str, str]] = field(default_factory=list, repr=False)
    """Earlier messages to put in the prompt, for a session that can't be resumed."""
    validate_write: Callable[[str, dict[str, Any]], str | None] | None = field(
        default=None, repr=False
    )
    """Checks a proposed write (a `CONFIRM_TOOLS` call) without doing it: returns None
    if it is valid, else a short reason the engine passes back to the model."""


@dataclass
class RunStats:
    """What the usage log records about a run. Counts and timings, never text."""

    model: str | None = None
    num_turns: int | None = None
    duration_ms: int | None = None
    duration_api_ms: int | None = None
    cost_usd: float | None = None
    input_tokens: int | None = None
    output_tokens: int | None = None
    rate_limit_5h: float | None = None
    rate_limit_7d: float | None = None


@dataclass
class TokenEvent:
    text: str
    name = "token"


@dataclass
class ToolEvent:
    tool: str
    summary: str = ""
    name = "tool"


@dataclass
class DoneEvent:
    session_id: str | None
    num_turns: int | None
    cap_reached: bool = False
    terminal_reason: str | None = None
    stats: RunStats | None = None
    name = "done"


@dataclass
class ErrorEvent:
    code: ErrorCode
    message: str
    stats: RunStats | None = None
    name = "error"


@dataclass
class ConfirmEvent:
    """The model asked for a write (`kind` in `CONFIRM_TOOLS`). The engine did NOT run
    it: the chat service stores it as a pending action for the user to confirm."""

    kind: str
    details: dict[str, Any]
    name = "confirm"


ChatEvent = TokenEvent | ToolEvent | ConfirmEvent | DoneEvent | ErrorEvent


class ChatEngine(Protocol):
    def run(self, request: ChatRequest) -> AsyncIterator[ChatEvent]:
        """Stream the answer. Ends with exactly one `DoneEvent` or `ErrorEvent`.
        Cancelling the iteration must stop the underlying work."""
        ...


def event_payload(event: ChatEvent) -> dict[str, Any]:
    """The JSON sent to the browser (no stats; those are for the usage log)."""
    data = asdict(event)
    data.pop("stats", None)
    return data


def sse_frame(event: ChatEvent, extra: dict[str, Any] | None = None) -> str:
    data = {**event_payload(event), **(extra or {})}
    return f"event: {event.name}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"
