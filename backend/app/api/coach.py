"""Coach notes for the dashboard (R4-08): plain reads and deletes of the
`coach_notes` table. Notes are written by the coach (MCP / chat), never here,
and no model is called."""

from typing import Literal

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel

from app.chat import digest, page_notes, weekly
from app.coach_tools.notes import (
    InvalidNoteError,
    NoteNotFoundError,
    delete_coach_note,
    list_coach_notes,
    update_coach_note,
)

router = APIRouter(prefix="/api/coach", tags=["coach"])


@router.get("/notes")
def get_notes(limit: int = Query(30, ge=1, le=100)) -> dict:
    return list_coach_notes(limit)


@router.delete("/notes/{note_id}", status_code=204)
def remove_note(note_id: int) -> None:
    try:
        delete_coach_note(note_id)
    except NoteNotFoundError as exc:
        raise HTTPException(status_code=404, detail="note not found") from exc


class NoteStatus(BaseModel):
    status: str


@router.patch("/notes/{note_id}")
def set_note_status(note_id: int, body: NoteStatus) -> dict:
    """The user's own feedback on a try: done, skipped, or back to open (undo)."""
    try:
        return update_coach_note(note_id, body.status, allow_open=True)
    except NoteNotFoundError as exc:
        raise HTTPException(status_code=404, detail="note not found") from exc
    except InvalidNoteError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.get("/settings")
def get_coach_settings() -> dict:
    return digest.settings_payload()


class CoachSettingsBody(BaseModel):
    """Every field is optional: only the ones sent change."""

    digest_enabled: bool | None = None
    digest_model: Literal["sonnet", "opus"] | None = None
    page_notes_enabled: bool | None = None


@router.put("/settings")
def put_coach_settings(body: CoachSettingsBody) -> dict:
    if body.digest_enabled is not None:
        digest.set_enabled(body.digest_enabled)
    if body.digest_model is not None:
        digest.set_model(body.digest_model)
    if body.page_notes_enabled is not None:
        page_notes.set_enabled(body.page_notes_enabled)
    return digest.settings_payload()


# -- 0.12.2 Part B: the automatic weekly review (RWR-04) ------------------------


@router.get("/weekly")
def get_weekly() -> dict:
    """The latest review, up to 8 earlier ones, and the settings and run state."""
    return weekly.payload()


class WeeklySettingsBody(BaseModel):
    """Every field is optional: only the ones sent change."""

    enabled: bool | None = None
    day: int | None = None  # 0 = Sunday .. 6 = Saturday


@router.put("/weekly/settings")
def put_weekly_settings(body: WeeklySettingsBody) -> dict:
    if body.day is not None:
        try:
            weekly.set_day(body.day)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
    if body.enabled is not None:
        weekly.set_enabled(body.enabled)
    return weekly.payload()


@router.post("/weekly/run", status_code=202)
async def run_weekly_now() -> dict:
    """Write a fresh review of the 7 days ending yesterday, in the background."""
    try:
        weekly.run_now()
    except weekly.WeeklyUnavailable as exc:
        raise HTTPException(status_code=429 if exc.code == "limit" else 409, detail=str(exc)) from exc
    return weekly.payload()
