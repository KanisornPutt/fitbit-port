"""Health profile (R11-05): birth date (entered by the user, optional) plus the latest height and
weight Fitbit has, read-only. The birth date picks the age group for the sleep standards (D2, D3)."""

import json
from datetime import date, datetime
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.api._queries import TZ
from app.db.session import get_connection
from app.metrics import heart_load, hr_zones, sleep_quality

router = APIRouter(prefix="/api", tags=["profile"])

BIRTH_KEY = "profile_birth_date"
MAX_AGE = 120
MAX_HR_KEY = "profile_max_hr"
SEX_KEY = heart_load.SEX_KEY


class ProfileUpdate(BaseModel):
    birth_date: date | None = None
    max_hr: int | None = Field(None, ge=hr_zones.MAX_HR_MIN, le=hr_zones.MAX_HR_MAX)
    sex: Literal["female", "male"] | None = None  # for heart load (D-C3); null clears it


def _measure(conn, key: str) -> dict | None:
    rows = conn.execute("SELECT value FROM app_settings WHERE key = ?", (key,)).fetchall()
    if not rows or not rows[0][0]:
        return None
    try:
        data = json.loads(rows[0][0])
    except ValueError:
        return None
    return {"value": data.get("value"), "date": data.get("date")} if isinstance(data, dict) else None


def _profile(conn) -> dict:
    from app.metrics.sleep_nightly import profile_age

    today = datetime.now(TZ).date()
    born, group, source = profile_age(conn, today)
    raw_max = conn.execute("SELECT value FROM app_settings WHERE key = ?", (MAX_HR_KEY,)).fetchone()
    try:
        max_hr = int(float(raw_max[0])) if raw_max and raw_max[0] else None
    except ValueError:
        max_hr = None
    return {
        "birth_date": born.isoformat() if born else None,
        "age": sleep_quality.age_years(born, today),
        "age_group": group,
        "age_group_source": source,
        "max_hr": max_hr,
        "sex": heart_load.profile_sex(conn),
        "max_hr_estimate": hr_zones.estimate_max_hr(born, today),
        "height": _measure(conn, "profile_height"),
        "weight": _measure(conn, "profile_weight"),
    }


@router.get("/profile")
def get_profile() -> dict:
    with get_connection() as conn:
        return _profile(conn)


@router.put("/profile")
def put_profile(body: ProfileUpdate) -> dict:
    today = datetime.now(TZ).date()
    born = body.birth_date
    if born is not None:
        if born > today:
            raise HTTPException(status_code=422, detail="Birth date can't be in the future.")
        if (sleep_quality.age_years(born, today) or 0) > MAX_AGE:
            raise HTTPException(status_code=422, detail=f"Age must be between 0 and {MAX_AGE}.")
    with get_connection() as conn:
        if born is None:
            conn.execute("DELETE FROM app_settings WHERE key = ?", (BIRTH_KEY,))
        else:
            conn.execute(
                "INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (BIRTH_KEY, born.isoformat()),
            )
        if "max_hr" in body.model_fields_set:  # only when the body says so
            if body.max_hr is None:
                conn.execute("DELETE FROM app_settings WHERE key = ?", (MAX_HR_KEY,))
            else:
                conn.execute(
                    "INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                    (MAX_HR_KEY, str(body.max_hr)),
                )
        if "sex" in body.model_fields_set:  # only when the body says so
            if body.sex is None:
                conn.execute("DELETE FROM app_settings WHERE key = ?", (SEX_KEY,))
            else:
                conn.execute(
                    "INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                    (SEX_KEY, body.sex),
                )
        conn.commit()
        return _profile(conn)
