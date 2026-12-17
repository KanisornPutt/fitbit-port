"""Heart rate through the day (0.13 RD-01): one local day's minutes with their context."""

from datetime import date as date_type

from fastapi import APIRouter, HTTPException, Query

from app.api._queries import today_str
from app.db.session import get_connection
from app.metrics.daytime_hr import clock, load_day

router = APIRouter(prefix="/api", tags=["heart-rate"])


def day_payload(data: dict) -> dict:
    """The /api/heart-rate/day body from `load_day`'s result."""
    return {
        "date": data["date"],
        "minutes": [[clock(t), round(a, 1), mn, mx] for t, a, mn, mx in data["rows"]],
        "sleep": [{"start": clock(b["start"]), "end": clock(b["end"]), "kind": b["kind"]} for b in data["sleep"]],
        "workouts": [
            {
                "id": w["id"],
                "type": w["type"],
                "start": clock(w["start"]),
                "end": clock(w["end"]),
                "name": w["name"],
                "hr": w["hr"],
                "extras": w["extras"],
            }
            for w in data["workouts"]
        ],
        "zones": data["zones"],
        "resting_hr": data["resting_hr"],
        "waking_window": {"start": clock(data["wake"]), "end": clock(data["bed"])},
        "dips": data["dips"],
        "quietest_awake": data["quietest_awake"],
        "minute_detail": data["minute_detail"],
        "last_synced": data["last_synced"],
    }


@router.get("/heart-rate/day")
def heart_rate_day(date: str | None = Query(None, description="YYYY-MM-DD; today when left out")) -> dict:
    today = date_type.fromisoformat(today_str())
    if date is None:
        day = today
    else:
        try:
            day = date_type.fromisoformat(date)
        except ValueError:
            raise HTTPException(status_code=422, detail="date must be YYYY-MM-DD") from None
        if day > today:
            raise HTTPException(status_code=400, detail="date is in the future")
    with get_connection() as conn:
        return day_payload(load_day(conn, day))
