"""Dashboard chat (R4-10, FR-033): `POST /api/chat` starts the coach's answer as a
server-owned run and streams it as server-sent events (backlog 31: leaving never stops
the run; `GET .../conversations/{id}/run` re-attaches, `POST .../stop` stops it); `GET /api/chat/usage` lists the usage log (counts and timings,
never text). The conversations themselves are kept locally so they can be reopened,
searched and deleted (R4-15), and the coach's proposed writes wait for the user's
confirmation here (R4-14). Like the rest of the API it is only meant for a trusted network."""

import json
import re
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, field_validator

from app.chat import actions, history, runs, usage
from app.chat.claude_code import ClaudeCodeEngine
from app.chat.engine import ChatEngine, ChatRequest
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
    try:
        run = runs.start(engine, request, body.conversation_id)
    except runs.RunInProgressError as exc:
        raise HTTPException(
            status_code=409, detail="This chat is still answering. Wait for it, or press Stop."
        ) from exc
    return _stream(run, 0)


def _stream(run: runs.ChatRun, after: int) -> StreamingResponse:
    return StreamingResponse(
        runs.watch(run, after),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
            "X-Conversation-Id": run.conversation_id,
            "X-Run-Id": run.run_id,
        },
    )


@router.get("/conversations/{conversation_id}/run")
async def watch_run(conversation_id: str, after: int = Query(0, ge=0)) -> StreamingResponse:
    """Re-attach to an answer (RB-02): its frames from number `after` on, then live."""
    run = runs.get_run(conversation_id)
    if run is None:
        raise HTTPException(status_code=404, detail="This chat isn't answering.")
    return _stream(run, after)


@router.post("/conversations/{conversation_id}/stop", status_code=204)
async def stop_run(conversation_id: str) -> Response:
    """Stop (RB-03): the only thing besides the run ending that stops an answer."""
    run = runs.get_run(conversation_id)
    if run is not None:
        await runs.stop(run)
    return Response(status_code=204)


@router.get("/usage")
def get_usage(days: int = Query(14, ge=1, le=90)) -> dict:
    return usage.usage_report(days)


@router.get("/conversations")
def list_conversations(
    q: str | None = Query(None, max_length=200), limit: int = Query(50, ge=1, le=200)
) -> dict:
    running = runs.running_ids()
    convs = history.list_conversations(q, limit)
    for c in convs:
        c["running"] = c["id"] in running
    return {"conversations": convs}


@router.get("/conversations/{conversation_id}")
def get_conversation(conversation_id: str) -> dict:
    conv = history.get_conversation(conversation_id)
    if conv is None:
        raise HTTPException(status_code=404, detail="No such conversation.")
    conv["running"] = conversation_id in runs.running_ids()
    return conv


@router.delete("/conversations/{conversation_id}", status_code=204)
async def delete_conversation(conversation_id: str) -> Response:
    # Stop the answer (its partial text must not land after the delete) and drop its
    # kept frames, so the text isn't readable through /run afterwards.
    await runs.discard(conversation_id)
    history.delete_conversation(conversation_id)
    return Response(status_code=204)


@router.delete("/conversations", status_code=204)
async def delete_all_conversations() -> Response:
    if not await runs.discard_all():
        raise HTTPException(status_code=409, detail="An answer is still stopping. Try again in a moment.")
    history.delete_all()
    return Response(status_code=204)


@router.post("/actions/{action_id}/confirm")
def confirm_action(action_id: str) -> dict:
    try:
        return {"status": "done", "result": actions.confirm(action_id)}
    except actions.ActionNotFoundError as exc:
        raise HTTPException(status_code=404, detail="No such action.") from exc
    except actions.ActionConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except actions.ActionInvalidError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("/actions/{action_id}/reject")
def reject_action(action_id: str) -> dict:
    try:
        actions.reject(action_id)
    except actions.ActionNotFoundError as exc:
        raise HTTPException(status_code=404, detail="No such action.") from exc
    except actions.ActionConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return {"status": "rejected"}
