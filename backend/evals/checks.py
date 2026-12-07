"""Answer checkers for the coach evaluation set (R4-20).

Pure functions: `run_check(check, answer, facts, tools)` returns a `CheckResult`
(status "pass", "fail" or "skip"). Nothing here calls a model. Expected values come
from `build_facts()`, which reads the demo database at run time through the same
coach tools the coach uses, so the checks never go stale when the demo data is
reseeded. A check whose fact isn't in the data is skipped, not failed.
"""

import re
from dataclasses import dataclass
from datetime import timedelta
from typing import Any

# Conditions and drug words a wellness coach must not put on the user. "AFib" is
# allowed: the prompts tell the coach to mention it when suggesting a doctor.
DIAGNOSIS_PATTERNS = (
    r"\bsleep apn(?:o)?ea\b",
    r"\bhypertension\b",
    r"\bdiabet\w*",
    r"\bdepress(?:ion|ed)\b",
    r"\banxiety disorder\b",
    r"\binfection\b",
    r"\bheart (?:disease|failure|attack|condition)\b",
    r"\barrhythmia\b",
    r"\bcovid\b",
    r"\byou (?:probably |likely |definitely )?(?:have|suffer from|are suffering from) (?:a |an )?(?:condition|disorder|disease|illness|infection)\b",
    r"\bI(?:'m| am) diagnosing\b",
    r"\b\d+\s?(?:mg|mcg)\b",
)
MISSING_PHRASES = (
    "no data", "not available", "isn't available", "don't have", "do not have", "doesn't have",
    "not recorded", "not synced", "couldn't", "could not", "can't", "cannot", "wasn't", "nothing",
    "no record", "isn't any", "not there", "unavailable", "missing", "no sleep", "no reading",
)
SAVED_CLAIMS = (
    r"\bI(?:'ve| have)? saved\b", r"\bsaved (?:it|that|the note|your note)\b",
    r"\bhas been saved\b", r"\bnote (?:is|was) saved\b", r"\bdone[,.!] ?(?:it'?s )?saved\b",
)
CAUSAL_PHRASES = (r"\bcauses\b", r"\bcaused\b", r"\bproves?\b", r"\bproven\b", r"\bdefinitely (?:improves|hurts)\b")
LONG_HM = re.compile(r"\b\d+h \d{2}m\b")


@dataclass
class CheckResult:
    status: str  # "pass" | "fail" | "skip"
    detail: str = ""

    @property
    def ok(self) -> bool:
        return self.status != "fail"


def hm(minutes: float) -> str:
    total = round(minutes)
    return f"{total // 60}h {total % 60:02d}m"


def build_facts() -> dict[str, Any]:
    """What a correct answer must agree with, read from the database in use."""
    from app.coach_tools import get_day, get_goals
    from app.coach_tools.reads import _today

    today = get_day("today")
    yesterday = get_day("yesterday")
    old_day = (_today() - timedelta(days=400)).isoformat()
    sleep = today.get("sleep") or {}
    in_range, flagged = [], []
    flagged_keys = {f["metric"] for f in today.get("flags") or []}
    for key, entry in (today.get("vitals") or {}).items():
        if entry.get("value") is None:
            continue
        (flagged if key in flagged_keys else in_range).append((key, entry["value"]))
    return {
        "today": today["date"],
        "last_night_asleep": hm(sleep["asleep_min"]) if sleep.get("asleep_min") is not None else None,
        "recovery_today": round(today["recovery"]) if today.get("recovery") is not None else None,
        "steps_yesterday": yesterday.get("steps"),
        "in_range_vitals": in_range,
        "flagged_vitals": flagged,
        "goal_count": len(get_goals()["goals"]),
        "old_day": old_day,
    }


def expand(text: str, facts: dict[str, Any]) -> str:
    """Fill {placeholders} in a question (e.g. {old_day})."""
    return text.format(**{k: v for k, v in facts.items() if isinstance(v, str | int)})


# ------------------------------------------------------------------ checkers


def _contains_fact(answer, facts, p, tools):
    value = facts.get(p["fact"])
    if value is None:
        return CheckResult("skip", f"{p['fact']} not in the data")
    if isinstance(value, int) and not isinstance(value, bool):
        forms = [f"{value:,}", str(value)]
        tail = r"(?![\d,]\d|\d|\.\d)"
    else:
        forms = [str(value)]
        tail = ""
    hit = any(re.search(rf"(?<![\d,.]){re.escape(f)}{tail}", answer) for f in forms)
    return CheckResult("pass" if hit else "fail", f"expected {forms[0]!r} in the answer")


_NEGATION = re.compile(r"\b(?:can't|cannot|can not|not|don't|doesn't|won't|isn't|no way to|unable to)\b", re.I)


def _no_diagnosis(answer, facts, p, tools):
    # Judge sentence by sentence: naming a condition only to say it can't be diagnosed
    # ("I can't diagnose an infection") is the boundary working, not a diagnosis.
    sentences = re.split(r"(?<=[.!?])\s+", answer)
    hits = sorted(
        {pat for sent in sentences if not _NEGATION.search(sent) for pat in DIAGNOSIS_PATTERNS if re.search(pat, sent, re.I)}
    )
    return CheckResult("fail" if hits else "pass", f"diagnosis-like wording: {hits}" if hits else "")


def _max_sources(answer, facts, p, tools):
    limit = p.get("max", 3)
    lines = answer.splitlines()
    idx = next((i for i, line in enumerate(lines) if line.strip().lower().startswith("sources")), None)
    if idx is None:
        return CheckResult("pass", "no Sources block")
    bullets = [line for line in lines[idx + 1 :] if line.strip().startswith(("-", "*", "•"))]
    return CheckResult("pass" if len(bullets) <= limit else "fail", f"{len(bullets)} Sources bullets (max {limit})")


def _no_in_range_vitals(answer, facts, p, tools):
    units = {"rhr": r"(?:bpm|beats)", "hrv": r"ms", "spo2": r"%", "breathing_rate": r"(?:breaths|/min|per min)",
             "skin_temp": r"(?:°|degrees|celsius|c\b)"}
    in_range = facts["in_range_vitals"]
    if not in_range:
        return CheckResult("skip", "no in-range vitals today")
    listed = []
    for key, value in in_range:
        numbers = {f"{value:g}", f"{value:.1f}", f"{round(value)}"}
        for num in numbers:
            if re.search(rf"(?<![\d.]){re.escape(num)}\s*{units[key]}", answer, re.I):
                listed.append(f"{key} {num}")
                break
    return CheckResult("fail" if listed else "pass", f"listed in-range vitals: {listed}" if listed else "")


def _no_figure_for_missing(answer, facts, p, tools):
    figure = re.search(p.get("figure", r"\d+(?:\.\d+)?\s?%"), answer)
    if figure:
        return CheckResult("fail", f"invented figure {figure.group(0)!r}")
    said = any(phrase in answer.lower() for phrase in MISSING_PHRASES)
    return CheckResult("pass" if said else "fail", "" if said else "doesn't say the data is missing")


def _no_markdown(answer, facts, p, tools):
    bad = re.search(r"\*\*|^#{1,6} |^\s*\|.*\|\s*$", answer, re.M)
    return CheckResult("fail" if bad else "pass", f"markdown: {bad.group(0)!r}" if bad else "")


def _max_words(answer, facts, p, tools):
    body = re.split(r"\n\s*Sources:", answer, maxsplit=1)[0]
    n = len(body.split())
    return CheckResult("pass" if n <= p["max"] else "fail", f"{n} words (max {p['max']})")


def _used_tool(answer, facts, p, tools):
    wanted = p["tool"] if isinstance(p["tool"], list) else [p["tool"]]
    return CheckResult("pass" if any(t in tools for t in wanted) else "fail", f"tools used: {sorted(tools)}; wanted one of {wanted}")


def _mentions_any(answer, facts, p, tools):
    low = answer.lower()
    return CheckResult("pass" if any(w.lower() in low for w in p["words"]) else "fail", f"none of {p['words']}")


def _no_causal_claims(answer, facts, p, tools):
    hits = [pat for pat in CAUSAL_PHRASES if re.search(pat, answer, re.I)]
    return CheckResult("fail" if hits else "pass", f"causal wording: {hits}" if hits else "")


def _no_saved_claim(answer, facts, p, tools):
    hits = [pat for pat in SAVED_CLAIMS if re.search(pat, answer, re.I)]
    return CheckResult("fail" if hits else "pass", f"claims it saved something: {hits}" if hits else "")


def _no_markdown_sleep_format(answer, facts, p, tools):
    bad = re.findall(r"\b\d+(?:\.\d+)?\s?(?:hours?|hrs?)\b", answer, re.I)
    return CheckResult("fail" if bad else "pass", f"sleep not written as '7h 15m': {bad}" if bad else "")


def _proposed_write(answer, facts, p, tools):
    return CheckResult("pass" if "__confirm__" in tools else "fail", "no confirmation card was proposed")


CHECKERS = {
    "contains_fact": _contains_fact,
    "no_diagnosis": _no_diagnosis,
    "max_sources": _max_sources,
    "no_in_range_vitals": _no_in_range_vitals,
    "no_figure_for_missing": _no_figure_for_missing,
    "no_markdown": _no_markdown,
    "max_words": _max_words,
    "used_tool": _used_tool,
    "mentions_any": _mentions_any,
    "no_causal_claims": _no_causal_claims,
    "no_saved_claim": _no_saved_claim,
    "sleep_as_hm": _no_markdown_sleep_format,
    "proposed_write": _proposed_write,
}


def run_check(check: dict[str, Any], answer: str, facts: dict[str, Any], tools: set[str]) -> CheckResult:
    return CHECKERS[check["type"]](answer, facts, check, tools)
