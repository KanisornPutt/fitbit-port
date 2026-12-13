"""What is read from the export and how it maps to what the app stores (D-T4, D-T5, RT-03).

The source list (`TYPES[..].sources`) and the mapping (`TYPES`, `EXERCISE_TYPES`, the builders in
`plan.py`) are each one table. Adding a type later is one entry here and one builder there.
"""

from dataclasses import dataclass
from datetime import UTC, date, datetime

from app.health_api.client import LOCAL_TZ

# The wearable's name differs by device ("Fitbit Air", ...): a trailing * matches a prefix.
# Phone sources ("Phone Health Connect", "Phone Health Kit") and other apps are never listed,
# so they are skipped. The real export's result per source is in the build log (RT-09).
WATCH = "Fitbit*"
GHA = "Google Health App"
ANY = "*"  # every source (a trailing * matches any prefix, here the empty one)
PHONE = "Phone "


@dataclass(frozen=True)
class TypeSpec:
    key: str
    folder: str  # folder under "Physical Activity_GoogleData"
    label: str
    columns: tuple[str, ...]  # required header columns
    sources: tuple[str, ...]


def _spec(key, folder, label, columns, sources) -> TypeSpec:
    return TypeSpec(key, folder, label, tuple(columns), tuple(sources))


_TS = ("timestamp", "data source")

TYPES: dict[str, TypeSpec] = {
    t.key: t
    for t in (
        _spec("steps", "Steps", "steps", (*_TS, "steps"), (WATCH,)),
        _spec("distance", "Distance", "distance", (*_TS, "distance"), (WATCH,)),
        # Active energy: the API's daily figure is the sum of every source (all sources matched it on
        # 85 of 85 days of the real export; "Google Health App" alone on 14).
        _spec("active_energy", "Active Energy Burned", "active energy", (*_TS, "Kilocalories"), (ANY,)),
        # Calories: per day, "Google Health App" when it has that day, else the other non-phone
        # sources (see plan.calories_batches); 99 of 109 days matched the API on the real export.
        _spec("calories", "Calories", "total calories", (*_TS, "calories"), (ANY,)),
        _spec("azm", "Active Zone Minutes", "active zone minutes",
              (*_TS, "heart rate zone", "total minutes"), (WATCH, GHA)),
        _spec("tihrz", "Time In Heart Rate Zone", "time in heart-rate zones",
              (*_TS, "heart rate zone type"), (GHA, WATCH)),
        _spec("heart_rate", "Heart Rate", "heart rate", (*_TS, "beats per minute"), (WATCH,)),
        _spec("hrv", "Heart Rate Variability", "overnight HRV readings",
              (*_TS, "root mean square of successive differences milliseconds"), (GHA, WATCH)),
        _spec("d_hrv", "Daily Heart Rate Variability", "heart rate variability",
              (*_TS, "average heart rate variability milliseconds"), (GHA, WATCH)),
        _spec("d_rhr", "Daily Resting Heart Rate", "resting heart rate", (*_TS, "beats per minute"), (GHA, WATCH)),
        _spec("d_spo2", "Daily Oxygen Saturation", "blood oxygen", (*_TS, "average percentage"), (WATCH, GHA)),
        _spec("d_resp", "Daily Respiratory Rate", "breathing rate", (*_TS, "breaths per minute"), (GHA, WATCH)),
        _spec("d_skin", "Daily Sleep Temperature Derivations", "skin temperature",
              (*_TS, "nightly temperature celsius", "baseline temperature celsius"), (GHA, WATCH)),
    )
}
TYPE_FOLDERS = frozenset(t.folder for t in TYPES.values())

SLEEPS_COLUMNS = ("sleep_id", "sleep_type", "minutes_in_sleep_period", "minutes_after_wake_up",
                  "minutes_to_fall_asleep", "minutes_asleep", "minutes_awake", "sleep_start", "sleep_end",
                  "sleep_last_updated")
STAGES_COLUMNS = ("sleep_id", "sleep_stage_type", "sleep_stage_start", "sleep_stage_end")
EXERCISE_COLUMNS = ("exercise_id", "exercise_start", "exercise_end", "activity_name", "exercise_last_updated",
                    "deletion_reason")

# Order the types are imported in (heart rate before sleep: a night's figures come from it).
ORDER = ("steps", "distance", "active_energy", "calories", "azm", "tihrz", "heart_rate", "hrv",
         "d_hrv", "d_rhr", "d_spo2", "d_resp", "d_skin", "sleep", "workouts")
LABELS = {**{k: t.label for k, t in TYPES.items()}, "sleep": "sleep", "workouts": "workouts"}
# What the "new items" of a type are counted in (for the summary line).
COUNTS_ITEMS = {"sleep": "sleeps", "workouts": "workouts"}

# Export activity name (lower case) -> the API's exerciseType. Anything else becomes UPPER_SNAKE.
EXERCISE_TYPES = {
    "outdoor walk": "WALKING", "walk": "WALKING", "treadmill walk": "WALKING",
    "hike": "HIKING",
    "outdoor run": "RUNNING", "run": "RUNNING", "treadmill run": "RUNNING",
    "bike": "BIKING", "outdoor bike": "BIKING",
    "strength training": "STRENGTH_TRAINING",
}


def source_ok(spec: TypeSpec, source: str) -> bool:
    for s in spec.sources:
        if s.endswith("*"):
            if source.startswith(s[:-1]):
                return True
        elif source == s:
            return True
    return False


def parse_utc(ts: str) -> datetime:
    """`2026-12-08T10:15:30Z` (or with fractions) -> aware UTC datetime."""
    return datetime.fromisoformat(ts).astimezone(UTC)


def to_local(ts: str) -> datetime:
    return parse_utc(ts).astimezone(LOCAL_TZ)


def utc_date(ts: str) -> date:
    """Daily files stamp a civil date as midnight UTC: the date is the date part."""
    return date.fromisoformat(ts[:10])
