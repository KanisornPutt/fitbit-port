# FitBit Port — Requirements: release 0.12.2 (early-warning signal, automatic weekly review)

_Status: **DRAFT 2026-12-14**, awaiting your approval (build planned 2026-12-15). Follows 0.12.1 on its own branch `release-0.12.2`. · Backlog items 13 and 14._

Two parts:

- **Part A** is the early-warning signal. It raises one signal when several overnight vitals drift the wrong way together.
- **Part B** makes the weekly review run by itself once a week and shows it on Insights.

They share nothing except the release, so either can be built or dropped on its own.

---

## Part A — Early-warning signal (backlog 13)

### Background

- **What exists.** Vitals flags each measure on its own (FR-013). A measure is flagged when it is at least 2 SD worse than your 28-night usual for 2 nights in a row. The measures are:
  - resting heart rate (up),
  - HRV (down),
  - skin temperature (up),
  - breathing rate (up),
  - SpO₂ (down).
- **What that misses.** Getting sick usually shows up as several measures drifting **a little** together, before any one of them is far enough out to flag. The flags today only catch a single large jump.
- **On your data** (read-only, 86 nights, a 28-night usual before each night). The rule with each threshold:

  | Rule | How often it would have fired |
  |---|---|
  | ≥ 1 SD worse on 2 or more measures, 2 nights running | about 4% of nights |
  | ≥ 1.5 SD worse on 2 or more measures, 2 nights running | about 1.5% of nights (roughly once every two months) |
  | 3 or more measures together | never in this period |

- **Why not the RH-06 rule.** RH-06 ("clear vs. too weak to tell from chance") tests a correlation over many days, so it can't judge one or two nights. Part A gets the same "don't cry wolf" protection differently, by requiring several measures, a margin and consecutive nights together. The backlog note suggested RH-06, so this is a change from that note.

### Decisions (recommended)

- **D-A1 — Rule.**
  - A night "leans sick" when at least **2 measures** are at least **1.5 SD** worse than your usual, in their worse direction.
  - The signal shows after **2 nights in a row**.
  - Each measure needs a valid usual (at least 7 nights, the same as the flags).
  - A night needs at least 3 of the 5 measures recorded to count.
  - The numbers sit in `config.yaml` (`early_warning:`), so they can be tuned.
- **D-A2 — Two levels.**
  - **"Worth watching":** 2 measures.
  - **"Stronger sign":** 3 or more measures, or 2 measures on 3 nights running.
  - There's no third level and no diagnosis wording. It always says "can be an early sign of getting run-down or ill; rest helps if you feel off".
- **D-A3 — Usual range.** The same baseline as the Vitals flags: 28 nights, ending before the last 14, so a slow slide doesn't pull your usual toward it. The signal and the per-measure flags can't disagree about what "usual" means.
- **D-A4 — Where it shows.**
  - **Today:** one banner at the top of the Health monitor, naming the measures ("Resting heart rate and skin temperature have run above your usual for 2 nights").
  - **Vitals:** the same line above the charts, and a band shading those nights on the charts.
  - **Coach:** sees it (D-A5).
  - It isn't on Insights, which is about patterns, not today.
  - No browser notification.
- **D-A5 — Coach.**
  - `get_day` gets an `early_warning` block (level, measures, nights) when that day has the signal.
  - The morning digest leads with it when it's on.
  - A `playbook.md` line: mention it calmly, suggest rest, lighter training and more sleep, never diagnose, and say it's a sign, not a verdict.
- **D-A6 — Clears itself.** The signal goes away as soon as a night no longer meets the rule. Nothing is stored. It's computed on read like the flags, so there's no "dismiss" button and no history table. The Vitals band shows past signals for the visible range, so you can look back.

### Requirements

- **REW-01 (metrics).** `compute_early_warning(conn, cfg)` returns `{level: null | "watch" | "strong", nights, measures: [{metric, z, direction}], since}` for the latest night. `early_warning_by_day(conn, start, end)` returns the same per night, for the Vitals band and `get_day`. Both reuse `get_metric_series` and the baseline helper.
- **REW-02 (API).** `/api/insights` gains `early_warning` (latest). `/api/vitals` gains `early_warning_days` for its range. The fields are optional, so an older frontend ignores them.
- **REW-03 (coach).** `get_day` gets the `early_warning` block. The digest prompt puts it first when it's on. The playbook gets a line, and the MCP guide's `get_day` example is updated.
- **REW-04 (Today).** A banner in the Health monitor card, using the existing `Note` style (alert icon). Its wording is set by the level. It links to Vitals.
- **REW-05 (Vitals).** The same line above the charts, plus a light band behind the nights with the signal on each vital chart. The band needs a text equivalent for screen readers.
- **REW-06 (demo).** The demo seeds one 3-night drift (resting heart rate and skin temperature up) about three weeks back, so the Vitals band shows. Today stays clear in the demo.
- **REW-07 (tests).**
  - Backend:
    - one measure alone never fires;
    - 2 measures on 1 night don't fire;
    - 2 measures on 2 nights give "watch";
    - 3 measures, or 3 nights, give "strong";
    - a missing usual or too few measures give no signal;
    - the digest and `get_day` carry it.
  - Frontend:
    - the Today banner shows only when the signal is on, with the right wording;
    - the Vitals band and line show.

---

## Part B — Automatic weekly review (backlog 14)

### Background

- **What exists.**
  - The coach already has a **weekly review prompt**: Coach → "Do my weekly review", or the MCP `weekly_review` prompt. It compares this week with last week, goes through the week's tries and may save one pattern as an `insight` note. The Insights "Coach's view" card shows the latest insight.
  - It only runs **when you ask**, and the review itself stays in the chat. Only the insight, if you accept it, is kept.
- **What's different from what's on screen now:**
  - Insights' "This week vs. last week" card is five averages with no story.
  - "What moves your HRV" is patterns over months.
  - The morning digest covers one day.
- **The gap.** A short written review that arrives by itself each week and stays readable afterwards.

### Decisions (recommended)

- **D-B1 — Runs by itself once a week.**
  - It runs on **Monday**, after that morning's sleep sync, using the same trigger as the digest (`maybe_run_digest` → a weekly check).
  - It covers the 7 days Monday–Sunday that just ended, against the week before.
  - If the computer is off on Monday, it runs at the first sync later that week, for the same week. It never runs twice for a week.
  - Settings → Coach gets an on/off switch, on by default, like the digest.
- **D-B2 — What it writes.**
  - A short recap of up to 90 words, plus up to 6 bullets covering:
    - sleep (average, best and worst night, score trend),
    - recovery,
    - resting heart rate and HRV against your usual,
    - active zone minutes and steps against your goals,
    - the week's tries (done, skipped, no answer, without judgement),
    - journal highlights (mood trend, the most-logged factors).
  - It ends with one suggestion for the coming week.
  - It reuses the existing weekly review prompt's data steps, trimmed to fit the digest's turn cap.
- **D-B3 — Where it's kept.**
  - It's saved as a coach note with `kind = "review"` and `source = "weekly"`, and `for_date` set to the week's Monday.
  - No new table: notes already have kind and source.
  - The insight offer (D-B5) stays chat-only.
- **D-B4 — Where it shows.**
  - **Insights:** a "Week in review" card at the top, above the Coach's view. It shows the latest review with its week dates and a "previous weeks" toggle listing up to 8 earlier reviews, collapsed.
  - **Today:** on Monday, one line under the coach's morning note: "Your weekly review is ready", linking to Insights. Other days show nothing.
  - No browser notification. The backlog note suggested one as an option; it's left for the phone-access work (backlog 15), where notifications make more sense.
- **D-B5 — No automatic insight notes.** The automatic review never saves an `insight` note by itself, because saving one needs your yes. Its last bullet may suggest one, and "Discuss in chat" on the card opens the chat with the review, where the normal offer happens.
- **D-B6 — Model and cost.**
  - Sonnet by default, following the digest's model setting (Settings → Coach). One run a week, logged in `chat_usage` as `run_kind = weekly`.
  - Up to 3 attempts in a week if it fails, like the digest's daily cap.

### Requirements

- **RWR-01 (backend run).** A new `app/chat/weekly.py` modelled on `digest.py`:
  - `eligible()` checks that it's on, the week isn't done yet, last night's sleep has synced and attempts are under the cap.
  - `maybe_run_weekly()` is called from the same sync hook as the digest, after it, and never runs at the same time as the digest.
  - It uses `run_logged` with the read-only tools, then `save_coach_note(kind="review", source="weekly", for_date=<Monday>)`.
  - Its state lives in `app_settings` keys (`weekly_last_week`, `weekly_attempts`, `weekly_last_status`).
- **RWR-02 (prompt).** `weekly_auto_prompt(week_start)` in `coach_tools/prompts.py` shares the data steps with `weekly_review`. It's written for a saved note, not a chat: no questions back, no offers to save. Output is checked and trimmed like `format_digest`.
- **RWR-03 (notes).** `kind = "review"` is accepted by the notes API and store, and excluded from the Today coach-notes list and from `get_coach_notes` by default (the coach can ask for it). `source = "weekly"` gets a label.
- **RWR-04 (API).**
  - `GET /api/coach/weekly` returns the latest review, up to 8 earlier ones, and the switch state.
  - `PUT /api/coach/weekly/settings` turns it on or off.
  - `POST /api/coach/weekly/run` runs it now for the last finished week, from Settings → Coach "Run now". This is for trying it out; it still counts toward the week's cap.
- **RWR-05 (Insights card).** "Week in review", described in D-B4. It shows the week range ("Dec 7 – 13"), the recap and the bullets, "Discuss in chat", and a "Previous weeks" disclosure. With no review yet, it says the first one arrives on Monday and offers "Run now".
- **RWR-06 (Today line).** On a Monday with a review for the week just ended, one muted line under the morning note, linking to Insights.
- **RWR-07 (Settings).** The Coach section gets a "Weekly review" switch and "Run now", next to the digest switch, with a status line (last run, or the last error) like the digest's.
- **RWR-08 (demo).** The demo seeds two saved reviews (last week and the week before), written as fixed text, since the coach is off in the demo.
- **RWR-09 (tests).**
  - Backend:
    - it's due on Monday after the sleep sync, catches up later in the week, never runs twice for a week, stops at the cap and is off when switched off;
    - it saves `kind = review`, which stays out of the default notes list;
    - it never runs at the same time as the digest.
  - Frontend:
    - the card shows the latest review and previous weeks, with the empty state and "Run now";
    - the Today line shows on Mondays only;
    - the Settings switch works.

---

## Open questions (my recommendation in bold)

1. **A — Thresholds.** **1.5 SD, 2 measures, 2 nights** (about once every two months on your data), or the looser 1 SD (about 4% of nights)?
2. **A — Include SpO₂?** **Yes, as one of the five**: it is the least sensitive, but costs nothing. Alternatively, leave it out of the signal and keep it only as its own flag.
3. **B — Review day.** **Monday morning**, covering Monday–Sunday, or Sunday evening for the week so far?
4. **B — Keep the manual review?** **Yes**: Coach → "Do my weekly review" stays for a conversation, any week, with the insight offer. The automatic one is the written record.
5. **Both — One release or two?** **One (0.12.2)**, as you asked. Part A is smaller and could ship first if Part B runs long.

## Checks

- [ ] `make check` passes.
- [ ] Part A on a copy of the real database: the signal history over the stored nights matches the rate above; nothing fires on today unless the rule is met.
- [ ] Part B: one real run with "Run now" (after you approve the build); the note reads well and its numbers match the Insights "This week vs. last week" card.
- [ ] Demo: the Vitals band, the Insights "Week in review" card and Settings; `ui-check.js` at 375, 1512 and 1920, light and dark.

## Out of scope

- Any diagnosis, illness name or medical advice.
- Browser or phone notifications (deployment phase, backlog 15).
- A history table for signals; they're computed on read.
- Changing the existing per-measure Vitals flags.
- Monthly reviews.
