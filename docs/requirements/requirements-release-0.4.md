# FitBit Port — Release 0.4 Requirements Specification (AI Coach)

_Status: **Phases 1–6 BUILT** (0.4.0 after phase 3, 0.4.1 after phase 3.1, **0.5.0 after phase 6, 2026-12-07**); phase 7 approved 2026-12-07; Q7 (phase order) decided by the user 2026-12-05; Q8 (release cadence) approved 2026-12-06, 0.4.0 tagged after phase 3 and 0.4.1 after phase 3.1; Q1 (Opus), Q2 (6 turns) and Q6 (local Claude Code) decided 2026-12-06; Q5 (digest on by default, Sonnet) decided 2026-12-07; phase 5 approved 2026-12-07; Q3 and Q4 (chat history kept; chat writes with confirmation) decided 2026-12-07; all decisions made, phase 6 starts with panel mockups · Drafted 2026-12-05 by the orchestrator session · Follows [requirements-release-0.3.md](requirements-release-0.3.md) · Visual plan: the "AI Coach Plan" page (private artifact)._

Release 0.4 builds the AI Coach (Phase 6 in the original roadmap, FR-028 … FR-037). It's split into six small phases. Each one ends in something usable, so building can stop after any of them.

## 1. Goals

- **Ask about your own data** in plain language, grounded in your synced numbers.
- **Use as little of the Pro/Max plan as possible.** The coach shares its usage limits with Claude Desktop and Claude Code.
- **Keep data local.** Only prompts and compact tool results go to Anthropic, never the database.

## 2. Scope

**In scope:** R4-01 … R4-16 below, delivered as phases 1–6.

**Out of scope:**
- Proactive or background agent loops, other than the one opt-in daily digest (R4-11).
- Voice input and push notifications.
- Any cloud hosting. The app stays local and single-user.
- A Google Takeout importer for pre-September history. It stays in the backlog.

## 3. Architecture

```
Fitbit Air → Google Health API → sync worker → SQLite → metrics layer
                                                  │
                                            coach_tools  (one module, no MCP/Anthropic code)
                                           ┌──────┴───────┐
                                     MCP server        FastAPI /api/chat
                                     (stdio)           → Claude Code, headless (phase 4)
                                           │                  │  uses the same MCP server
                                     Claude Desktop     Dashboard: digest card, chat panel
```

- **One tool layer.** `coach_tools` is plain Python (FR-029). The MCP server is a thin wrapper over it. The dashboard's chat engine reaches the tools through that same MCP server, so there's a single list of tools and a single set of descriptions.
- **What leaves the machine:** the question, any pinned widget numbers, and tool results. All of these are summary-level (FR-037). The SQLite file, tokens and raw minute data never leave.
- **Billing:** the engine drives the locally installed Claude Code, which is signed in with the user's Pro/Max account. There is no Anthropic API key (Q6, and see spike R4-09).

## 4. Phases and requirements

MoSCoW priority. Sizes are in worker sessions: S is about one, M about two to three.

### Phase 1 — Read tools in Claude Desktop (S)

**R4-01 (M) — `get_day(date)`.** One day's snapshot:
- sleep (time asleep, stages, bed/wake times), vitals with their usual ranges, steps, active-zone minutes and workouts;
- the journal entry (mood, feelings, factors, note);
- recovery score and anomaly flags.
- [ ] Missing values are returned as `null` with a `missing` list explaining why (not synced yet, or not measured), never as `0` (FR-036).
- [ ] Output is a compact JSON object, targeted at under 2 KB for a typical day.

**R4-02 (M) — `get_metric_trend(metric, days)`.** One daily value per day for one metric, plus the personal baseline (mean ± sd) and the flagged days.
- [ ] `metric` is validated against a documented list (sleep, RHR, HRV, SpO2, breathing rate, skin temp, steps, AZM, recovery, felt rating).
- [ ] `days` is capped at 90. Daily values only, never intraday (FR-037).

**R4-03 (M) — `get_goals()`.** Active goals with today's and this week's progress.

**R4-04 (M) — Exposed through MCP.** The three tools are added to `mcp_server`, with descriptions that tell the model when to use each one.
- [ ] They're usable from Claude Desktop, and `docs/guides/mcp-server-setup.md` is updated.
- [ ] Tests run against a fixture DB and the demo seed, never the real DB.

### Phase 2 — Coaching routines in Claude Desktop (S)

**R4-05 (S) — MCP resources** (FR-031):
- `profile://me`: goals, sleep target, usual ranges, journal vocabulary.
- `summary://week`: the last 7 days, one line per day.

**R4-06 (S) — MCP prompts** (FR-032): `morning_checkin`, `evening_reflection`, `weekly_review`.
- [ ] Each prompt tells the model which tools to call, the FR-036 boundary, and the "say when data is missing" rule.
- [ ] Each one fits its job in 4 model turns or fewer on the demo data.

### Phase 3 — Coach memory and write tools (S)

**R4-07 (M) — `set_goal` and `save_coach_note`** in `coach_tools` and MCP (FR-029, FR-034).
- [ ] `save_coach_note` writes to the existing `coach_notes` table. A new `source` column records `desktop`, `chat` or `digest`.
- [ ] `set_goal` reuses the Goals API validation.
- [ ] Tool descriptions require the model to show the change and get a yes before calling. Claude Desktop also asks for permission on each tool call.

**R4-08 (S) — Coach notes card on Today.** Shows the latest coach note (with "see all" listing the last 30) as plain data. No model call.

### Phase 3.1 — Things to try (S) · release 0.4.1

_Added 2026-12-06 at the user's request; approved the same day._

**R4-17 (M) — Coach notes become observations or things to try.** Notes are written by the coach (always after the user's yes), never typed into a form. Some are observations ("HRV back in range after two easy days"); some are suggestions ("aim for lights out by 12:30 this week"). A suggestion gets a light feedback status so the coach can learn what worked. **It is not a to-do list:** there are no due dates, reminders or overdue states, and nothing nags.
- [ ] A note has a `kind`: `note` (observation, no status) or `try` (suggestion). Existing notes are `note`.
- [ ] A try has a `status`: `open`, `done` or `skipped`, plus `status_at`. "Skipped" is information, not failure; wording never scolds.
- [ ] An open try **expires after 7 days**: it shows as "no answer" and drops out of the open list automatically; nothing is deleted.
- [ ] MCP: `save_coach_note` takes `kind` (default `note`); a new `update_coach_note(id, status)` marks a try done or skipped (confirm-first, like the other writes); `get_coach_notes` returns kind, status and whether a try expired.
- [ ] `weekly_review` looks at the week's tries and, where the data allows, compares the days the try was done with the others (e.g. bedtime and time asleep). If there isn't enough data, it says so rather than guessing (FR-036).
- [ ] Today's Coach notes card shows **open tries first**, each with **Done** and **Skip** buttons (no confirmation needed: it's the user's own feedback and can be changed back), then the latest observation. "See all" shows every note with its kind and outcome (done, skipped, no answer).
- [ ] API: `PATCH /api/coach/notes/{id}` with `{status}`; `GET` returns the new fields.

### Phase 4 — Chat engine (backend) (M)

**R4-09 (M) — Spike: how the engine runs Claude.** Done first, reporting back before any further phase-4 work:
- [ ] Confirm that the Claude Agent SDK (Python) can drive the local Claude Code with the user's Pro/Max login and no API key.
- [ ] If it can't, fall back to running `claude -p --output-format stream-json` as a subprocess.
- [ ] Either way: only this app's MCP server is allowed (`--strict-mcp-config` or the SDK equivalent); no file, shell or web tools; and the working directory is an empty scratch folder.

**R4-10 (M) — `POST /api/chat`** (FR-033).
- [ ] Input: the message, optional pinned context (FR-028) and an optional conversation id.
- [ ] Output: the answer, streamed to the browser (server-sent events).
- [ ] Budgets: the default model is Sonnet (Q1), and a turn cap of 6 (Q2), after which the coach answers with what it has.
- [ ] A system prompt carries the FR-036 boundary, the never-invent rule, and today's date and timezone.
- [ ] Every request is logged locally: time, model, number of turns, tool calls, duration. A `GET /api/chat/usage` endpoint lists them.
- [ ] Only callable from localhost, like the rest of the API.
- [ ] Tests use a fake engine. CI never calls Claude.

### Phase 5 — Daily digest (S)

**R4-11 (S) — Morning digest note** (Q5).
- [ ] **On by default** (decided 2026-12-06); a Settings → Coach switch turns it off. Off whenever the coach is disabled (`COACH_ENABLED=false`, e.g. demo mode).
- [ ] Uses **Sonnet**, read-only tools, the same turn cap and usage log as the chat (logged as a digest run).
- [ ] Once a day, after the first sync that has last night's sleep, the engine writes one short note (at most 80 words) into `coach_notes` with `source = digest`.
- [ ] It's shown by the phase-3 card. Page loads never generate it.
- [ ] At most one per day. A failure is logged and retried at the next sync, at most 3 tries a day.

### Phase 6 — Chat panel and attach-to-chat (M)

**R4-12 (M) — Chat panel** (FR-028). _Design chosen 2026-12-07 from clickable mockups: option A, a docked side panel, with the changes below._
- [ ] **Docked on the right of every page** on wide screens (1100 px and up); collapsible to a thin rail; open/collapsed state remembered. On narrower screens and phones it's a full-screen sheet opened from a "Coach" entry.
- [ ] **Resizable:** a drag handle on the panel's left edge (also keyboard-adjustable). Width from 320 px up to **half the window**, but always leaving the page at least **480 px**. The width is remembered.
- [ ] **Pages reflow to the space they actually have**, not the window width: page grids switch on container width (container queries), so with the panel open a page drops to one column instead of squeezing two. Every page passes `ui-check.js` with the panel open at 1280 and 1920 and at the panel's widest.
- [ ] **Navigation below 768 px** (the existing bottom tab bar): Coach takes a tab, giving Today, Journal, **Coach**, Sleep, More; Activity moves into More. Between 768 and 1100 px the sidebar stays and the coach opens as a sheet.
- [ ] **A dedicated Coach page** (`/coach`, in the sidebar): the same conversation at full width, with the chat list (search, new chat, delete) on the left. An "Open full page" button in the panel goes there; going back to another page keeps the same conversation in the panel. On the Coach page itself the docked panel is hidden.
- [ ] Answers stream in, with a Stop button.
- [ ] A per-chat model switch (**Opus by default**, Sonnet on request; Q1).
- [ ] When the coach calls a tool, a short line such as "Looked up resting HR, 7 days" shows under the answer.

**R4-13 (M) — Attach to chat** (FR-028).
- [ ] Every widget on Today, Sleep, Vitals, Activity and Insights gets an "Attach to chat" control. It pins the widget's metric, dates and visible values.
- [ ] Pinned items show as removable chips above the input before sending, and are never sent silently.

**R4-14 (M) — Writes from chat** (FR-034). When the coach wants to log the journal, set a goal or save a note, the panel shows a confirmation card with the exact change. Nothing is written until you click Confirm.

**R4-15 (S) — Local chat history** (Q3). Conversations are stored in SQLite and searchable from the panel. Each one can be deleted, and Settings has "Delete all".

**R4-16 (S) — Usage meter.** Settings → Coach shows chats and model turns per day for the last 14 days, from the R4-10 log.

### Phase 7 — Coach quality (M) · after phase 6

_Drafted 2026-12-07 at the user's request; **approved 2026-12-07** ("start phase 7"). R4-23 page notes run on Sonnet (the recommendation; the user can change it). The playbook text is drafted in the main session and kept generic: no personal ranges or habits in git; the coach reads the user's baselines from the tools._ Better answers come mainly from what the coach knows about this app and the user's data, and from the tools it can call, more than from a bigger model.

**R4-18 (M) — Coaching playbook.** A versioned guide in the repo, served by our own MCP server as a resource (e.g. `guide://coaching`) and referenced from the chat and digest system prompts, so it works the same in Claude Code, Claude Desktop, the dashboard chat and any future provider (not a Claude-only Skill: the dashboard engine runs with skills off).
- [ ] How to read each metric for this user (HRV, resting HR, SpO2, breathing rate, skin temperature, sleep stages, sleep debt, recovery's ~70 centre and bands), and the app's conventions (sleep filed under the wake-up day, daily summaries only, flags ≠ diagnosis).
- [ ] What a good suggestion looks like (specific, one at a time, based on this user's data, framed as a try), and the tone: a casual recap, then data bullets.
- [ ] 3–5 short example answers.

**R4-19 (S) — `get_insights` tool.** Exposes what the Insights page already computes (journal-vs-metric correlations, sedentary streaks, training load vs recovery) as one compact read tool, so "what improves my sleep?" is answered from evidence in one call. Read-only; summary level (FR-037).

**R4-20 (S) — A small evaluation set.** About 10 typical questions run against the demo data, each with the facts a correct answer must contain (the right numbers and day, no invented figures, the medical boundary). Run on demand (it spends a little plan usage) after any prompt, playbook or model change; results saved locally for comparison.

**R4-21 (S) — Digest model setting.** Settings → Coach lets the user pick the digest's model (default Sonnet; Opus allowed). One call a day either way.

**R4-22 (S) — Coach card on Insights.** A card at the top of the Insights page with the coach's view of longer-term patterns, distinct from Today's daily notes:
- [ ] A new note kind `insight` (pattern-level, e.g. "Your HRV runs higher in weeks with 3+ workouts"), written by `weekly_review` after the user's yes; the card shows the latest one.
- [ ] A short summary of things to try: how many were done, skipped or unanswered in the last 30 days, and, where the weekly review found one, what seemed to help.
- [ ] Plain data, no model call on page load; empty state points to running a weekly review.

**R4-23 (M) — A short coach note at the top of each page** _(user request, 2026-12-07)_. Journal, Sleep, Vitals, Activity, Insights and Goals each get a few plain sentences from the coach that explain the page's headline and subtitle for today: what the numbers mean for the user and what stands out. Not on Today (it has the digest and Coach notes) or Settings.
- [ ] **Only when the page is opened**, never on a schedule, so no unseen calls. The first visit of a coach day generates the note; later visits reuse it.
- [ ] **A note lasts until 06:00 local time.** After 06:00 the old note has expired and the next visit asks again.
- [ ] **A small "New note" button under it** forces a fresh one (capped, e.g. 5 per page per day, to protect the plan's usage).
- [ ] Short: 2–4 sentences in the casual coach voice, built from the same data the page shows (via the read tools or the page's own summary), never a diagnosis, says when data isn't synced.
- [ ] Runs on the phase-4 engine with **Sonnet** (to be confirmed), read-only tools, the turn cap and the usage log (marked `page_note`). The page renders immediately; the note fills in when ready, with a quiet loading line, and a failure shows a small retry rather than an error page.
- [ ] Stored separately from Coach notes (e.g. a `page_notes` table keyed by page and coach day), so they don't fill the Coach notes card.
- [ ] One switch in Settings → Coach turns page notes off; they are always off when the coach is disabled (demo mode).
- [ ] On Insights, this note sits at the top and the R4-22 coach card follows it.

## 5. Decisions (recommendations, for approval)

| # | Question | Recommendation |
|---|---|---|
| Q1 | Default model for dashboard chat | **Decided 2026-12-06: Opus** (the user prioritises accuracy and will use the chat a lot). A per-chat switch to a smaller model stays possible. |
| Q2 | Turn cap per chat message | **Decided 2026-12-06: 6 model turns**, then the coach answers with what it has and says what it couldn't check. One setting, revisited using the R4-10 usage log. |
| Q3 | Keep chat history? | **Decided 2026-12-07: yes**, locally in SQLite, searchable, each conversation deletable, plus "Delete all" in Settings. |
| Q4 | Can the chat write (journal, goals, notes)? | **Decided 2026-12-07: yes**, always through a confirmation card showing the exact change (R4-14). |
| Q5 | Daily digest | **Decided 2026-12-07: on by default**, with a Settings switch to turn it off; it runs on **Sonnet**. It's the only unprompted model call: one a day, at most 3 tries. |
| Q6 | How the chat talks to Claude | **Decided 2026-12-06: A, the local Claude Code** (Agent SDK, or `claude -p` if the SDK can't use a plan sign-in), on the Pro/Max plan with no API key, restricted to this app's MCP tools. The R4-09 spike confirms it before phase 4 continues. The engine sits behind a small interface so another provider could be added later (backlog). |
| Q7 | Phase order | **1 → 2 → 3 → 4 → 5 (digest) → 6 (chat panel).** The digest moved ahead of the panel because it only needs the engine (decided 2026-12-05). |
| Q8 | Release cadence | **Tag a minor release after phase 3 (0.4.0) and after phase 6 (0.5.0)**, so the Desktop-only coach ships without waiting for the chat UI. |

## 6. Non-functional

- **Usage:** tool results are summary-level and compact; the turn cap applies to every engine call; nothing calls the model on page load. The usage log (R4-10) makes the spend visible.
- **Privacy:** no health data in logs beyond the counts listed in R4-10. Chat history and coach notes stay local and are included in the existing backups.
- **Demo mode:** coach tools work on `demo.db`. The engine is off in demo mode unless `COACH_ENABLED=true`, so screenshots never spend usage.
- **Quality gates as in 0.2/0.3:** tests, types and build pass; new logic has tests; UI changes pass `ui-check.js` at 375 and 1920 in light and dark.
- **Accessibility:** the chat panel is keyboard-operable, streamed text is announced politely (`aria-live`), and confirmation cards have focus management.

## 7. Delivery plan (after approval)

Phases run in order, one worker at a time, because each builds on the last. Sonnet by default, Haiku for mechanical docs, and design and review stay in the main session.

| Step | Worker | Items |
|---|---|---|
| Phase 1 | Sonnet | R4-01 … R4-04 |
| Phase 2 | Haiku or Sonnet | R4-05, R4-06 |
| Phase 3 | Sonnet | R4-07, R4-08. Then release 0.4.0. |
| Phase 3.1 | Sonnet | R4-17. Then release 0.4.1. |
| Phase 4 | Sonnet. Opus only if the spike gets complicated. | R4-09 (report first), then R4-10 |
| Phase 5 | Sonnet | R4-11 |
| Phase 6 | Sonnet. The panel design is picked from 2–3 clickable mockups first. | R4-12 … R4-16. Then release 0.5.0. |
| Phase 7 | Sonnet; the playbook text is drafted and reviewed in the main session | R4-18 … R4-23. Then release 0.5.x or 0.6.0. |

After each phase, the main session verifies the result against demo data (and Claude Desktop for phases 1–3) before the next one starts.


## 8. Build log

| Commit | What |
|---|---|
| `25aca48` | This document; phase 1 approved 2026-12-06 |
| `f8e2b7c`, `d52a3cb` | Phase 1: `get_day`, `get_metric_trend` and `get_goals` in `coach_tools` and on the MCP server (R4-01 … R4-04). The sleep-stage and goal-progress maths moved into `metrics/`, so the coach and the dashboard share it. |
| `74baa54` | Phase 2: `profile://me` and `summary://week` resources, and the `morning_checkin`, `evening_reflection` and `weekly_review` prompts (R4-05, R4-06) |
| `92d6270` | Fix found in real use: the morning check-in read "yesterday", but a night's sleep is filed under the wake-up day, so last night is "today". `get_day` now reports `last_synced` for today and yesterday, so the coach flags stale data instead of passing off an earlier night as last night. |
| `c8e42bb` | Phase 3 backend: `save_coach_note`, `get_coach_notes`, `delete_coach_note` and `set_goal` in `coach_tools` and on the MCP server, all confirm-first (R4-07). `coach_notes` gained `source` and `for_date`. The goal create/update logic moved into `metrics/goals.py`, shared by the Goals API and `set_goal`. `GET /api/coach/notes`, `DELETE /api/coach/notes/<built-in function id>`. |
| `1e1fe87` | Phase 3 frontend: Coach notes card on Today, under the Journal card (R4-08) |
| `697f854` | Phase 3.1 backend: `coach_notes` gained `kind`, `status` and `status_at`; `save_coach_note(kind)`, new `update_coach_note`, `PATCH /api/coach/notes/<id>`; expiry (> 7 days open) is computed on read; `weekly_review` looks at the week's tries (R4-17) |
| `8e669d3` | Phase 3.1 frontend: Coach notes card shows open tries first with Done / Skip and a short Undo; "See all" shows kind and outcome (R4-17) |
| `510bace` | Phase 4 backend: `POST /api/chat` (SSE) on the local Claude Code through the Agent SDK, behind a `ChatEngine` interface; read tools only, 6-turn cap with a forced final answer, follow-ups via `chat_conversations`, 90 s timeout, 2 at once, `chat_usage` log without text, `GET /api/chat/usage`, `COACH_*` settings (R4-10). See docs/guides/coach-chat-engine.md. |
| `2795a14` | Phase 5: morning digest (R4-11). After a sync, `maybe_run_digest()` runs the chat engine on Sonnet in the background when the setting is on (default), the coach is enabled, last night's sleep has synced and no digest note exists yet today; at most 3 tries a day, one at a time. It saves a `source = digest` note (trimmed to 80 words at a sentence). New `app_settings` table, `GET`/`PUT /api/coach/settings`, `chat_usage.run_kind`, and a Settings → Coach card with the switch. |

**Notes from real use (2026-12-06):**
- **Where the coach runs.** The tools and prompts work in Claude Code sessions, where the prompts appear as `/mcp__fitbit-port__morning_checkin` and so on. On this Linux build of Claude Desktop, the Chat tab never starts local MCP servers from `claude_desktop_config.json`: the entry is read, but the server is never launched. Phases 4–6 move the coach into the dashboard, so this matters less over time.
- **Fresh data.** The first morning check-in ran on data from the evening before, because the backend wasn't running. The background service (R3-05) is now **on during development**. It stays optional for normal use: you start the app before chatting. An on/off switch is in the backlog, to be scheduled, possibly alongside phase 4.
