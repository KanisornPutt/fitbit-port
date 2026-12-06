"""Coach notes for the dashboard (R4-08): plain reads and deletes of the
`coach_notes` table. Notes are written by the coach (MCP / chat), never here,
and no model is called."""

from fastapi import APIRouter, HTTPException, Query

from app.coach_tools.notes import NoteNotFoundError, delete_coach_note, list_coach_notes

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
