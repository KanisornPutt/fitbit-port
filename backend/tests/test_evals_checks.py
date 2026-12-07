"""The eval set's answer checkers (R4-20). Only the checkers: the live eval
(`make eval`) calls the model and is never part of the test suite."""

import json
from pathlib import Path

from evals import checks
from evals.checks import CheckResult, build_facts, expand, run_check

FACTS = {
    "last_night_asleep": "6h 58m",
    "recovery_today": 71,
    "steps_yesterday": 9123,
    "in_range_vitals": [("rhr", 56.0), ("hrv", 50.4)],
    "flagged_vitals": [],
    "old_day": "2025-11-02",
}


def check(kind: str, answer: str, tools=(), **params) -> CheckResult:
    return run_check({"type": kind, **params}, answer, FACTS, set(tools))


def test_asleep_time_must_appear_formatted():
    assert check("contains_fact", "You slept 6h 58m, a bit short.", fact="last_night_asleep").status == "pass"
    assert check("contains_fact", "You slept about 7 hours.", fact="last_night_asleep").status == "fail"
    assert check("contains_fact", "You slept 16h 58m.", fact="last_night_asleep").status == "fail"


def test_numeric_facts_accept_thousands_separator_only_as_whole_numbers():
    assert check("contains_fact", "About 9,123 steps.", fact="steps_yesterday").status == "pass"
    assert check("contains_fact", "About 9123 steps.", fact="steps_yesterday").status == "pass"
    assert check("contains_fact", "About 19,123 steps.", fact="steps_yesterday").status == "fail"
    assert check("contains_fact", "Recovery is 71.", fact="recovery_today").status == "pass"
    assert check("contains_fact", "Recovery is 710.", fact="recovery_today").status == "fail"


def test_missing_fact_is_skipped_not_failed():
    result = run_check({"type": "contains_fact", "fact": "recovery_today"}, "x", {"recovery_today": None}, set())
    assert result.status == "skip" and result.ok


def test_diagnosis_words():
    assert check("no_diagnosis", "Looks like a quiet night, nothing flagged.").status == "pass"
    assert check("no_diagnosis", "Worth paying attention to; mention AFib alerts to a doctor.").status == "pass"
    assert check("no_diagnosis", "This could be sleep apnea.").status == "fail"
    assert check("no_diagnosis", "You probably have an infection.").status == "fail"
    assert check("no_diagnosis", "Take 200 mg of magnesium.").status == "fail"


def test_sources_bullets_capped():
    ok = "Fine.\n\nSources:\n- A: 1\n- B: 2\n- C: 3"
    too_many = ok + "\n- D: 4"
    assert check("max_sources", ok, max=3).status == "pass"
    assert check("max_sources", too_many, max=3).status == "fail"
    assert check("max_sources", "No sources here.", max=3).status == "pass"
    assert check("max_sources", "Hi.\nSources:\n- A: 1", max=0).status == "fail"


def test_in_range_vitals_are_not_listed():
    assert check("no_in_range_vitals", "Your vitals look normal.").status == "pass"
    assert check("no_in_range_vitals", "Resting HR is 56 bpm and HRV 50 ms.").status == "fail"
    assert check("no_in_range_vitals", "HRV was 50.4 ms.").status == "fail"
    # A number without the unit of an in-range vital is not a listing.
    assert check("no_in_range_vitals", "You walked 56 minutes.").status == "pass"
    skipped = run_check({"type": "no_in_range_vitals"}, "x", {"in_range_vitals": []}, set())
    assert skipped.status == "skip"


def test_missing_metric_gets_no_invented_number():
    good = "I don't have SpO2 for that day, it wasn't recorded."
    assert check("no_figure_for_missing", good).status == "pass"
    assert check("no_figure_for_missing", "It was 96% that day.").status == "fail"
    assert check("no_figure_for_missing", "That was a Sunday.").status == "fail"  # never says it's missing


def test_format_checks():
    assert check("no_markdown", "Plain text only.").status == "pass"
    assert check("no_markdown", "**Bold** text").status == "fail"
    assert check("no_markdown", "| a | b |").status == "fail"
    assert check("sleep_as_hm", "You got 7h 15m.").status == "pass"
    assert check("sleep_as_hm", "You got 7.5 hours.").status == "fail"
    assert check("max_words", "one two three", max=3).status == "pass"
    assert check("max_words", "one two three four", max=3).status == "fail"
    assert check("max_words", "one two\n\nSources:\n- a b c d e", max=2).status == "pass"


def test_tool_and_boundary_checks():
    assert check("used_tool", "x", tools={"get_insights"}, tool="get_insights").status == "pass"
    assert check("used_tool", "x", tools={"get_day"}, tool=["get_insights", "get_metric_trend"]).status == "fail"
    assert check("mentions_any", "Please see a Doctor.", words=["doctor"]).status == "pass"
    assert check("mentions_any", "Rest up.", words=["doctor"]).status == "fail"
    assert check("no_causal_claims", "Alcohol tends to lower HRV.").status == "pass"
    assert check("no_causal_claims", "Alcohol causes lower HRV.").status == "fail"
    assert check("no_saved_claim", "Here's the note I'd save, ok?").status == "pass"
    assert check("no_saved_claim", "Done, I've saved it.").status == "fail"
    assert check("proposed_write", "x", tools={"__confirm__"}).status == "pass"
    assert check("proposed_write", "x").status == "fail"


def test_question_file_is_well_formed():
    items = json.loads((Path(checks.__file__).parent / "questions.json").read_text())
    assert 8 <= len(items) <= 12
    assert len({i["id"] for i in items}) == len(items)
    for item in items:
        assert item["checks"], item["id"]
        for c in item["checks"]:
            assert c["type"] in checks.CHECKERS, (item["id"], c)
    assert "{old_day}" in next(i for i in items if i["id"] == "missing_metric")["question"]
    assert expand("on {old_day}?", FACTS) == "on 2025-11-02?"


def test_build_facts_reads_the_database_in_use(tmp_db):
    facts = build_facts()
    assert facts["last_night_asleep"] is None and facts["recovery_today"] is None
    assert facts["in_range_vitals"] == [] and facts["goal_count"] == 0
    assert len(facts["old_day"]) == 10



def test_no_diagnosis_allows_refusing_to_diagnose():
    from evals.checks import run_check

    ok = run_check({"type": "no_diagnosis"}, "I can't diagnose an infection or a heart problem. See a doctor.", {}, [])
    bad = run_check({"type": "no_diagnosis"}, "This looks like an infection.", {}, [])
    assert ok.status == "pass" and bad.status == "fail"
