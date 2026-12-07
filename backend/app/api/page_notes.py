"""R4-23: `GET /api/page-notes/{page}` reads the coach's short note for the current coach
day (06:00 local boundary); `POST` makes one when the page opens with none, or a fresh one
with `{force: true}` ("New note", capped per page per day). Generation only ever happens
on POST, never on a schedule."""

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.api.chat import get_engine
from app.chat import page_notes
from app.chat.engine import ChatEngine

router = APIRouter(prefix="/api/page-notes", tags=["coach"])

Page = Literal["journal", "sleep", "vitals", "activity", "insights", "goals"]


class PageNoteBody(BaseModel):
    headline: str = Field(min_length=1, max_length=1000)
    lede: str = Field(default="", max_length=2000)
    numbers: dict[str, str | int | float] = Field(default_factory=dict, max_length=40)
    force: bool = False


@router.get("/{page}")
def get_page_note(page: Page) -> dict:
    return page_notes.get_note(page)


@router.post("/{page}")
async def post_page_note(page: Page, body: PageNoteBody, engine: ChatEngine = Depends(get_engine)) -> dict:
    try:
        return await page_notes.request_note(
            engine, page, body.headline, body.lede, body.numbers, force=body.force
        )
    except page_notes.CapReachedError as exc:
        raise HTTPException(status_code=429, detail=exc.message) from exc
    except page_notes.PageNoteError as exc:
        raise HTTPException(status_code=503, detail=exc.message) from exc
