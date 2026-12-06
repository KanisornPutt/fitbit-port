"""Coach notes for the dashboard (R4-08): plain reads and deletes of the
`coach_notes` table. Notes are written by the coach (MCP / chat), never here,
and no model is called."""

from pydantic import BaseModel
from fastapi import APIRouter, HTTPException, Query

from app.chat import digest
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
    digest_enabled: bool


@router.put("/settings")
def put_coach_settings(body: CoachSettingsBody) -> dict:
    digest.set_enabled(body.digest_enabled)
    return digest.settings_payload()
