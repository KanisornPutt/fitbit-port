# FitBit Port — Functional Requirements (v0.1)

_Last updated: 2026-11-22_ · Source: [raw/requirements.md](../archive/raw/requirements.md), [raw/architecture-overview.md](../archive/raw/architecture-overview.md)

Each requirement is grounded in the raw source docs — nothing here is invented beyond restating those decisions in testable form. Numbering is stable across revisions; a dropped requirement is marked **Removed**, never reused.

## 1. Authentication & account linking

**FR-001 — Google OAuth 2.0 authorization-code flow.**
The system shall authenticate against the Google Health API using the OAuth 2.0 authorization-code flow, redirecting to `http://localhost:8000/auth/callback`.
- [ ] `/auth/login` redirects the user to Google's consent screen with the four scopes the app uses (`activity_and_fitness`, `health_metrics_and_measurements`, `sleep`, `irn` — all `.readonly`).
- [ ] `/auth/callback` exchanges the authorization code for an access + refresh token.
- [ ] State parameter is validated on callback to prevent CSRF.

**FR-002 — Linked-account verification.**
After obtaining a token, the system shall call `users/me/identity` to confirm the Google account is linked in the Google Health mobile app.
- [ ] A `403 ACCOUNT_NOT_LINKED` response from Google surfaces a clear, actionable error (not a raw stack trace) telling the user to link their account in the Google Health app.

**FR-003 — Encrypted token storage.**
The system shall persist the OAuth token encrypted at rest, preferring the OS keyring with a Fernet-encrypted SQLite fallback.
- [ ] Given no OS keyring is available, when a token is saved, then it is stored as a Fernet-encrypted blob in the `tokens` table, not plaintext.
- [ ] Given a keyring is available, when a token is saved, then it is stored via the OS keyring and never written to SQLite.

**FR-004 — Token refresh & expiry warning.**
The system shall track token age and expose connection status including a reconnect recommendation.
- [ ] `/auth/status` returns `connected`, `expired`, `age_days`, and `reconnect_recommended` (true once `age_days > 6`, since Testing-mode refresh tokens expire ~7 days).
- [ ] The Settings page surfaces a reconnect link once `reconnect_recommended` is true.

## 2. Data sync

**FR-005 — Health API client, one method per data type.**
The system shall provide a typed client method for each data type in the table below (requirements.md §"Data available"): `steps`, `active-zone-minutes`/`time-in-heart-rate-zone`, `distance`, `active-energy-burned`, total calories, `workouts`, `heart-rate`, `daily-resting-heart-rate`, `heart-rate-variability`, `daily-heart-rate-variability`, `daily-heart-rate-zones`, `oxygen-saturation`, `daily-oxygen-saturation`, `daily-respiratory-rate`, `daily-sleep-temperature-derivations`, `sleep` sessions, AFib/irregular-rhythm notifications.
- [ ] Each method converts API timestamps to `Asia/Bangkok`.
- [ ] Each method pages through multi-page responses until exhausted.
- [ ] A `429` response triggers exponential backoff honoring `Retry-After` when present.
- [ ] `heart-rate` records retain the API's `motionContext` attribute (`SEDENTARY` or `ACTIVE`) alongside bpm, matching the `heart_rate.motion_context` column.

**FR-006 — Historical backfill, then incremental sync.**
The system shall perform a one-time historical backfill per data type on first sync, then incremental syncs using a per-data-type `last_synced_at` cursor stored in `sync_state`.
- [ ] Given a data type has no `sync_state` row, when sync runs, then it backfills from the earliest available data.
- [ ] Given a data type has a `sync_state` row, when sync runs, then it fetches only records after `last_synced_at`.

**FR-007 — Idempotent upserts.**
Writes to SQLite shall be upserts keyed on natural identifiers (timestamp, session id), so re-running a sync never creates duplicate rows.
- [ ] Running `/sync/now` twice in succession for the same window results in the same row count as running it once.
- _(2026-11-29, step source rule.)_ `daily_summary.steps` is no longer the sum of raw `steps` records, which double-counted minutes seen by both the Fitbit and the phone (2026-11-27 read 17,982; the watch alone had 9,898). It is rebuilt from `steps_intervals` per local minute, counting each minute once: if the wearable (`FITBIT`) has a record for that minute (it reports 0-step minutes while worn), its count is used; otherwise the phone's (HEALTH_KIT / HEALTH_CONNECT, max across phones). Max-of-sources was rejected because evenly spread phone intervals beat the watch's real per-minute counts around bursts (+~1,400 steps on 11-27). Every steps sync recomputes the dates it touches, so a partial window cannot shrink a day. 2026-11-27 is now 10,175 (9,898 watch + 277 phone-only).

**FR-008 — Scheduled + on-demand sync.**
The system shall run sync automatically on an interval (default 30 minutes, configurable) and on application start, plus on-demand via `POST /sync/now`.

**FR-009 — Per-data-type fault isolation.**
A sync run shall treat each data type independently: if one data type is unavailable or unsupported for this account/device (per architecture-overview.md Phase 1's "verify which data types actually return data for this account/device"), the other data types shall still sync successfully in the same run.
- [ ] Given `daily-respiratory-rate` returns a 404/empty result for this account, when sync runs, then `heart-rate`, `sleep`, and all other data types still complete and persist normally.

## 3. Data storage

**FR-010 — Local SQLite store.**
The system shall store all synced data, auth tokens, and coaching data in a single local SQLite file, with tables: `tokens`, `sync_state`, `daily_summary`, `sleep_sessions`, `heart_rate`, `vitals_daily`, `workouts`, `baselines`, `goals`, `journal`, `coach_notes`.

**FR-011 — Manual daily journal log, including a subjective "felt" rating.**
The system shall let the user log a daily entry (caffeine, alcohol, late meal, stress, gym, a free-text note, **and a 1–5 subjective "felt" rating**) starting from Dashboard v1, so lifestyle data accumulates before the tuning phase needs it.
- [ ] One journal entry per calendar date; re-submitting the same date updates it rather than creating a duplicate.
- [ ] The 1–5 felt rating is required on every entry (not optional), since requirements.md's tuning phase uses it as ground truth to calibrate recovery-score weights (see FR-016).
- _(Release 0.2, 2026-11-30; see requirements-release-0.2.md R2-01…R2-09)_ The entry is made through a 4-step **Progressive** check-in (Mood → Feelings → Factors → Note) on one scrolling card with a sticky, scroll-linked step bar. Step 1 is required; steps 2–4 are optional and skippable. One check-in component serves both Today and Journal. The five habit booleans (caffeine, alcohol, late meal, stress, gym) are unchanged and appear as a "Today I had…" chip row under the factors.
- _(Release 0.2, 2026-11-30; see requirements-release-0.2.md R2-02)_ `felt_rating` 1–5 is labelled **Unpleasant · Mildly unpleasant · Neutral · Mildly pleasant · Pleasant**. No new score column.
- _(Release 0.2, 2026-11-30; see requirements-release-0.2.md R2-04)_ Each entry may carry zero or more of 14 preset **factors** (Health, Sleep, Fitness, Food & drink, Work, Money, Partner, Family, Friends, Social life, Self-care, Hobbies, Weather, Travel), stored in a new table `journal_factors (journal_date TEXT NOT NULL, factor TEXT NOT NULL, PRIMARY KEY (journal_date, factor))`. Factors carry no helped/hurt direction and no sub-details.
- _(Release 0.2, 2026-11-30; see requirements-release-0.2.md R2-09)_ `GET /api/journal/options` returns the mood labels, the 24 mood tags (grouped pleasant/unpleasant) and the 14 factors, so the frontend holds no copy of the presets. `POST /api/journal` accepts optional `mood_tags` and `factors`; `GET /api/journal` returns both (empty arrays when none). Unknown values are rejected with 400.
- _(Release 0.2, 2026-11-30; see requirements-release-0.2.md R2-01)_ **Upsert semantics:** re-submitting a date replaces that date's whole tag and factor sets, so an omitted `mood_tags` or `factors` clears that date's set.

**FR-011a — Named mood tags alongside the felt rating.** _(Added 2026-11-29, from live-review backlog item 4, Apple Health "State of Mind"-inspired. Design settled 2026-11-29 by the orchestrator session.)_
In addition to the required 1–5 `felt_rating` (FR-011), a journal entry may carry zero or more named mood tags from a fixed preset list of 10, split across the pleasant/unpleasant spectrum: **pleasant** — `content`, `calm`, `grateful`, `energized`, `happy`; **unpleasant** — `anxious`, `stressed`, `tired`, `irritable`, `overwhelmed`.
- [ ] This is additive, not a replacement: `felt_rating` stays required and remains the ground truth FR-019 calibrates against. Mood tags are descriptive color/context, not a second scoring axis.
- [ ] Schema: a new `journal_mood_tags` table — `journal_date TEXT NOT NULL, tag TEXT NOT NULL, PRIMARY KEY (journal_date, tag)` — not a JSON column, so tag frequency/correlation stays queryable with plain SQL consistent with the rest of the schema.
- [ ] The server validates each submitted tag against the fixed 10-tag preset list and rejects (400) any tag outside it — the list is fixed, not user-extensible, in this version.
- [ ] `POST /api/journal` accepts an optional `mood_tags: string[]`; `GET /api/journal` returns `mood_tags` per entry (upsert-by-date replaces the full tag set for that date, matching the existing felt_rating/note upsert semantics).
- [ ] The MCP `log_journal` tool (FR-029) and the chat's journaling write path (FR-034) both accept the same optional tag list, so logging from chat and logging from the dashboard calendar stay equivalent.
- [ ] Before building, re-check FR-019's calibration logic and this file's History-calendar color rule (design-system.md) for any assumption that `felt_rating` is a journal entry's only signal — neither should silently break when tags are added.
- _(Release 0.2, 2026-11-30; see requirements-release-0.2.md R2-03)_ **Superseded list:** the preset is now **24 tags**, replacing the old 10 (the 10 are a subset, so no migration). **Pleasant (12):** content, calm, grateful, energized, happy, relaxed, hopeful, proud, confident, focused, motivated, peaceful. **Unpleasant (12):** anxious, stressed, tired, irritable, overwhelmed, sad, lonely, frustrated, worried, restless, bored, drained. The server validates against the 24-tag list. In the check-in, the step-1 mood level decides which group is shown first and which is collapsed; every tag stays selectable. Tags never change the calendar dot colour (still tied to `felt_rating`).
- _(Release 0.2, 2026-11-30; see requirements-release-0.2.md R2-09)_ Factors (FR-011) are stored and validated the same way as tags, in `journal_factors`.

## 4. Metrics & derived insights

**FR-012 — Rolling personal baselines.**
The system shall compute rolling mean/stddev baselines per metric over a configurable window (default 28 days, tunable to 14), requiring a configurable minimum sample size before a baseline is considered valid.

**FR-013 — Anomaly flags.**
The system shall flag a metric as anomalous when it crosses a configurable z-score threshold for a configurable number of consecutive nights, covering: multi-night RHR↑, HRV↓, skin-temp↑, breathing-rate↑ (illness early-warning pattern from requirements.md).
- [ ] Thresholds (z-score cutoff, consecutive-night count) are read from `metrics/config.yaml`, not hardcoded.
- _(Release 0.2, 2026-11-30; see requirements-release-0.2.md R2-12)_ `/api/vitals` returns, per vital, its usual range, the z-threshold and which direction is "worse", so the frontend no longer duplicates them (`vitalStatus.ts` constants removed). Today and Vitals agree, with a test.

**FR-014 — Recovery / readiness score.**
The system shall compute a recovery score as a configurable weighted combination of HRV, resting heart rate, and sleep quality versus personal baseline. This is a locally-computed equivalent of Google's "Readiness" concept, which requirements.md notes is **not exposed by the Health API** and must be built in-house.
- [ ] Weights are read from `metrics/config.yaml`.
- _(2026-12-07, user-approved.)_ **Rescaled so a normal day reads about 70** (like Fitbit/Oura/Whoop readiness) instead of 50. Each component subscore = `clamp(centre + slope × z, 0, 100)` with `centre` 70 and `slope` 12 (`recovery_score.centre` / `.slope` in `metrics/config.yaml`), z still clipped to ±3: an ordinary day is about 70, +2.5σ reaches 100, −3σ is 34. Only the mapping moved; the ranking between days is unchanged by it. **Minimum spread per component:** z is measured against `sd = max(baseline sd, min_sd)` (`recovery_score.min_sd`: resting heart rate 3 bpm, HRV 10 ms, sleep 45 min = 0.75 h), so tiny normal wobbles don't swing the score; e.g. a 1 bpm resting-HR rise on a 1.9 bpm baseline now moves its subscore 12/3 = 4 points, not about 6.3. On the user's data only resting HR is affected (HRV sd ≈ 18 ms, sleep sd ≈ 1.4 h are above their floors). The Today word bands move with the centre at the same z as before (`recovery_score.bands`: Rest day below 58, Go easy today 58–82, Ready to push from 82; a component is worse than usual below 63, better from 77) and are returned with the score as `recovery.scale` on `/api/summary` and `/api/insights`, so the UI never hard-codes them.

**FR-015 — Sleep consistency & debt.**
The system shall compute sleep duration, a rolling sleep-debt figure (default 7-day window), and bedtime/wake-time consistency.
- _(2026-11-29, backlog C8.)_ Sleep aggregates (`/api/sleep` 7d/28d average, 7d debt, 7d bedtime/wake consistency, and the FR-014 recovery sleep input) work per night, keyed by wake date (FR-023). Each night counts once, by its main sleep: the longest session ending that date. Shorter same-date sessions (naps) are listed but never enter the aggregates, which matches the per-date session the Sleep page plots. A window covers the last 7 or 28 night dates. Nights with no synced session are skipped, not counted as 0. Debt = Σ(goal − main sleep) over the synced nights only. The window ends yesterday until today's night has synced, so an in-progress night is never "missing". The API reports `nights_counted_7d` / `nights_counted_28d` and `window_7d` / `window_28d` (start, end, nights) so the UI can say "6 of 7 nights synced".
- _(Release 0.2, 2026-11-30; see requirements-release-0.2.md R2-14, R2-16)_ Bedtime and wake-time consistency use **circular statistics**, so bedtimes of 23:30 and 00:30 are about 1h apart, not about 23h. Sleep debt, the Sleep page, the Sleep calendar colours and the recovery sleep input use the **effective sleep goal**: the user's `sleep_minutes_per_night` goal if set, else `sleep.goal_minutes_per_night` from `metrics/config.yaml`.

**FR-016 — Training load vs. recovery.**
The system shall compare active-minutes/workout load against the recovery trend and flag overreaching (load rising while recovery trend falls). This is a locally-computed equivalent of Google's "Cardio Load" concept, which requirements.md notes is **not exposed by the Health API** and must be built in-house.

**FR-017 — Sedentary pattern detection.**
The system shall detect long inactive stretches (e.g. WFH-day sedentary patterns) from activity data.
- _(2026-11-29, backlog C2.)_ The daily sedentary figure = minutes of the day − minutes inside sleep sessions (naps included, split at midnight) − active-zone minutes. Today counts only the minutes elapsed so far. A day with no synced sleep session is reported as unknown rather than as ~24h sedentary. Known limit: light activity outside active zones still counts as sedentary, so typical days still come out at ~13–18h.
- _(2026-11-29, backlog C2, superseded rule.)_ Sedentary is now counted per minute from intraday data. Sync stores the raw `steps` intervals in `steps_intervals`: the Fitbit's 1-min buckets plus the overlapping Apple Health phone intervals, kept per source. A minute counts as sedentary only when all of these hold: (a) the device was worn, meaning a heart-rate sample or step record exists for that minute (minutes with no data are not counted); (b) it is not inside a sleep session; (c) it has fewer than `sedentary.moving_steps_per_minute` (10) steps, taking the larger per-source count; (d) its peak heart rate is below that day's MODERATE zone floor. A day with no intraday steps or no sleep session is unknown. The alert threshold was retuned from 600 to 800 min (`metrics/config.yaml`). Over 68 live days the median is ~740 min and the old 600 fired on 57 of them.
- _(2026-11-29.)_ The "N days in a row" streak counts only completed days. Today's partial figure is excluded, because it is almost always under the threshold in the morning and reset the streak daily.

**FR-018 — Journal correlation.**
The system shall correlate journal entries (FR-011: caffeine, alcohol, late meal, stress, gym) against next-night HRV/sleep metrics, and shall avoid surfacing a correlation until a configurable minimum sample size is met (to avoid over-reading small n).

**FR-019 — Recovery-score weight calibration against felt rating.**
The tuning process shall calibrate the FR-014 recovery-score weights (HRV/RHR/sleep) by comparing the computed score against the FR-011 daily 1–5 felt rating as ground truth, per requirements.md's tuning-phase process.

**FR-020 — Tunable config, not code, for thresholds.**
All threshold/weight values from FR-012–FR-019 shall live in `metrics/config.yaml`, editable without a code change, and shall be re-tunable periodically (e.g. monthly) per the project's tuning-phase process.

## 5. Backend API surface

**FR-021 — Dashboard-backing REST endpoints.**
The backend shall expose the following endpoints, each backing the corresponding dashboard page/action in section 6: `GET /api/summary` (Today), `GET /api/sleep` (Sleep), `GET /api/vitals` (Vitals trends), `GET /api/trends` (metric trend queries used across pages), `GET /api/insights` (Insights), `GET/POST /api/goals` (goal management), `GET/POST /api/journal` (FR-011's daily log) — in addition to the `/auth/*` endpoints (FR-001–FR-004) and `/sync/now` (FR-008).
- _(Release 0.2, 2026-11-30; see requirements-release-0.2.md R2-15, R2-16, R2-17)_ **Goals:** `PATCH /api/goals/{id}` (change the target) and `DELETE /api/goals/{id}`; the Goals page exposes both, and delete asks for confirmation. New goal metrics: `sleep_minutes_per_night` (lower bound, higher is better) and weekly `active_zone_minutes` (default 150 min/week). `GET /api/goals/series` returns the per-goal progress series. `GET /api/journal/options` is added (FR-011).

## 6. Dashboard UI

**FR-022 — Today page.** Shows recovery score, last night's sleep summary, and RHR/HRV vs. baseline. Backed by `GET /api/summary`.
- _(Release 0.2, 2026-11-30; see requirements-release-0.2.md R2-11)_ `/api/summary`'s sleep entry includes `asleep_minutes` and `time_to_bed`; Today no longer calls `/api/sleep` for them. Today's "How did today feel?" card is the compact check-in (FR-011) and shows a read summary once logged.

**FR-023 — Sleep page.** Shows duration, stages, consistency, and debt. Backed by `GET /api/sleep`.
- [ ] _(Added 2026-11-29, from live-review backlog item 2.)_ The selected-night detail additionally derives and shows **time to bed** (first stage's `start`), **time in bed** (span from first stage `start` to last stage `end`, vs. time actually asleep), and **interruptions** (count and total duration of `AWAKE`-type intervals inside that span, excluding the final wake). All three are computable from `sleep_sessions.payload_json.stages`' existing per-interval `start`/`end`/`type` list — no sync or schema change needed, this is a backend-response and UI change only.
- _(2026-11-29, backlog C1/C6.)_ **Time asleep** excludes every `AWAKE` stage (`asleep_minutes`), so time in bed ≥ time asleep. **Night-date attribution rule: a night belongs to its wake (end) date** — the morning you wake up. Before this fix the Sleep calendar and Recent-sessions list keyed nights by bedtime date while Today's "last night" used the wake date. `/api/sleep` now returns `night_date` (= local `end_time` date) and windows/orders sessions by `end_time`. The Sleep calendar, Recent sessions, Today, sleep debt/averages, and the recovery score's sleep input all use that date. Journal correlation (FR-018) pairs day D's entry with the D+1 `vitals_daily` row, i.e. the night woken up on D+1, so it already follows the same rule. Today's "last night" = the latest session if it ended within the past 20h. Otherwise Today shows the latest session from the past 7 days, labelled with its date.

**FR-024 — Vitals trends page.** Shows 7/28-day lines for HRV, RHR, SpO2, breathing rate, and skin temperature, with anomaly flags overlaid. Backed by `GET /api/vitals` and `GET /api/trends`.
- _(Release 0.2, 2026-11-30; see requirements-release-0.2.md R2-12)_ The usual range, z-threshold and worse-direction come from `/api/vitals` (FR-013).

**FR-025 — Activity page.** Shows steps, active-zone minutes, workouts, and sedentary time.
- [ ] _(Added 2026-11-29, from live-review backlog item 3.)_ The History calendar's per-day shading intensity scales with how far that day's steps were above/below the user's Steps goal (design-system.md's "Activity" color rule), not a flat two-color split. On a day where the goal was exceeded, the day's detail panel lists that day's workouts inline (`workouts` table, already populated by `app/sync/store.py`'s workout upserts — surfacing only, no new sync logic).
- _(Release 0.2, 2026-11-30; see requirements-release-0.2.md R2-17)_ Active-zone minutes have a **weekly goal** (default 150 min/week, WHO guideline) with daily progress toward it. The zone chart draws a pace line for the goal and judges met/not met when a goal exists; with no goal it stays neutral.

**FR-026 — Insights page.** Shows journal-vs-metric correlations (FR-018); this data also feeds the coach (FR-031). Backed by `GET /api/insights`.
- _(Release 0.2, 2026-11-30; see requirements-release-0.2.md R2-13)_ `/api/insights` returns its thresholds (correlation minimum 14, sedentary-streak minimum 3, training-load lookback 14 days), read from `metrics/config.yaml` (NFR-016); `insights/config.ts` constants removed.

**FR-027 — Settings page.** Shows connect/reconnect controls (FR-004) and sync status (FR-006–FR-009).

**FR-028 — Embedded coach chat panel.** The dashboard shall present a persistent chat panel alongside the dashboard pages rather than a separate coach screen.

**FR-028a — History calendar cell density.** _(Added 2026-11-29, from live-review backlog item 1.)_ The Journal/Sleep/Activity History calendar (design-system.md) shall render each day cell as a small colored dot/indicator below the date number plus a short summary label (e.g. a score, or how far above/below goal), not a large flat-color block — current implementation is too much empty space per cell. Exact sizing/typography is a design-system.md concern; this entry records it as a requirement because it reverses a UI decision already shipped in FR-022–FR-025's current calendars.
- [ ] Each dashboard widget (Today/Sleep/Vitals/Activity/Insights) exposes an "Attach to chat" control that pins that widget's currently-displayed metric, date range, and values as explicit context for the next chat message.
- [ ] Pinned context is shown to the user before the message is sent (not sent silently).

## 7. Coach tools module

**FR-029 — Shared tools module.** The system shall implement one Python module (`coach_tools`) exposing: `get_day(date)` (full snapshot for one day — sleep, vitals, activity, journal entry, and recovery/flags once FR-012–FR-014 exist), `get_metric_trend(metric, days)` (time series for any one metric over a range), `get_goals`, `log_journal`, `set_goal`, `save_coach_note` — used by both the MCP server (FR-030) and the in-dashboard chat (FR-033), with no MCP- or Anthropic-specific code inside it.

_Revised 2026-11-23, inspired by [harsh7z/fitbit-air-coach](https://github.com/harsh7z/fitbit-air-coach) (see docs/design/inspiration-and-credits.md): originally 12 narrow functions (`get_today_summary`, `get_sleep`, `get_vitals`, `get_trends`, `get_flags`, `compare_periods`, `get_workouts`, `get_insights`, plus the 4 above), consolidated to 6 — two general reads the agent composes itself (e.g. two `get_metric_trend` calls to compare periods) rather than one narrow tool per question shape._
- _(Release 0.2, 2026-11-30; see requirements-release-0.2.md R2-09)_ `log_journal` accepts an optional `factors` list alongside `mood_tags`, validated by the same shared code as `POST /api/journal`, so MCP and dashboard logging produce identical rows. Its description lists the five mood labels and the tag and factor presets.

## 8. MCP server

**FR-030 — MCP server over local data.** The system shall expose an MCP server (FastMCP, stdio transport) that wraps `coach_tools` and reads only the local SQLite store — never the live Google Health API.

**FR-031 — MCP resources.** The server shall expose `profile://me` (goals, preferences) and `summary://week` as MCP resources.

**FR-032 — MCP prompts.** The server shall expose `morning_checkin`, `evening_reflection`, and `weekly_review` as MCP prompts.

## 9. In-dashboard coach chat

**FR-033 — Agentic chat endpoint.** The backend shall expose a `POST /api/chat` endpoint that runs an agentic loop against `coach_tools`, driven by a spawned headless Claude Code process (Claude Agent SDK) rather than a direct Anthropic API call.
- [ ] Given no pinned widget context, when a user asks a question, then the agent may call any `coach_tools` function needed to answer it.
- [ ] Given pinned widget context (FR-028), when a message is sent, then that context is included alongside whatever the agent additionally fetches.

**FR-034 — Coaching write actions via chat.** The chat shall be able to invoke `log_journal`, `set_goal`, and `save_coach_note` through `coach_tools`, subject to the same data as the MCP server (FR-029).

## 10. Guardrails affecting functional behavior

**FR-035 — Scope minimization.** The system shall request only the four OAuth scopes it actually uses (FR-001), not the full set of scopes the Google Health API offers.

**FR-036 — Medical-advice boundary.** Coaching output (MCP prompts and in-dashboard chat) shall frame flags as "worth paying attention to" rather than diagnostic, and shall direct the user to a doctor for persistent or AFib-related signals.
- [ ] The coach shall never invent a figure for a metric it doesn't have — if a value is missing (not yet synced, or not available for this device), it says so explicitly rather than estimating or guessing. _(Added 2026-11-23, inspired by [harsh7z/fitbit-air-coach](https://github.com/harsh7z/fitbit-air-coach)'s "grounded, never generic" principle.)_

**FR-037 — Summary-level MCP exposure.** The MCP server shall expose summaries by default rather than raw minute-level data, per the project's data-minimization guardrail.
