"""Parsers for the Takeout file types. Each takes the raw bytes of one file and
returns (buckets, invalid): `buckets` maps a local civil date ("YYYY-MM-DD") to
records in exactly the shape `app.sync.store` expects from the API client, and
`invalid` counts items that could not be read.

Timestamp rules (see docs/guides/takeout-import.md; unverified against a real export):
  * "MM/dd/yy HH:mm:ss" (the time-series JSON files) is UTC;
  * ISO strings without an offset (sleep, exercise, CSV) are local time;
  * ISO strings with Z or an offset are converted.
Everything is converted to the app's timezone, like the sync does, and a day is
the local civil date.
"""

import csv
import io
import json
from collections import defaultdict
from datetime import UTC, date, datetime, timedelta

from app.health_api.client import LOCAL_TZ

Buckets = dict[str, list[dict]]

_US_FORMATS = ("%m/%d/%y %H:%M:%S", "%m/%d/%Y %H:%M:%S", "%m/%d/%y %H:%M", "%m/%d/%y")
_US_DATE_FORMATS = ("%m/%d/%y", "%m/%d/%Y")


class ParseError(Exception):
    pass


def parse_ts(value) -> datetime:
    s = str(value).strip()
    for fmt in _US_FORMATS:
        try:
            return datetime.strptime(s, fmt).replace(tzinfo=UTC).astimezone(LOCAL_TZ)
        except ValueError:
            continue
    try:
        dt = datetime.fromisoformat(s)
    except ValueError as exc:
        raise ParseError(f"unreadable time {s!r}") from exc
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=LOCAL_TZ)
    return dt.astimezone(LOCAL_TZ)


def civil_date(value) -> date:
    """The calendar day a daily value belongs to (no time-zone shift for plain dates)."""
    s = str(value).strip()
    for fmt in _US_DATE_FORMATS:
        try:
            return datetime.strptime(s, fmt).date()
        except ValueError:
            continue
    try:
        dt = datetime.fromisoformat(s)
    except ValueError as exc:
        raise ParseError(f"unreadable date {s!r}") from exc
    return (dt.astimezone(LOCAL_TZ) if dt.tzinfo else dt).date()


def num(value) -> float | None:
    try:
        if value is None or value == "":
            return None
        f = float(value)
    except (TypeError, ValueError):
        return None
    return f if f == f else None


def _json(data: bytes):
    try:
        return json.loads(data.decode("utf-8-sig"))
    except (ValueError, UnicodeDecodeError) as exc:
        raise ParseError("not valid JSON") from exc


def _items(data: bytes, key: str | None = None) -> list:
    obj = _json(data)
    if isinstance(obj, dict) and key and isinstance(obj.get(key), list):
        return obj[key]
    if not isinstance(obj, list):
        raise ParseError("unexpected layout (expected a list)")
    return obj


def _rows(data: bytes) -> list[dict[str, str]]:
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise ParseError("not valid text") from exc
    reader = csv.DictReader(io.StringIO(text))
    out = []
    for row in reader:
        out.append({(k or "").strip().lower(): (v or "").strip() for k, v in row.items() if k is not None})
    return out


def _pick(row: dict, *names: str) -> str | None:
    for n in names:
        if row.get(n) not in (None, ""):
            return row[n]
    return None


def _day(dt: datetime) -> str:
    return dt.date().isoformat()


# --- JSON ---------------------------------------------------------------------

_LEVELS = {"wake": "AWAKE", "awake": "AWAKE", "restless": "AWAKE", "light": "LIGHT",
           "deep": "DEEP", "rem": "REM", "asleep": "ASLEEP"}


def parse_sleep(data: bytes) -> tuple[Buckets, int]:
    out: Buckets = defaultdict(list)
    invalid = 0
    for s in _items(data, "sleep"):
        try:
            stages = []
            for lv in (s.get("levels") or {}).get("data") or []:
                start = parse_ts(lv["dateTime"])
                level = str(lv["level"]).lower()
                stages.append({"start": start, "end": start + timedelta(seconds=int(lv["seconds"])),
                               "type": _LEVELS.get(level, level.upper())})
            if not stages:
                raise ParseError("no stages")
            stages.sort(key=lambda x: x["start"])
            start = parse_ts(s["startTime"]) if s.get("startTime") else stages[0]["start"]
            end = parse_ts(s["endTime"]) if s.get("endTime") else stages[-1]["end"]
            summary = {}
            for api_key, key in (("minutesInSleepPeriod", "timeInBed"), ("minutesAsleep", "minutesAsleep"),
                                 ("minutesAwake", "minutesAwake")):
                if s.get(key) is not None:
                    summary[api_key] = str(s[key])
            out[_day(end)].append({
                "id": f"takeout-{s['logId']}", "start": start, "end": end,
                "type": "STAGES" if str(s.get("type", "stages")).lower() == "stages" else "CLASSIC",
                "stages": stages, "summary": summary,
            })
        except (ParseError, KeyError, TypeError, ValueError, AttributeError):
            invalid += 1
    return out, invalid


def parse_exercise(data: bytes) -> tuple[Buckets, int]:
    out: Buckets = defaultdict(list)
    invalid = 0
    for e in _items(data):
        try:
            start = parse_ts(e["startTime"])
            end = start + timedelta(milliseconds=int(e.get("duration") or 0))
            name = str(e.get("activityName") or "Workout")
            summary: dict = {}
            if num(e.get("calories")) is not None:
                summary["caloriesKcal"] = num(e["calories"])
            if num(e.get("steps")):
                summary["steps"] = int(num(e["steps"]))
            if num(e.get("averageHeartRate")):
                summary["averageHeartRateBeatsPerMinute"] = int(num(e["averageHeartRate"]))
            km = num(e.get("distance"))
            if km:
                unit = str(e.get("distanceUnit") or "Kilometer").lower()
                factor = 1_609_344 if unit.startswith("mile") else 1_000_000
                summary["distanceMillimeters"] = int(km * factor)
            out[_day(start)].append({
                "id": f"takeout-{e['logId']}", "start": start, "end": end,
                "exercise_type": name.upper().replace(" ", "_"), "display_name": name,
                "metrics_summary": summary,
            })
        except (ParseError, KeyError, TypeError, ValueError, AttributeError):
            invalid += 1
    return out, invalid


def parse_resting_heart_rate(data: bytes) -> tuple[Buckets, int]:
    out: Buckets = defaultdict(list)
    invalid = 0
    for it in _items(data):
        try:
            v = it["value"]
            bpm = num(v.get("value") if isinstance(v, dict) else v)
            if not bpm:  # 0 / blank = no reading that day
                continue
            d = civil_date(v.get("date") if isinstance(v, dict) and v.get("date") else it["dateTime"])
            out[d.isoformat()].append({"date": d, "bpm": bpm})
        except (ParseError, KeyError, TypeError, ValueError, AttributeError):
            invalid += 1
    return out, invalid


def _series(data: bytes):
    for it in _items(data):
        yield parse_ts(it["dateTime"]), num(it["value"])


def parse_steps(data: bytes) -> tuple[Buckets, int]:
    out: Buckets = defaultdict(list)
    invalid = 0
    try:
        for ts, v in _series(data):
            if v and v > 0:  # zero minutes carry no information the totals need
                out[_day(ts)].append({"start": ts, "end": ts + timedelta(minutes=1), "source": "FITBIT",
                                      "count": int(round(v))})
    except (ParseError, KeyError, TypeError, ValueError):
        invalid += 1
    return out, invalid


def parse_distance(data: bytes) -> tuple[Buckets, int]:
    """Values are centimetres per minute (unverified): x10 = the millimetres the sync stores."""
    out: Buckets = defaultdict(list)
    invalid = 0
    try:
        for ts, v in _series(data):
            if v and v > 0:
                out[_day(ts)].append({"start": ts, "end": ts + timedelta(minutes=1), "millimeters": int(round(v * 10))})
    except (ParseError, KeyError, TypeError, ValueError):
        invalid += 1
    return out, invalid


def parse_calories(data: bytes) -> tuple[Buckets, int]:
    """Per-minute total calories, summed to a per-day figure. A local day can span
    two files, so the importer merges these sums across files before writing."""
    sums: dict[str, float] = defaultdict(float)
    invalid = 0
    try:
        for ts, v in _series(data):
            if v:
                sums[_day(ts)] += v
    except (ParseError, KeyError, TypeError, ValueError):
        invalid += 1
    return {d: [{"date": date.fromisoformat(d), "kcal": round(k, 2)}] for d, k in sums.items()}, invalid


# --- CSV -------------------------------------------------------------------------


def _daily_csv(data: bytes, time_cols: tuple[str, ...], value_cols: tuple[str, ...], make) -> tuple[Buckets, int]:
    out: Buckets = defaultdict(list)
    invalid = 0
    for row in _rows(data):
        raw_t, raw_v = _pick(row, *time_cols), _pick(row, *value_cols)
        if raw_t is None and raw_v is None:
            continue
        try:
            v = num(raw_v)
            if v is None or raw_t is None:
                raise ParseError("missing value")
            d = civil_date(raw_t)
            out[d.isoformat()].append(make(d, v))
        except ParseError:
            invalid += 1
    return out, invalid


def parse_hrv(data: bytes) -> tuple[Buckets, int]:
    return _daily_csv(data, ("timestamp", "date"), ("rmssd", "daily_rmssd"),
                      lambda d, v: {"date": d, "milliseconds": v})


def parse_spo2(data: bytes) -> tuple[Buckets, int]:
    return _daily_csv(data, ("timestamp", "date"), ("average_value", "avg_value", "average", "value"),
                      lambda d, v: {"date": d, "average_percentage": v})


def parse_respiratory(data: bytes) -> tuple[Buckets, int]:
    return _daily_csv(data, ("timestamp", "date"), ("daily_respiratory_rate", "breathing_rate", "full_sleep_breathing_rate"),
                      lambda d, v: {"date": d, "breaths_per_minute": v})


def parse_skin_temperature(data: bytes) -> tuple[Buckets, int]:
    """Nightly skin temperature (degrees C). The export has no absolute baseline, so
    only the nightly value is stored."""
    return _daily_csv(data, ("sleep_end", "timestamp", "date", "sleep_start"), ("nightly_temperature",),
                      lambda d, v: {"date": d, "nightly_celsius": v})


def parse_azm(data: bytes) -> tuple[Buckets, int]:
    out: Buckets = defaultdict(list)
    invalid = 0
    for row in _rows(data):
        try:
            t = _pick(row, "date_time", "timestamp")
            zone = _pick(row, "heart_zone_id", "zone", "heart_zone")
            minutes = num(_pick(row, "total_minutes", "minutes"))
            if t is None and zone is None:
                continue
            if t is None or zone is None or minutes is None:
                raise ParseError("missing field")
            ts = parse_ts(t)
            out[_day(ts)].append({"start": ts, "end": ts + timedelta(minutes=1),
                                  "zone": zone.upper().replace(" ", "_"), "minutes": int(minutes)})
        except ParseError:
            invalid += 1
    return out, invalid


PARSERS = {
    "sleep": parse_sleep,
    "workouts": parse_exercise,
    "resting-heart-rate": parse_resting_heart_rate,
    "steps": parse_steps,
    "distance": parse_distance,
    "total-calories": parse_calories,
    "heart-rate-variability": parse_hrv,
    "oxygen-saturation": parse_spo2,
    "respiratory-rate": parse_respiratory,
    "skin-temperature": parse_skin_temperature,
    "active-zone-minutes": parse_azm,
}
