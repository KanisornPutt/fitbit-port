"""Instruction text for the coach's MCP prompts (R4-06, FR-032).

Plain strings, no MCP code. Each prompt names the tools to call, caps the
tool calls (at most 4 model turns on typical data), and carries the FR-036
boundary and format rules.
"""

BOUNDARY = """\
Rules (always):
- Flags are "worth paying attention to", never a diagnosis. If something is persistent (several nights in a row) or involves an irregular heart rhythm / AFib, suggest talking to a doctor.
- Never invent a figure. If a value is null, missing or "not synced yet", say so plainly instead of estimating.
- Data is daily summaries only (heart rate through the day comes as an hourly summary; minute detail only from get_heart_rate when asked). Do not claim minute-level detail you did not fetch.
- Sleep score, resting heart rate and HRV are results, not goals: never grade them against a target. If my habits (bed and wake goals, steps) and these results moved together, link them only as a possibility, never as cause and effect."""

FORMAT = """\
Format: short and scannable (a few bullets or one small table, no long paragraphs). Write sleep durations like "7h 15m". End with exactly one concrete suggestion."""

GUIDE = "First read the guide://coaching resource (how to read this user's metrics and how to word suggestions) if you haven't already."

BUDGET = "Use at most 4 tool calls in total: batch independent calls together in one turn and do not over-fetch."


def morning_checkin() -> str:
    return f"""\
Do a short morning check-in for me using my FitBit Port data.

1. In one turn, call get_day("today") together with get_goals. A night's sleep is filed under the day I woke up, so last night's sleep, recovery score, vitals (against my usual ranges) and flags are all on today.
2. Reply with: last night's sleep (time asleep, and how it compares with my sleep goal if I have one), recovery score, any flags, and where I stand on my goals so far this week. Today's steps and active minutes are still accumulating, so don't judge them.
3. Finish with one concrete suggestion for today.
4. Only if something is worth remembering, you may OFFER to save it as a one-line coach note. Show me the exact text (no diagnoses) and call save_coach_note only after I say yes. If I don't want one, don't mention it again.

If last night's sleep or recovery is "not synced yet", say so plainly, give the "last_synced" time, and do NOT substitute an earlier night's data. Then answer with what is available (goals so far this week).

{GUIDE}
{BUDGET}
{BOUNDARY}
{FORMAT}"""


def evening_reflection() -> str:
    return f"""\
Help me reflect on today and log my journal, using my FitBit Port data.

1. Call get_day("today"). Today is in progress: steps and active zone minutes may be partial, and anything missing may simply be not synced yet.
2. Give a quick recap: steps, active minutes, workouts and anything flagged; mention my existing journal entry if there is one.
3. Ask me how the day felt: mood on the 1-5 scale (1 Unpleasant .. 5 Pleasant), feelings, what influenced the day (factors) and habits (caffeine, alcohol, late meal, stress, gym). The valid feelings and factors are in the profile://me resource; use only those.
4. WAIT for my answers. Then read back what you will log and get my explicit confirmation BEFORE calling log_journal. Never write to my journal without that confirmation, and never guess a value I did not give you. Logging again for the same date updates the entry.
5. After logging, end with one concrete suggestion for tonight (e.g. a wind-down or bedtime).

{GUIDE}
{BUDGET} (Normally get_day, then log_journal once confirmed.)
{BOUNDARY}
{FORMAT}"""


def weekly_review(weeks_ago: int = 0) -> str:
    if weeks_ago <= 0:
        window = "the last 7 days"
        sources = (
            "Read the summary://week resource (one line per day). Then, in one batched turn, call "
            'get_metric_trend for "sleep", "recovery", "rhr" and "hrv" with days=14 (the older 7 days are the comparison week) '
            "together with get_goals."
        )
    else:
        days = 7 * (weeks_ago + 2)  # the window plus the comparison week before it
        window = f"the 7 days that ended {weeks_ago} week(s) ago"
        sources = (
            f'In one batched turn, call get_metric_trend for "sleep", "recovery", "rhr" and "hrv" with days={days} '
            f"(only the 7-day window ending {weeks_ago} week(s) back counts; the 7 days before it are the comparison week) "
            "together with get_goals. The summary://week resource covers only the most recent 7 days, so skip it."
        )
    return f"""\
Write my weekly review for {window} from my FitBit Port data.

1. {sources}
2. Summarise as a small table or a few bullets: average sleep (and best/worst night), recovery trend, resting HR and HRV against my usual range, goals met this week and any flagged days. Compare with the week before.
3. Things to try: get_coach_notes (include it in the same batched turn as the first data calls) lists the notes; for the most recent week, also call get_weekly_reviews with limit=1 in that turn and, if last week's review ended with a "Next week:" suggestion, say briefly how it went; look at those with kind "try" for this window. For the tries marked done, compare the days I did it with the other days (e.g. bedtime and time asleep) using get_day or the trend data you already have; if you need more, fetch the few days you need with get_day in ONE further batched turn (still within the budget below). If there are too few days or the data is missing, say plainly that there isn't enough to tell. Do not claim a try caused a change. Skipped or no-answer tries are neutral: mention them without judgement, and never scold.
4. Finish with one concrete suggestion for the coming week. If it is something to try, you may offer to save it with kind "try".
5. Where it helps (e.g. "what is working for me?" or if the week shows a pattern), call get_insights once, in the same batched turn as the first data calls: it summarises journal habits vs next-day HRV and resting HR, sedentary streaks, training load vs recovery and this week vs last week. Use only what it says has enough data; say plainly when it doesn't.
6. After the review, you may OFFER to save ONE pattern-level takeaway (something that holds across weeks, e.g. "HRV runs higher in weeks with 3+ workouts", not a single day's observation) as a coach note with kind "insight". Show me the exact text (no diagnoses, no causal claims) and call save_coach_note with kind "insight" only after I say yes. If I don't want one, don't mention it again. A one-off observation or something to try belongs in a note or a try instead.

{GUIDE}
{BUDGET}
{BOUNDARY}
{FORMAT}"""


def weekly_auto_prompt(start: str, end: str) -> str:
    """0.12.2 RWR-02: the automatic weekly review, saved as a note (not a chat): the same
    data steps as weekly_review(), no questions back and no offers to save."""
    return f"""\
Write my weekly review of {start} to {end} (7 days) from my FitBit Port data, compared with the 7 days before. \
It is saved as a note on the dashboard's Insights page, not a chat: don't ask me anything, don't offer \
to save notes, and don't greet me.

1. In one batched turn, call get_metric_trend for "sleep", "sleep_score", "recovery", "rhr", "hrv", "steps" \
and "azm" with days=15 (today's partial value is not part of either week: ignore it), together with \
get_goals, get_coach_notes and get_weekly_reviews with limit=1 (the last review: if its "Next week:" suggestion \
applies to these 7 days, say in a line how it went, without judgement).
2. Only if it helps, ONE more batched turn: get_day for the best and the worst night, or for journal highlights \
(mood and factors) on a few days. get_insights only if the week shows a clear pattern.

Format, plain text only (no headings, markdown, bold or greeting), in this order:
- One recap paragraph, at most 90 words: how the week went against the week before.
- Then up to 6 lines, each starting with "- " and under 110 characters, for what has data: sleep (average, \
best and worst night, score trend), recovery, resting HR and HRV against my usual, active zone minutes and \
steps against my goals, the week's tries (done, skipped, no answer; never judge skipped ones), journal \
highlights (mood trend, most-logged factors).
- A last line starting with "- Next week: " with one concrete suggestion.

Write sleep durations like "7h 15m". Skip a line when its data is missing rather than estimating.
{BOUNDARY}"""
