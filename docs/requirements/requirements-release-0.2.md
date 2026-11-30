# FitBit Port — Release 0.2 Requirements Specification

_Status: **APPROVED 2026-11-30 · BUILT 2026-11-30 (R2-01…R2-17); R2-18 resolved: stay in Testing for now** (the user accepted every recommendation in §7) · Drafted 2026-11-30 by the orchestrator session · Source: [backlog.md](../backlog.md) (items 12, 13 and the "Redesign build status and follow-ups" list)._

This document turns the open backlog into requirements that can be built and verified. It was approved on 2026-11-30, with every open question in §7 decided. The build follows the delivery plan in §8. Approved requirements are folded into `functional-requirements.md` and `design-system.md` as they ship.

---

## 1. Purpose and context

FitBit Port is a local-only, single-user health dashboard. It syncs Fitbit Air data via the Google Health API into SQLite and shows it in a React dashboard. Release 0.1 ended with:
- the "Field Notes" redesign in the Garden palette;
- light/dark theming;
- a full data-correctness pass.

Journal was deliberately left out of the redesign because the user had a requirement change pending.

Release 0.2 does four things:
1. Rebuilds the **daily journal** into a guided, Apple "State of Mind"-style check-in. This is the user's main ask.
2. Moves the **theme selector** to Settings.
3. Clears the **technical follow-ups** left by the redesign: thresholds duplicated in the frontend, missing API fields, one statistics bug.
4. Improves **goals**: edit/delete, the sleep goal, an active-zone-minutes goal.

**Goal of the journal change:** make daily logging quick and pleasant, and give each note a structure to build from (mood → feelings → causes → note). The same data must keep feeding the existing analytics: recovery calibration (FR-019) and journal correlations (FR-018).

## 2. Scope

**In scope:** the requirements in §4 (R2-01 … R2-18).

**Out of scope for 0.2:**
- The AI Coach (Phase 6: chat panel, `/api/chat`, attach-to-chat). It stays paused until the user raises it.
- CSV export, multi-user support, and hosting beyond localhost.
- New Insights correlations over tags or factors. The data is captured now, but the analysis is a later release; see R2-09.

## 3. Stakeholders, users and constraints

- **The user** is the single user, product owner and approver. They aren't a designer, and they choose visual direction from clickable mockups (see §8).
- **The orchestrator session** (Opus) drafts specs, makes design decisions and reviews results. **Worker sessions** default to Sonnet (Haiku for mechanical work, Opus only for complex work).
- **Constraints:**
  - Local only: data never leaves the machine except for Google Health API sync.
  - Raw sqlite3 (no ORM).
  - The existing Garden tokens and Field Notes components are reused, not reinvented.
  - FR-019's calibration depends on a required daily 1–5 `felt_rating`.

---

## 4. Requirements

Priority uses MoSCoW: **M**ust · **S**hould · **C**ould. Acceptance criteria are checkboxes; a requirement is done when every box can be ticked and verified.

### Epic A — Guided journal check-in _(backlog item 12)_

**R2-01 (M) — Step-by-step check-in flow.**
The journal entry is a 4-step flow: **Mood → Feelings → Factors → Note**.
- Step 1 is required. Steps 2–4 are optional and skippable.
- Each step unlocks after the previous one (steps 2–4 stay hidden or disabled until a mood is picked).
- [x] Steps 2–4 can't be reached before step 1 has a value.
- [x] The user can save at any point after step 1. "Skip" moves forward without selecting anything. _(Skip and Save covered by unit tests, not exercised in the Chrome walk.)_
- [x] The user can go back to any earlier step without losing selections. _(covered by unit tests, not exercised in the Chrome walk.)_
- [x] A progress indicator shows the current step out of 4.
- [x] No validation error shows before the user interacts. Fixes walkthrough finding: "Felt rating is required" shown in amber on load.
- [x] **Layout (decided 2026-11-30 from the clickable mockup `design/mockups/journal-checkin/`): "Progressive."** All four steps sit on one scrolling card, each unlocking in place below the previous, with Save pinned at the bottom. The step bar:
  - is **sticky** at the top of the card (top of the full-screen sheet on phones);
  - marks the **current** step from scroll position (IntersectionObserver, `aria-current="step"`);
  - marks steps **done** as soon as they have a value or are skipped, with a fill that grows with progress, conveyed by a check mark and not by colour alone;
  - **jumps** to a step on tap (smooth scroll, instant under reduced motion, focus moved to the section heading).

  After the first mood pick, Feelings scrolls into view once. The "Wizard" variant was not chosen.

**R2-02 (M) — Overall mood on five named levels.**
Step 1 offers **Unpleasant · Mildly unpleasant · Neutral · Mildly pleasant · Pleasant**. Each is stored as the existing `felt_rating` 1–5 (1 = Unpleasant … 5 = Pleasant).
- [x] No new score column. `felt_rating` stays required and keeps its meaning, so FR-019 and the History-calendar colour rule are unchanged.
- [x] Each level has a label and a visual (face or colour swatch), and is never colour-only.
- [x] Existing entries render with the new labels for their stored 1–5 values.

**R2-03 (M) — Mood tags, grouped by valence, ordered by mood.**
Step 2 offers 24 preset tags in two groups. The level from step 1 decides which group comes first and whether the other is expanded. Every tag stays selectable, so mixed states are possible ("mildly pleasant, a little anxious").
- **Pleasant (12):** content, calm, grateful, energized, happy, relaxed, hopeful, proud, confident, focused, motivated, peaceful.
- **Unpleasant (12):** anxious, stressed, tired, irritable, overwhelmed, sad, lonely, frustrated, worried, restless, bored, drained.
- Ordering by level:
  - Unpleasant: unpleasant group open, pleasant collapsed.
  - Mildly unpleasant: unpleasant first, pleasant visible.
  - Neutral: both visible equally.
  - Mildly pleasant: pleasant first, unpleasant visible.
  - Pleasant: pleasant open, unpleasant collapsed.
- [x] The 10 tags from FR-011a are a subset, so existing entries stay valid with no data migration.
- [x] The server validates against the 24-tag preset and rejects unknown tags with 400 (as FR-011a does today).
- [x] Tags never change the calendar dot colour, which stays tied to `felt_rating` (design-system.md rule).

**R2-04 (M) — Factors affecting today.**
Step 3 offers 14 preset factors, multi-select:
- Health, Sleep, Fitness, Food & drink, Work, Money
- Partner, Family, Friends, Social life
- Self-care, Hobbies, Weather, Travel

Each factor has an icon and a label.
- [x] Stored in a new table `journal_factors (journal_date TEXT NOT NULL, factor TEXT NOT NULL, PRIMARY KEY (journal_date, factor))`, with the same upsert-replace-by-date semantics as `journal_mood_tags`.
- [x] Validated server-side against the preset (400 on unknown).
- [x] Factors carry **no** helped/hurt direction and **no** sub-details in 0.2 (decided in Q1/Q2). Direction is inferred from the mood level when analysed later.

**R2-05 (M) — Habit toggles kept as structured data.**
The existing booleans (caffeine, alcohol, late meal, stress, gym) stay in the `journal` table unchanged, because FR-018 correlations read them.
- [x] They appear as a compact **"Today I had…"** row of tappable chips inside step 3, under the factors (decided in Q3). No native checkboxes.
- [x] FR-018 correlation results are identical before and after the release for the same data. _Verified by the orchestrator 2026-11-30: `metrics/journal_correlation.py` and `metrics/recovery.py` are unchanged in 0.2 (`git diff 7ac248f..HEAD`). The `journal` columns are unchanged (only `journal_factors` was added). No journal rows were written. Live `/api/insights` correlations run on the same 4 entries. The only metrics change, the effective sleep goal, equals the config default while no sleep goal is set._

**R2-06 (M) — Note with a contextual prompt.**
Step 4 is free text. Its placeholder prompt is built from earlier choices, e.g. "What made work stressful?" when the unpleasant tag *stressed* and the factor *Work* are selected. It falls back to "Anything worth remembering about today?".
- [x] The prompt is placeholder text only: never saved, never pre-filled into the note.

**R2-07 (M) — Journal page redesign (Field Notes / Garden).**
The Journal page is the last page not yet redesigned. It joins the system:
- story headline;
- weekly mood chart (labelled axes, Garden tokens);
- the shared planner calendar;
- a **read view** of the selected day, with an "Edit" action that opens the check-in flow for that day.
- [x] The selected calendar day is the only date source. No separate date input, which fixes the walkthrough finding that the form date could disagree with the calendar.
- [x] "Selected" and "today" look clearly different on the calendar.
- [x] Meets design-system.md "Responsive layout" at 375/768/1280/1920/2560, in light and dark, with clean `frontend/scripts/ui-check.js` results: no overflow, contrast ≥4.5:1 (≥3:1 for large text), nothing under 12px, tap targets ≥44px. This fixes redesign follow-up 6. _Verified 2026-11-30: `ui-check` reports 0 on every count for /journal and /today at 768, 1280 and 2560 (light and dark, check-in open and closed), 375 (light and dark), and 1920 (light and dark). Includes the 375 calendar fix `7c67ecd`. A phantom 1.18:1 contrast reading on the selected mood chip was a checker bug (it couldn't parse mid-transition `oklab()` colours), fixed in `4686a6f`; the real value is 15.16:1. A real phone (touch) was not used._

**R2-08 (M) — Today page entry point uses the same flow.**
Today's "How did today feel?" card uses the same check-in component, in a compact form. Today's state shows a read summary once it's logged.
- [x] There is one check-in component, used by Today and Journal. No second form.

**R2-09 (M) — API, MCP and data parity.**
- [x] `POST /api/journal` accepts optional `mood_tags: string[]` (24-preset) and `factors: string[]` (14-preset). `GET /api/journal` returns both, as empty arrays when there are none.
- [x] The MCP `log_journal` tool (FR-029) accepts the same optional `factors`, and its description lists the five mood labels and the presets. Logging from MCP and from the dashboard produce identical rows.
- [x] Tags and factors are stored queryable, so a later release can correlate them with metrics. No Insights change in 0.2.
- [x] Re-check FR-019 calibration and FR-018 correlations for any assumption that a journal entry has only `felt_rating` and the five booleans. Neither may change behaviour. _Verified by the orchestrator 2026-11-30: `metrics/journal_correlation.py` and `metrics/recovery.py` are unchanged in 0.2 (`git diff 7ac248f..HEAD`). The `journal` columns are unchanged (only `journal_factors` was added). No journal rows were written. Live `/api/insights` correlations run on the same 4 entries. The only metrics change, the effective sleep goal, equals the config default while no sleep goal is set._

### Epic B — Settings _(backlog item 13)_

**R2-10 (M) — Theme selector only on Settings.**
- [x] Remove the Auto · Light · Dark control from the sidebar footer (≥768px) and from the top of pages on phones.
- [x] Settings → Appearance is the single place to change it.
- [x] Auto-by-local-time behaviour (19:00–06:59 dark), the saved override and the no-flash boot script are unchanged.
- [x] design-system.md "Theme" criteria are updated from "sidebar footer" to "Settings page".

### Epic C — Data and API follow-ups _(redesign follow-ups 1–3, 7)_

**R2-11 (S) — Summary returns the sleep fields Today needs.**
`/api/summary`'s sleep entry includes `asleep_minutes` and `time_to_bed`.
- [x] Today no longer calls `/api/sleep` just for these fields.

**R2-12 (S) — Vitals usual range comes from the API.**
`/api/vitals` returns, per vital, its usual range (or z-threshold) and which direction is "worse".
- [x] The duplicated constants in `frontend/src/lib/vitalStatus.ts` are removed.
- [x] Today and Vitals still agree, with a test proving it.

**R2-13 (S) — Insights thresholds come from the API.**
`/api/insights` returns its thresholds: correlation minimum (14), sedentary-streak minimum (3), training-load lookback (14 days).
- [x] `frontend/src/components/insights/config.ts` constants are removed.
- [x] The values are still read from `metrics/config.yaml` (NFR-016), not hardcoded in the API.

**R2-14 (M, bug) — Bedtime consistency handles midnight.**
Bedtime/wake variability uses circular statistics, or shifts times past noon by −24h.
- [x] Bedtimes of 23:30 and 00:30 give a spread of about 1h, not about 23h.
- [x] A regression test covers a week that crosses midnight.

### Epic D — Goals _(redesign follow-ups 4–5)_

**R2-15 (S) — Edit and delete goals.**
Add `PATCH /api/goals/{id}` (target) and `DELETE /api/goals/{id}`.
- [x] The Goals page exposes both, and delete asks for confirmation.
- [x] The UI no longer shows the "edit/delete not available yet" notice.

**R2-16 (S) — The sleep goal lives in the goals API.**
`sleep_minutes_per_night` becomes a goal metric (lower bound, higher-is-better). `metrics/config.yaml`'s `sleep.goal_minutes_per_night` stays as the default when no goal is set.
- [x] The Sleep page, Sleep calendar colours and sleep debt read the effective goal (user goal, else the config default).

**R2-17 (C) — Active-zone-minutes goal.**
Add `active_zone_minutes` as a **weekly** goal metric: default 150 min/week (WHO guideline), with daily progress shown toward the weekly total (decided in Q5).
- [x] The Activity zone chart draws the goal line and judges met/not met when a goal exists, and stays neutral otherwise.

### Epic E — Operations

**R2-18 (S) — Stop the weekly sign-in expiry.**
The Google OAuth app runs in **Testing mode**, where refresh tokens expire after about 7 days. This silently stopped all syncing in late November.
- [x] Investigate and document, in the README or a doc, what moving the OAuth consent screen to "In production" means for these Google Health scopes: verification requirements, and token lifetime for a personal unverified app. _Done 2026-11-30: [oauth-testing-mode.md](../guides/oauth-testing-mode.md). Key "Personal mode" quotes re-verified against Google's help page (answer 13464323) by the orchestrator. Health-scope behaviour and token lifetime in unverified production remain **unconfirmed** by Google docs._
- [x] Recommend a path to the user. This is a decision for the user, not an automatic change (Q6). _Recommended 2026-11-30: (1) try **Personal mode** on a throwaway project first (it's irreversible), then use it for the real client; (2) fallback: **In production**, unverified, accepting the warning screen; (3) last resort: stay in Testing with weekly reconnects (already handled by the app). **Decision 2026-11-30: the user chose to stay in Testing mode for now** (option 3: weekly reconnects, which the app handles). Personal mode stays documented as the upgrade path._
- [x] Until it's resolved, keep the existing expiry warnings. The reconnect flow now returns to Settings and auto-syncs (commit `7ac248f`). _Verified 2026-11-30: live callback redirect and Settings notice checked by the orchestrator; the sidebar expiry warning is covered by `Shell.test.tsx`._

---

## 5. Non-functional requirements (0.2-specific)

- **Accessibility:** every new or changed screen passes `frontend/scripts/ui-check.js` at 375/768/1280/1920/2560, in light and dark: contrast ≥4.5:1 (≥3:1 for large text), text ≥12px, tap targets ≥44px, no horizontal overflow. Status and mood are never conveyed by colour alone.
- **Speed of logging:** a full check-in (mood + 2 tags + 1 factor) takes at most 6 taps after opening the card, and saving feels instant (<300 ms locally).
- **Data compatibility:** no destructive migration. Existing `journal` and `journal_mood_tags` rows keep working, and the new table is created idempotently at startup like the existing schema.
- **Privacy:** journal tags, factors and notes stay in local SQLite. MCP keeps exposing summary-level data (FR-037).
- **Quality gates for every requirement:**
  - backend `pytest` and frontend `vitest` pass, plus `tsc -b` and `vite build`;
  - new logic has tests (validation, ordering rules, prompt generation, API parity, circular statistics);
  - each worker commits only its own files.

## 6. Dependencies and order

- **R2-01…R2-09** depend on Q1–Q4 being answered and on a **clickable Journal mockup** being approved (§8). R2-09 (backend/MCP) can start once Q1–Q3 are answered.
- **R2-10, R2-11, R2-14** are independent and can run in parallel with the journal mockup.
- **R2-12 and R2-13** are independent of the journal work.
- **R2-16** should land before R2-17 (same goals-metric plumbing).
- **R2-18** is research plus a user decision, with no code dependency.

## 7. Decisions (open questions resolved 2026-11-30)

The user accepted every recommendation below on 2026-11-30 ("Accept all"). Each row is now a decision.

| # | Question | Decision |
|---|---|---|
| Q1 | Should each factor carry a direction (helped / hurt)? | **No direction in 0.2.** Infer it from the mood level when analysing later. It keeps the check-in fast. Revisit when correlations over factors are built. |
| Q2 | Sub-details per factor (e.g. Health → sick / tired / pain / energized)? | **Not in 0.2.** The contextual note prompt (R2-06) covers the detail. Revisit after a few weeks of real use. |
| Q3 | Where do the five habit toggles (caffeine, alcohol, late meal, stress, gym) go? | **Keep them structured, shown as a compact "Today I had…" chip row inside step 3, under the factors.** FR-018 needs them as booleans, and folding them into factors would break correlations. |
| Q4 | More than one entry per day (morning and evening, like Apple)? | **Keep one entry per date in 0.2** (FR-011). FR-019 calibration assumes one daily rating. Editing the day's entry covers a change of mood. |
| Q5 | Is the active-zone-minutes goal daily or weekly? | **Weekly (150 min, WHO guideline), shown with daily progress.** |
| Q6 | OAuth: move the Google app out of Testing mode? | **Decide after R2-18's investigation.** If verification for the health scopes is heavy, stay in Testing and live with weekly reconnects. |
| Q7 | Are the tag lists (24) and the factor list (14) final? | Proposed by the orchestrator. Adjust freely. Lists are server-validated presets, so changing them later is a small code change, not a migration. |

## 8. Delivery plan (after approval)

1. ~~Approve this doc and answer Q1–Q7.~~ **Done 2026-11-30;** decisions are recorded in §7.
2. **Journal check-in mockup.** A clickable, responsive static mockup of the 4-step flow and the redesigned Journal page, built in `design/mockups/`, light and dark, with real data. The user approves it (or picks between 2 variants), following the user's clickable-mockups preference.
3. **Build, in parallel sessions** (Sonnet by default, each committing only its own files):
   - **Worker A:** backend and MCP for R2-03/04/05/09 (schema, validation, API, MCP).
   - **Worker B:** R2-10 + R2-11 + R2-14 (small, independent).
   - **Worker C:** R2-12 + R2-13 (API thresholds).
   - **Worker D:** R2-15/16/17 (goals).
4. **Journal frontend** (R2-01/02/06/07/08), on top of Worker A's API and the approved mockup.
5. **Verification walk** (Sonnet) in the user's Chrome at full size and on a phone, light and dark, with `ui-check.js`. A polish pass follows if needed.
6. **Docs:** fold approved requirements into `functional-requirements.md` (FR-011, FR-011a, FR-018, FR-029, FR-015, and the goals FRs) and `design-system.md` (Theme, Journal). Mark the backlog items done.

## 9. Traceability

| Backlog source | Requirements | FR / spec updated on completion |
|---|---|---|
| Item 12 — Journal check-in | R2-01 … R2-09 | FR-011, FR-011a, FR-018 (check only), FR-019 (check only), FR-029, FR-034; design-system.md Journal / History calendar |
| Item 13 — Theme selector to Settings | R2-10 | design-system.md "Theme" |
| Follow-up 1 — summary sleep fields | R2-11 | FR-021, FR-022 |
| Follow-ups 2–3 — thresholds from API | R2-12, R2-13 | FR-013, FR-020, FR-024, FR-026 |
| Follow-up 7 / C9 — bedtime midnight bug | R2-14 | FR-015 |
| Follow-up 4 — goals edit/delete, sleep goal | R2-15, R2-16 | FR-021 (goals), FR-023 |
| Follow-up 5 — AZM goal | R2-17 | FR-025 |
| Weekly sign-in expiry (2026-11-30 incident) | R2-18 | FR-004, README |
| Follow-up 6 — JournalForm tap targets | R2-07 | design-system.md |

## 10. Definition of done for Release 0.2

- [x] Every **M** requirement's acceptance criteria are ticked, and every **S** one is ticked or explicitly deferred by the user. _(R2-18's only open item is the user's choice of path.)_
- [x] All quality gates in §5 pass on the combined state. _(Re-checked by the orchestrator: 176 backend, 216 frontend, `tsc -b`, `vite build`.)_
- [x] The verification walk is clean at 375, 768, 1280, 1920 and 2560, in light and dark (see R2-07).
- [x] `functional-requirements.md`, `design-system.md` and `backlog.md` are updated per §9.

---

## 11. Build log (2026-11-30)

Commits in `fitbit-port`:
- `00f1534`: R2-10 (theme selector on Settings only).
- `ce7c3bb`: R2-11, R2-12, R2-13.
- `fe13434`, `c746d21`, `38da1d4`, `d9beb12`: R2-14…R2-17 (bedtime midnight fix, goals edit/delete, sleep goal, active-zone-minutes goal).
- `9547e5b`: journal backend and MCP (R2-03/04/05/09).
- `004498c`, `22971a6`, `8f35d7e`: Journal frontend and Today card; `JournalForm` removed (R2-01/02/06/07/08).
- Follow-up commit (pending at the time of writing): Journal-calendar tap targets at 375px.

Verification:
- 176 backend and 216 frontend tests pass; `tsc` and the production build pass.
- Chrome walk at 1920px confirmed R2-01…R2-07, and that R2-10 holds.
- `ui-check` is clean at 1920 in light and dark on all pages.
- At 375px the Journal calendar cells were 41px, under the 44px target; fixed by the follow-up commit (not re-checked).
- Covered by unit tests only, not walked: Skip, Back with selections kept, Save.
- Not re-walked for 0.2: a real phone and 768/1280/2560 widths.

Open: R2-18 (OAuth Testing-mode expiry investigation and recommendation), plus the unticked "not verified" criteria above.
