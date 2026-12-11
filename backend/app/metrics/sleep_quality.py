"""Sleep breakdown and our own sleep score (release 0.11; R11-02, R11-04, D1-D11).

Pure functions, no DB. `night_metrics` works out one night's figures from its stored
payload (stages, short awakenings) and, for the HR-based ones, the overnight per-minute
heart rate. `score_night` judges those figures: behaviour against the published standards
of the user's age group (NSF 2017, see `sleep_standards` in config.yaml), body signals and
bedtime against the user's own recent nights. The score is ours, not Fitbit's.

Times are the wall-clock local ISO strings the sync stores.
"""

import math
import statistics
from datetime import datetime, timedelta

PART_ORDER = ("duration", "continuity", "restoration", "depth", "regularity")


# -- small helpers -----------------------------------------------------------------------


def _dt(value: str) -> datetime:
    return datetime.fromisoformat(value)


def _mins(a: str, b: str) -> float:
    return (_dt(b) - _dt(a)).total_seconds() / 60


def _naive_minute(value: str) -> str:
    """'YYYY-MM-DDTHH:MM' (the key of heart_rate_minutes) of a local ISO timestamp."""
    return value[:16]


def lin(v: float | None, full: float, zero: float) -> float | None:
    """1.0 at `full`, 0.0 at `zero`, linear between (either direction); None passes through."""
    if v is None:
        return None
    if full < zero:  # lower is better
        return 1.0 if v <= full else 0.0 if v >= zero else (zero - v) / (zero - full)
    return 1.0 if v >= full else 0.0 if v <= zero else (v - zero) / (full - zero)


def age_group(birth_date, today) -> str:
    """`young_adult` (under 26), `adult` (26-64), `older_adult` (65+); `adult` when unknown (D3)."""
    if birth_date is None:
        return "adult"
    age = today.year - birth_date.year - ((today.month, today.day) < (birth_date.month, birth_date.day))
    return "young_adult" if age < 26 else "older_adult" if age >= 65 else "adult"


def age_years(birth_date, today) -> int | None:
    if birth_date is None:
        return None
    return today.year - birth_date.year - ((today.month, today.day) < (birth_date.month, birth_date.day))


def circular_median_minutes(times: list[float]) -> float:
    """Median of clock times (minutes of day) on a 24 h circle: unwrap everything to within
    +-12 h of the circular mean, take the ordinary median there, wrap back."""
    angles = [t / 1440 * 2 * math.pi for t in times]
    mean = (math.atan2(sum(map(math.sin, angles)), sum(map(math.cos, angles))) / (2 * math.pi) * 1440) % 1440
    offsets = [((t - mean + 720) % 1440) - 720 for t in times]
    return (mean + statistics.median(offsets)) % 1440


def _clock(minute_of_day: float) -> str:
    m = round(minute_of_day) % 1440
    h12 = (m // 60) % 12 or 12
    return f"{h12}:{m % 60:02d} {'AM' if m < 720 else 'PM'}"


# -- night metrics (R11-02, R11-03) --------------------------------------------------------


def night_metrics(payload: dict, start: str, end: str, hr_minutes=None, cfg: dict | None = None) -> dict | None:
    """The figures of one night, or None when it has no stages (CLASSIC / empty).

    `payload` is the stored sleep payload; `hr_minutes` an optional iterable of
    (minute 'YYYY-MM-DDTHH:MM', avg_bpm) covering the night. Without it the HR figures are None.
    `cfg` is the `sleep_score` config section (only the sound-sleep constants are read).
    """
    stages = payload.get("stages") or []
    if payload.get("type") not in (None, "STAGES") or not stages:
        return None
    cfg = cfg or {}
    margin = cfg.get("sound_hr_margin_bpm", 5)
    run_need = cfg.get("sound_run_minutes", 10)

    seg = [(x["start"], x["end"], x["type"], _mins(x["start"], x["end"])) for x in stages]
    sleep_idx = [i for i, x in enumerate(seg) if x[2] != "AWAKE"]
    if not sleep_idx:
        return None
    first, last = sleep_idx[0], sleep_idx[-1]
    latency = sum(x[3] for x in seg[:first])  # lights-out AWAKE = time to fall asleep, never an awakening
    inner = seg[first : last + 1]
    waso = sum(x[3] for x in inner if x[2] == "AWAKE")
    full = [x for x in inner if x[2] == "AWAKE" and x[3] >= 5]
    short_stage = [x for x in inner if x[2] == "AWAKE" and x[3] < 5]
    in_bed = _mins(start, end)
    asleep = sum(x[3] for x in seg if x[2] != "AWAKE")
    by_stage = {k: sum(x[3] for x in seg if x[2] == k) for k in ("LIGHT", "DEEP", "REM")}

    # Restlessness: the API's short awakenings plus any AWAKE stage under 5 min. None when the
    # night was stored without short awakenings (before the 0.11 re-fetch): shown as "—".
    short = payload.get("short_awakenings")
    if short is None:
        restless_n = restless_min = None
    else:
        restless_n = len(short) + len(short_stage)
        restless_min = sum(_mins(x["start"], x["end"]) for x in short) + sum(x[3] for x in short_stage)

    start_dt = _dt(start)
    m = {
        "in_bed_min": round(in_bed, 1),
        "asleep_min": round(asleep, 1),
        "latency_min": round(latency, 1),
        "full_awakenings": len(full),
        "full_awakening_min": round(sum(x[3] for x in full), 1),
        "waso_min": round(waso, 1),
        "restless_count": restless_n,
        "restless_min": round(restless_min, 1) if restless_min is not None else None,
        "efficiency_pct": round(asleep / in_bed * 100, 1) if in_bed > 0 else None,
        "deep_pct": round(by_stage["DEEP"] / asleep * 100, 1) if asleep else None,
        "rem_pct": round(by_stage["REM"] / asleep * 100, 1) if asleep else None,
        "bed_minute": start_dt.hour * 60 + start_dt.minute,
        "sleep_hr": None, "low5_bpm": None, "low5_time": None,
        "sound_minutes": None, "time_to_sound_minutes": None, "sound_pct": None,
        "hrv": None,
    }
    m.update(_hr_figures(seg, start, hr_minutes, margin, run_need, asleep))
    return m


def _hr_figures(seg, start: str, hr_minutes, margin: float, run_need: int, asleep: float) -> dict:
    out = {"sleep_hr": None, "low5_bpm": None, "low5_time": None,
           "sound_minutes": None, "time_to_sound_minutes": None, "sound_pct": None}
    if not hr_minutes:
        return out
    hr = dict(hr_minutes)
    asleep_minutes: list[str] = []
    for a, b, kind, _ in seg:
        if kind == "AWAKE":
            continue
        t, stop = _dt(a).replace(second=0, microsecond=0, tzinfo=None), _dt(b).replace(tzinfo=None)
        while t < stop:
            asleep_minutes.append(t.strftime("%Y-%m-%dT%H:%M"))
            t += timedelta(minutes=1)
    asleep_minutes = sorted(set(asleep_minutes))
    series = [(k, hr[k]) for k in asleep_minutes if k in hr]
    if not series:
        return out
    sleep_hr = statistics.fmean(v for _, v in series)
    out["sleep_hr"] = round(sleep_hr, 1)
    if len(series) >= 5:
        best = min(range(len(series) - 4), key=lambda i: statistics.fmean(v for _, v in series[i : i + 5]))
        out["low5_bpm"] = round(statistics.fmean(v for _, v in series[best : best + 5]), 1)
        out["low5_time"] = series[best][0][11:16]
    # Sound sleep (D7): asleep minutes whose HR is at most sleeping average + margin; time to
    # sound sleep = bed time to the first 10 consecutive such minutes.
    calm = {k for k, v in series if v <= sleep_hr + margin}
    out["sound_minutes"] = len(calm)
    out["sound_pct"] = round(len(calm) / asleep * 100, 1) if asleep else None
    run, prev, run_start = 0, None, None
    bed = _dt(start).replace(tzinfo=None)
    for k in asleep_minutes:
        t = datetime.strptime(k, "%Y-%m-%dT%H:%M")
        if k in calm:
            run = run + 1 if prev is not None and t - prev == timedelta(minutes=1) else 1
            run_start = t if run == 1 else run_start
            if run == run_need:
                out["time_to_sound_minutes"] = round((run_start - bed).total_seconds() / 60)
                break
        else:
            run = 0
        prev = t
    return out


# -- score (R11-04) ------------------------------------------------------------------------


def band_for(score: float | None, cfg: dict) -> str | None:
    if score is None:
        return None
    b = cfg["sleep_score"]["bands"]
    return "Great" if score >= b["great_from"] else "Good" if score >= b["good_from"] else "Fair" if score >= b["fair_from"] else "Low"


def _hist(prior: list[dict], key: str, n: int, transform=None) -> list[float]:
    vals = [p.get(key) for p in prior[-n:]]
    vals = [v for v in vals if v is not None]
    return [transform(v) for v in vals] if transform else vals


def _usual_fraction(value, hist: list[float], min_nights: int, min_sd: float, zero_sd: float, better_low: bool):
    """(fraction 0-1, z where positive = worse, median, sd) against the user's own history, or Nones."""
    if value is None or len(hist) < min_nights:
        return None, None, None, None
    med = statistics.median(hist)
    sd = max(statistics.pstdev(hist), min_sd)
    z = (value - med) / sd * (1 if better_low else -1)
    return max(0.0, min(1.0, 1 - max(0.0, z) / zero_sd)), z, med, sd


def _usual_verdict(z: float | None, tol: float, zero_sd: float) -> str | None:
    if z is None:
        return None
    return "Good" if z <= tol else "Low" if z >= zero_sd else "Fair"


def _std_verdict(in_good: bool, in_bad: bool) -> str:
    return "Good" if in_good else "Low" if in_bad else "Fair"


def _domain(lo: float, hi: float, *values) -> list[float]:
    vs = [v for v in values if v is not None]
    return [round(min([lo, *vs]), 1), round(max([hi, *vs]), 1)]


def score_night(
    metrics: dict | None,
    prior_nights: list[dict],
    *,
    goal_minutes: float | None,
    age_group: str,
    cfg: dict,
    age_group_source: str = "default",
) -> dict | None:
    """The `quality` object of the build contract, or None for a night with no stages or
    under `min_night_minutes` asleep. `prior_nights` are the metric dicts of the earlier
    nights, oldest first (each may carry `hrv`, set by the caller from vitals_daily);
    `metrics["hrv"]` is this night's overnight HRV in ms."""
    sc = cfg["sleep_score"]
    if metrics is None or (metrics.get("asleep_min") or 0) < sc["min_night_minutes"]:
        return None
    std = cfg["sleep_standards"][age_group]
    w = sc["weights"]
    min_n, zero_sd, tol = sc["min_nights_usual"], sc["usual_zero_sd"], sc["usual_good_tolerance_sd"]
    ms = sc["min_sd"]
    n60, n30, n14 = sc["usual_window_nights"], sc["sleeping_hr_window_nights"], sc["regularity_window_nights"]

    measures: list[dict] = []
    parts_items: dict[str, list[tuple[float | None, float]]] = {k: [] for k in PART_ORDER}

    def add(measure: dict, part_frac: float | None = None, weight: float = 0, part: str | None = None):
        measures.append(measure)
        if part:
            parts_items[part].append((part_frac, weight))

    def m_std(key, part, label, value, unit, note, good, bad, domain, verdict, extra=None):
        return {"key": key, "part": part, "label": label, "value": value, "unit": unit, "source": "standard",
                "note": note, "good": good, "bad": bad, "usual": None, "domain": domain,
                "verdict": verdict if value is not None else None, "extra": extra}

    def m_usual(key, part, label, value, unit, note, usual, domain, verdict, extra=None, good=None, bad=None):
        return {"key": key, "part": part, "label": label, "value": value, "unit": unit, "source": "usual",
                "note": note, "good": good, "bad": bad, "usual": usual, "domain": domain,
                "verdict": verdict if value is not None else None, "extra": extra}

    # -- duration (35): vs your goal if set, else the age group's lower bound
    target = goal_minutes or std["duration_target_minutes"]
    gap = sc["duration_zero_gap_minutes"]
    asleep = metrics["asleep_min"]
    add(
        m_std("time_asleep", "duration", "Time asleep", asleep, "min",
              f"good ≥ {target / 60:g} h" + (" (your goal)" if goal_minutes else ""),
              [target, max(target + 120, asleep)], [0, target - gap], _domain(0, target + 180, asleep),
              _std_verdict(asleep >= target, asleep <= target - gap)),
        lin(asleep, target, target - gap), w["duration"], "duration",
    )

    # -- continuity (25): latency, awakenings >= 5 min, WASO against the standard; restlessness vs usual
    s = std["latency"]
    v = metrics["latency_min"]
    add(m_std("latency", "continuity", "Time to fall asleep", v, "min", f"good ≤ {s['good_max']} min",
              [0, s["good_max"]], [s["bad_min"], s["bad_min"] + 30], _domain(0, 90, v),
              _std_verdict(v <= s["good_max"], v > s["bad_min"])),
        lin(v, s["good_max"], s["bad_min"]), w["continuity"]["latency"], "continuity")

    s = std["awakenings"]
    v = metrics["full_awakenings"]
    add(m_std("full_awakenings", "continuity", "Full awakenings", v, "count",
              f"good ≤ {s['good_max']} (awake 5 min or more)", [0, s["good_max"]], [s["bad_min"], s["bad_min"] + 2],
              _domain(0, 6, v), _std_verdict(v <= s["good_max"], v >= s["bad_min"]),
              extra=f"{round(metrics['full_awakening_min'])} min awake" if v else None),
        lin(v, s["good_max"], s["bad_min"]), w["continuity"]["awakenings"], "continuity")

    s = std["waso"]
    v = metrics["waso_min"]
    add(m_std("waso", "continuity", "Awake time", v, "min", f"good ≤ {s['good_max']} min",
              [0, s["good_max"]], [s["bad_min"], s["bad_min"] + 30], _domain(0, 90, v),
              _std_verdict(v <= s["good_max"], v >= s["bad_min"])),
        lin(v, s["good_max"], s["bad_min"]), w["continuity"]["waso"], "continuity")

    v = metrics.get("restless_count")
    hist = _hist(prior_nights, "restless_count", n60)
    f, z, med, sd = _usual_fraction(v, hist, min_n, ms["restlessness"], zero_sd, True)
    add(m_usual("restlessness", "continuity", "Restlessness", v, "count", "vs your usual, last 60 nights",
                round(med, 1) if med is not None else None, _hist_domain(hist, v), _usual_verdict(z, tol, zero_sd),
                extra=f"{round(metrics['restless_min'])} min" if metrics.get("restless_min") is not None else None),
        f, w["continuity"]["restlessness"], "continuity")

    # -- restoration (20): sleeping HR (30 nights) and overnight HRV (60 nights) vs your own range
    v = metrics.get("sleep_hr")
    hist = _hist(prior_nights, "sleep_hr", n30)
    f, z, med, sd = _usual_fraction(v, hist, min_n, ms["sleeping_hr"], zero_sd, True)
    add(m_usual("sleeping_hr", "restoration", "Sleeping heart rate", v, "bpm", "vs your usual, last 30 nights; lower is better",
                round(med, 1) if med is not None else None, _hist_domain(hist, v), _usual_verdict(z, tol, zero_sd)),
        f, w["restoration"]["sleeping_hr"], "restoration")

    v = metrics.get("hrv")
    hist_ln = _hist(prior_nights, "hrv", n60, math.log)
    f, z, med, _ = _usual_fraction(math.log(v) if v else None, hist_ln, min_n, ms["hrv_ln"], zero_sd, False)
    hist_ms = [math.exp(x) for x in hist_ln]
    add(m_usual("hrv", "restoration", "Overnight HRV", v, "ms", "vs your usual, last 60 nights; higher is better",
                round(math.exp(med), 1) if med is not None else None, _hist_domain(hist_ms, v), _usual_verdict(z, tol, zero_sd)),
        f, w["restoration"]["hrv"], "restoration")

    # -- depth (10): deep % and REM % against the NSF bands (lab-based, so a small weight)
    s = std["deep_pct"]
    v = metrics["deep_pct"]
    deep_f = None if v is None else 1.0 if v >= s["good_min"] else lin(v, s["good_min"], s["bad_max"])
    add(m_std("deep_pct", "depth", "Deep sleep", v, "%", f"good ≥ {s['good_min']} % of sleep",
              [s["good_min"], 40], [0, s["bad_max"]], [0, 40],
              _std_verdict(v is not None and v >= s["good_min"], v is not None and v <= s["bad_max"])),
        deep_f, w["depth"]["deep"], "depth")

    s = std["rem_pct"]
    v = metrics["rem_pct"]
    if v is None:
        rem_f = None
    elif s["good_min"] <= v <= s["good_max"]:
        rem_f = 1.0
    else:
        rem_f = lin(v, s["good_min"], s["low_floor"]) if v < s["good_min"] else lin(v, s["good_max"], s["bad_min"])
    add(m_std("rem_pct", "depth", "REM sleep", v, "%", f"good {s['good_min']}–{s['good_max']} % of sleep",
              [s["good_min"], s["good_max"]], [s["bad_min"], 60], [0, 60],
              _std_verdict(v is not None and s["good_min"] <= v <= s["good_max"],
                           v is not None and (v >= s["bad_min"] or v <= s["low_floor"]))),
        rem_f, w["depth"]["rem"], "depth")

    # -- regularity (10): bedtime vs the circular median of the previous nights (D11: both ways)
    rg = sc["regularity"]
    bed_hist = [p["bed_minute"] for p in prior_nights[-n14:] if p.get("bed_minute") is not None]
    offset = reg_f = None
    if len(bed_hist) >= sc["min_nights_regularity"]:
        usual_bed = circular_median_minutes(bed_hist)
        offset = ((metrics["bed_minute"] - usual_bed + 720) % 1440) - 720
        reg_f = lin(abs(offset), rg["full_minutes"], rg["zero_minutes"])
    add(m_usual("bedtime", "regularity", "Bedtime", round(offset) if offset is not None else None, "min",
                f"good within ±{rg['full_minutes']} min of your usual", 0, [-180, 180],
                None if offset is None else _std_verdict(abs(offset) <= rg["full_minutes"], abs(offset) >= rg["zero_minutes"]),
                extra=_clock(metrics["bed_minute"]), good=[-rg["full_minutes"], rg["full_minutes"]],
                bad=[rg["zero_minutes"], 180]),
        reg_f, w["regularity"], "regularity")

    # -- not scored: time to sound sleep, sound %, lowest HR (vs your usual), efficiency (standard)
    v = metrics.get("time_to_sound_minutes")
    hist = _hist(prior_nights, "time_to_sound_minutes", n30)
    _, z, med, _ = _usual_fraction(v, hist, min_n, ms["time_to_sound"], zero_sd, True)
    add(m_usual("time_to_sound_sleep", "unscored", "Time to sound sleep", v, "min", "vs your usual, last 30 nights",
                round(med, 1) if med is not None else None, _hist_domain(hist, v), _usual_verdict(z, tol, zero_sd)))

    v = metrics.get("sound_pct")
    hist = _hist(prior_nights, "sound_pct", n30)
    _, z, med, _ = _usual_fraction(v, hist, min_n, ms["sound_pct"], zero_sd, False)
    add(m_usual("sound_pct", "unscored", "Sound sleep", v, "%", "share of sleep with calm heart rate; vs your usual, last 30 nights",
                round(med, 1) if med is not None else None, _hist_domain(hist, v), _usual_verdict(z, tol, zero_sd)))

    v = metrics.get("low5_bpm")
    hist = _hist(prior_nights, "low5_bpm", n30)
    _, z, med, _ = _usual_fraction(v, hist, min_n, ms["sound_hr"], zero_sd, True)
    low_time = metrics.get("low5_time")
    add(m_usual("lowest_hr", "unscored", "Lowest heart rate", v, "bpm", "lowest 5-minute average; vs your usual, last 30 nights",
                round(med, 1) if med is not None else None, _hist_domain(hist, v), _usual_verdict(z, tol, zero_sd),
                extra=f"at {_clock(int(low_time[:2]) * 60 + int(low_time[3:]))}" if low_time else None))

    s = std["efficiency"]
    v = metrics["efficiency_pct"]
    add(m_std("efficiency", "unscored", "Sleep efficiency", v, "%", f"good ≥ {s['good_min']} %",
              [s["good_min"], 100], [0, s["bad_max"]], [60, 100],
              _std_verdict(v is not None and v >= s["good_min"], v is not None and v <= s["bad_max"])))

    # -- totals: a part with no data is left out and the rest rescaled
    parts, got, total = [], 0.0, 0.0
    for key in PART_ORDER:
        items = parts_items[key]
        mx = sum(wt for _, wt in items)
        avail = [(f, wt) for f, wt in items if f is not None]
        if not avail:
            parts.append({"key": key, "points": None, "max": mx})
            continue
        pts = sum(f * wt for f, wt in avail) / sum(wt for _, wt in avail) * mx
        parts.append({"key": key, "points": round(pts, 1), "max": mx})
        got += pts
        total += mx
    score = round(got / total * 100) if total else None

    lost = sorted(
        ((p["max"] - p["points"], p["key"]) for p in parts if p["points"] is not None and p["max"] - p["points"] >= 2),
        reverse=True,
    )

    note = None
    if offset is not None and offset <= -rg["note_threshold_minutes"]:
        bed = metrics["bed_minute"]
        h, mnt = sc["healthy_bedtime_from"].split(":")
        note = "before_10pm" if 12 * 60 <= bed < int(h) * 60 + int(mnt) else "good_change"

    return {
        "score": score,
        "band": band_for(score, cfg),
        "age_group": age_group,
        "age_group_source": age_group_source,
        "parts": parts,
        "most_lost": [k for _, k in lost[:2]],
        "bedtime_offset_minutes": round(offset) if offset is not None else None,
        "bedtime_note": note,
        "measures": measures,
    }


def _hist_domain(hist: list[float], value) -> list[float]:
    vals = [*hist, *([value] if value is not None else [])]
    if not vals:
        return [0, 1]
    lo, hi = min(vals), max(vals)
    pad = (hi - lo) * 0.1 or 1
    return [round(lo - pad, 1), round(hi + pad, 1)]
