"""Dashboard chat (R4-10, FR-033): `POST /api/chat` streams the coach's answer as
server-sent events; `GET /api/chat/usage` lists the usage log. No message or answer
text is ever stored. Like the rest of the API it is only meant for localhost."""

import json
import re
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, field_validator

from app.chat import usage
from app.chat.claude_code import ClaudeCodeEngine
from app.chat.engine import ChatEngine, ChatRequest
from app.chat.service import stream_chat
from app.config import settings

router = APIRouter(prefix="/api/chat", tags=["chat"])

MODELS = ("opus", "sonnet")
MAX_MESSAGE_CHARS = 4000
MAX_CONTEXT_BYTES = 2048
_CONV_ID = re.compile(r"^[A-Za-z0-9_-]{1,64}$")

_engine: ChatEngine = ClaudeCodeEngine()


def get_engine() -> ChatEngine:
    return _engine


class ContextItem(BaseModel):
    """One pinned dashboard item (FR-028)."""

    label: str = Field(min_length=1, max_length=80)
    metric: str | None = Field(default=None, max_length=40)
    range: str | None = Field(default=None, max_length=40)
    values: dict | list


class ChatBody(BaseModel):
    message: str
    conversation_id: str | None = None
    model: str | None = None
    context: list[ContextItem] = Field(default_factory=list, max_length=8)

    @field_validator("message")
    @classmethod
    def _message(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("message must not be empty")
        if len(v) > MAX_MESSAGE_CHARS:
            raise ValueError(f"message must be at most {MAX_MESSAGE_CHARS} characters")
        return v

    @field_validator("conversation_id")
    @classmethod
    def _conversation_id(cls, v: str | None) -> str | None:
        if v is not None and not _CONV_ID.match(v):
            raise ValueError("conversation_id must be 1-64 letters, digits, '-' or '_'")
        return v

    @field_validator("model")
    @classmethod
    def _model(cls, v: str | None) -> str | None:
        if v is not None and v not in MODELS:
            raise ValueError(f"model must be one of {', '.join(MODELS)}")
        return v

    @field_validator("context")
    @classmethod
    def _context_size(cls, v: list[ContextItem]) -> list[ContextItem]:
        size = len(json.dumps([i.model_dump() for i in v], ensure_ascii=False).encode())
        if size > MAX_CONTEXT_BYTES:
            raise ValueError(f"context must be at most {MAX_CONTEXT_BYTES} bytes")
        return v


@router.post("")
async def post_chat(
    body: ChatBody, engine: Annotated[ChatEngine, Depends(get_engine)]
) -> StreamingResponse:
    if not settings.coach_enabled:
        raise HTTPException(status_code=503, detail="The coach is turned off (COACH_ENABLED=false).")
    request = ChatRequest(
        message=body.message,
        model=body.model or settings.coach_model_default,
        context=[i.model_dump(exclude_none=True) for i in body.context],
    )
    return StreamingResponse(
        stream_chat(engine, request, body.conversation_id),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.get("/usage")
def get_usage(days: int = Query(14, ge=1, le=90)) -> dict:
    return usage.usage_report(days)
