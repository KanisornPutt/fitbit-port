# Registering the coach MCP server with Claude Desktop

`backend/mcp_server/server.py` (FR-030) exposes the project's `coach_tools`
(FR-029) over MCP, stdio transport, reading/writing only the local SQLite
store — never the live Google Health API. It exposes `log_journal`
(FR-011, a write), three read-only tools — `get_day`, `get_metric_trend` and
`get_goals` (Release 0.4, phase 1) — and the `ping` smoke test. Phase 2 adds
two resources (`profile://me`, `summary://week`) and three prompts
(`morning_checkin`, `evening_reflection`, `weekly_review`) (phase 7 adds the `get_insights` tool and the `guide://coaching` resource); see
"Resources and prompts" below. Phase 3 adds the coach's memory and goal
writes (`save_coach_note`, `get_coach_notes`, `update_coach_note`, `delete_coach_note`, `set_goal`);
see "Writing: coach notes and goals" below.

This lets you log the daily journal entry (including the required 1-5 "felt"
rating) and ask Claude questions about your own data from Claude Desktop or
Claude Code, without having the dashboard open.

## 1. Find Claude Desktop's config file

- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
- Windows: `%APPDATA%\Claude\claude_desktop_config.json`
- Linux: `~/.config/Claude/claude_desktop_config.json`

Create the file if it doesn't exist yet.

## 2. Add the server entry

Add a `fitbit-port` entry under `mcpServers`, using `uv run` so it picks up
the project's locked dependencies. Replace the path below with the absolute
path to this repo's `backend` directory on your machine:

```json
{
  "mcpServers": {
    "fitbit-port": {
      "command": "uv",
      "args": [
        "run",
        "--directory",
        "/home/kanisorn-p/Projects/Fitbit_workspace/fitbit-port/backend",
        "python",
        "-m",
        "mcp_server.server"
      ]
    }
  }
}
```

(The same entry works for Claude Code via `claude mcp add-json fitbit-port
'<the object above>'`, or by adding it to `.claude.json`.)

## 3. Restart Claude Desktop

Quit and reopen Claude Desktop. The `fitbit-port` server should appear under
the MCP tools indicator, with `ping`, `log_journal`, `get_day`,
`get_metric_trend`, `get_goals`, `save_coach_note`, `get_coach_notes`,
`update_coach_note`, `delete_coach_note` and `set_goal` available, plus two resources and three
prompts.

## 4. Try it

Ask Claude something like:

> Log today's journal: had caffeine, went to the gym, felt rating 4, note
> "good energy today".

Claude will call `log_journal` with the right fields. Entries are upserted by
calendar date — re-logging the same date updates it instead of creating a
duplicate, and the 1-5 `felt_rating` is required on every call.

Updating a day keeps whatever you don't mention: habits, note, feelings and
factors all stay as saved. To clear something, say so ("no caffeine after all",
"remove the note"). On a new day, a habit you don't mention is saved as "no".

## The read tools (ask about your data)

The three read tools return **daily summaries only** — never minute-by-minute
heart rate, steps or sleep timelines. Dates are local (the app's timezone);
a night counts for the morning you woke up. When a value is missing the tool
returns `null` (never `0`) and says why, and the tool descriptions tell Claude
to report that rather than guess.

### `get_day(date)`

One day's snapshot. `date` is `YYYY-MM-DD`, `"today"` or `"yesterday"` (future
or unparseable dates are an error). About 0.7 KB for a typical day.

> *"How did I sleep last night, and was my resting heart rate normal?"*

```json
{"date": "2026-12-05",
 "sleep": {"asleep_min": 416, "in_bed_min": 436, "stages_min": {"awake": 20, "light": 220, "deep": 76, "rem": 120}, "bed": "00:22", "wake": "07:38",
           "score": 80, "band": "Good", "parts": {"duration": "33/35", "continuity": "22/25", "restoration": "17/20", "depth": "9/10", "regularity": "0/10"},
           "most_lost": ["regularity"], "bedtime_offset_min": -160, "bedtime_note": "good_change",
           "worst_measures": [{"key": "bedtime", "value": -160, "unit": "min", "verdict": "Low"}],
           "full_awakenings": {"count": 1, "min": 12}, "interruptions": {"count": 1, "min": 12}},
 "naps": [{"start": "14:10", "end": "14:32", "asleep_min": 19, "stages_min": {"awake": 3, "light": 13, "deep": 6}}],
 "vitals": {"rhr": {"value": 56.0, "usual": [54.6, 60.0]}, "hrv": {...}, "spo2": {...}, "breathing_rate": {...}, "skin_temp": {...}},
 "steps": 7087, "azm_min": 37,
 "workouts": [{"type": "RUNNING", "name": "Run", "start": "18:21", "minutes": 40, "avg_hr": 155}],
 "journal": {"mood": 4, "mood_label": "Mildly pleasant", "feelings": ["content"], "factors": ["work"], "habits": ["gym"], "note": "..."},
 "recovery": 60.8,
 "flags": [{"metric": "rhr", "side": "high", "nights": 2}],
 "early_warning": {"level": "watch", "nights": 2, "since": "2026-12-04", "measures": [{"vital": "rhr", "side": "high", "z": 1.8}, {"vital": "skin_temp", "side": "high", "z": 1.6}]},
 "rhythm_alerts": {"this_day": [], "latest_date": null, "last_90_days": 0, "alerts_on": true},
 "missing": [{"field": "azm", "reason": "not recorded"}]}
```

- `usual` is the `[low, high]` range for that vital (the dashboard's anomaly
  range, current as of now); `flags` lists vitals outside it on the worse side.
  Flags mean "worth paying attention to", not a diagnosis. `early_warning` (0.12.2) is
  `null` unless 2+ vitals have sat 1.5+ SD on their worse side of usual for 2+
  nights in a row (`level` "watch", or "strong" with 3+ vitals or 3+ nights).
- `rhythm_alerts` (0.14.2) are Google's own irregular-rhythm (AFib) alerts: this day's, the
  latest one's date, how many in 90 days, and whether alerts are on (`null` = not known). A
  reason to see a doctor, never a diagnosis.
- `habits` lists the habits logged as *yes* for the day; `sleep` is the main
  sleep of the night; `naps` lists that day's other sleeps (never counted in
  sleep figures; `[]` when none).
- `missing` gives a reason per null field: `not synced yet` (today and
  yesterday), `not recorded` (older days) or `not logged` (journal). Today also
  carries `"in_progress": true` because steps and active zone minutes are
  still accumulating.

### `get_metric_trend(metric, days)`

One value per local day for one metric over the last `days` days (today
included). `days` is 1-90 (default 14; out-of-range values are clamped, with a
`note`). Valid metrics:

| metric | unit | meaning |
|---|---|---|
| `sleep` | hours | time asleep per night (main sleep, awake time excluded) |
| `rhr` | bpm | resting heart rate |
| `hrv` | ms | heart rate variability |
| `spo2` | % | average blood oxygen during sleep |
| `breathing_rate` | breaths/min | respiratory rate during sleep |
| `skin_temp` | celsius | nightly skin temperature |
| `steps` | steps | daily step total |
| `azm` | minutes | daily active zone minutes |
| `sleep_score` | 0-100 | our own nightly sleep score (not Fitbit's); null for unscored nights |
| `recovery` | 0-100 | local recovery score (HRV, RHR, sleep vs baseline); about 70 is a normal day |
| `felt_rating` | 1-5 | the journal's "how the day felt" |

> *"Has my HRV been dropping this month? Compare the last 7 days with the 7 before."*

```json
{"metric": "rhr", "unit": "bpm", "days": 14, "from": "2026-11-23", "to": "2026-12-06",
 "values": {"2026-11-23": 56.0, "2026-11-24": 55.0, "...": "...", "2026-12-06": null},
 "days_with_data": 13,
 "baseline": {"mean": 56.74, "sd": 1.14, "n": 27, "window_days": 28, "valid": true},
 "flagged_days": []}
```

`baseline` is the personal mean and standard deviation over the trailing 28
days (`valid` is false until there are enough nights). `flagged_days` lists
days a vital (`rhr`, `hrv`, `spo2`, `breathing_rate`, `skin_temp`) sat beyond
the anomaly threshold on its worse side; other metrics never flag. For `steps`
and `azm`, today's partial total is shown but kept out of the baseline.
An unknown metric is an error that lists the valid names.

### `get_goals()`

Active goals with today's value and this week's progress (Monday to today).

> *"How am I doing against my goals this week?"*

```json
{"as_of": "2026-12-06",
 "goals": [{"id": 1, "metric": "steps", "unit": "steps", "target": 8000.0, "period": "day", "direction": "higher",
            "today": {"value": null, "in_progress": false, "missing": "not synced yet", "latest": {"date": "2026-12-05", "value": 7087}},
            "this_week": {"start": "2026-11-30", "daily": {"2026-11-30": 11945, "...": "...", "2026-12-06": null}, "days_met": 5, "days_with_data": 6}}]}
```

Daily goals report each day's value and `days_met`; the weekly active zone
minutes goal reports the week-to-date `total`, `progress` (0-1) and `met`
instead, plus `past_weeks` (0.12.2): the last 8 completed weeks, oldest first,
each with `start`, `total` and `met` against today's target. An empty `goals` list means none are set. Sleep goals are in minutes
per night (the trend tool reports sleep in hours).

### `get_insights()`

What the Insights page computes, as one compact plain-words summary (about
0.7-2 KB): which journal habits (caffeine, alcohol, late meal, stress, gym) go
with higher or lower next-day HRV and resting HR (only those with enough
journal days, with the numbers and the sample size), sedentary streaks,
training load vs recovery, and this week vs last week for sleep, resting HR,
HRV and steps. It says so when there isn't enough data.

> *"What seems to improve my sleep?"*

```json
{"summary": "Habits and next-day metrics (from the journal):\n- After alcohol, next-day HRV tends to be clearly lower (r=-0.62, 24 journal days). A pattern, not proof of cause.\nSedentary: no streak of long sedentary days (current run: 0; the limit is 800 min a day).\nTraining load vs recovery: Training load is rising and recovery is flat.\nThis week vs last week (daily averages):\n- sleep: 6h 30m avg this week (7 days) vs 8h 00m the week before (7 days).\n- resting HR: 56.0 bpm avg this week (6 days) vs 56.0 bpm the week before (7 days).\n..."}
```

Correlations are patterns, not proof of cause, and are worded as such.

### `get_weekly_reviews(limit=4)` (0.12.2)

The automatic weekly reviews shown on the Insights page, newest week first:
each has `start` and `end` (the 7 days covered), `written_at` (UTC) and `text`.
`limit` is 1-12. Both weekly review routines read the last one, so the coach can
say how last week's "Next week:" suggestion went.

> *"How did this week compare with my last review?"*

```json
{"reviews": [{"start": "2026-12-06", "end": "2026-12-12", "written_at": "2026-12-13T02:10:00+00:00", "text": "A steadier week…\n\n- Sleep: 7h 10m a night\n- Next week: keep the earlier bedtime"}]}
```

## Resources and prompts (Release 0.4, phase 2)

### Prompts: one-click coaching routines

In Claude Desktop, click the **"+"** (attach) button in the message box and
choose the `fitbit-port` server, then pick a prompt (in Claude Code, type `/`
and look for the `fitbit-port` prompts). Each one tells Claude which tools to
call, to batch them (4 tool calls or fewer), to give a short scannable answer
with sleep as "7h 15m", and to end with one concrete suggestion. All three
also tell Claude that flags are "worth paying attention to", not a diagnosis
(persistent or AFib-related signals: see a doctor), and to say when data is
missing or not synced yet instead of guessing.

| prompt | what it does |
|---|---|
| `morning_checkin` | `get_day("yesterday")` + `get_goals`: last night's sleep, recovery, flags, goal progress, one suggestion for today. |
| `evening_reflection` | `get_day("today")` recap, then asks for your mood (1-5), feelings, factors and habits, reads them back and only calls `log_journal` after you confirm. |
| `weekly_review` | The `summary://week` resource plus a 14-day `get_metric_trend` of sleep, recovery, RHR and HRV, `get_goals` and `get_insights`, compared with the week before. Optional `weeks_ago` (default 0) reviews an earlier week. After the review it may offer to save one pattern-level takeaway as a coach note of kind `insight` (only after you say yes); it is shown on the Insights page. |

All three prompts start by telling Claude to read the `guide://coaching` resource.

### Resources: context Claude can read

Attach them from the same "+" menu (or Claude reads them when a prompt says
to). The first two are small (under 1.5 KB) and daily-summary only.

- `profile://me` (JSON): active goals with targets, the sleep target, your
  usual range for each vital (`null` until there is enough history) and the
  journal vocabulary (mood scale, feelings, factors, habits).
- `guide://coaching` (Markdown): the coaching playbook
  (`backend/app/coach_tools/playbook.md`, read from the file on each request):
  how to read each metric, the app's conventions, what a good suggestion and
  answer look like, the medical boundary and a few example answers. The
  dashboard chat gets the same text in its system prompt.
- `summary://week` (plain text): the last 7 days, one line per day, e.g.
  `2026-12-05: sleep 6h 56m; recovery 61; steps 7,087; mood Mildly pleasant`,
  with `flags: ...` when a vital is outside its usual range. Missing values are
  spelled out ("sleep not synced yet", "mood not logged"), never shown as 0.

## Writing: coach notes and goals (Release 0.4, phase 3)

Four tools change your data. **Confirm-first rule:** each tool's description
tells Claude to show you exactly what will be written (the note text, or the
goal change from -> to) and to wait for an explicit yes before calling it;
it must never call them on its own initiative. Claude Desktop also asks for
permission on each tool call, so you get two chances to say no.

- `save_coach_note(note, date?, kind?)`: saves one short note (1-600 characters,
  trimmed) to the "Coach notes" card on Today. `date` is the day it is about
  (`YYYY-MM-DD`, `today` or `yesterday`; default today). Notes are recorded
  with source `desktop`. Notes stay observational: no diagnoses. `kind` is
  `note` (an observation, the default) or `try` (a suggestion; see "Things to
  try" below).
- `get_coach_notes(limit?)`: lists saved notes, newest first (1-100,
  default 30), each with `id`, `note`, `for_date`, `source`, `kind`, and for
  tries `status` (`open`, `done`, `skipped`), `status_at` and `expired`.
  Read-only.
- `update_coach_note(id, status)`: marks one *try* `done` or `skipped`, after
  you have said how it went. Observations have no status. (Setting a try back
  to open is done from the dashboard.)
- `delete_coach_note(id)`: removes one note (ids come from `get_coach_notes`).
  You can also delete from the dashboard's "See all" list.
- `set_goal(metric, target)`: creates the goal for a metric, or changes the
  target of its existing one (the newest, if there are several). It uses the
  same validation as the Goals page: the metric must be a goal metric and the
  target above 0. It returns `before` (null for a new goal), `after` and an
  `action` of `created`, `updated` or `unchanged`.

### Things to try (Release 0.4.1)

A note of kind `try` is a suggestion ("aim for lights out by 12:30 this week").
It is not a to-do list: no due dates, reminders or overdue states. Today's
Coach notes card lists open tries first, each with **Done** and **Skip**
buttons (no confirmation; a short **Undo** appears after you answer). The API
behind them is `PATCH /api/coach/notes/{id}` with `{"status": "done" | "skipped" | "open"}`.
A try left open for more than 7 days is reported as `expired: true` and shown as
"No answer"; it drops out of the open list but nothing is deleted. Skipped and
"No answer" are plain information, not failures. "See all" shows every note with
its kind and outcome. The `weekly_review` prompt reads the week's tries and,
when there are enough days, compares the days a try was done with the others
(for example bedtime and time asleep); otherwise it says there isn't enough data.

Errors (an empty or over-long note, an unknown kind or status, a status on an observation, a bad date, an unknown metric, a target of
0 or less, an unknown note id) come back as a plain message, not a crash. The
`morning_checkin` and `weekly_review` prompts may offer to save a one-line note,
and only call the tool after you agree.

## Cloud: use your server's data (0.14.2)

If FitBit Port runs on a server ([self-hosting](self-hosting.md)), the setup above reads the
**old database on your computer**. Point Claude at the server instead. The tools, prompts and
confirm-first rules are the same. It works only for devices on your tailnet that have the key.

**1. On the server:** make a key with
`python3 -c "import secrets; print(secrets.token_urlsafe(32))"`, put it in `.env` as
`MCP_SHARE_KEY=...` (not the same key as `COPY_SHARE_KEY`), then run `docker compose up -d`.

**2. Claude Code:** replace the local entry. The key is stored in `~/.claude.json`.

```bash
claude mcp remove --scope user fitbit-port
```

```bash
claude mcp add --scope user --transport http fitbit-port https://<vm>.<tailnet>.ts.net/mcp --header "Authorization: Bearer <key>"
```

**3. Claude Desktop** can only start local programs, so a small bridge from this repo passes the
messages on. It keeps no data. In `backend/.env`:

```
MCP_REMOTE_URL=https://<vm>.<tailnet>.ts.net
MCP_REMOTE_KEY=<the same key>
```

In Claude Desktop's config (section 2 above), change the last argument from
`mcp_server.server` to `mcp_server.remote`, then restart Claude Desktop.

- **Does it work?** Ask Claude for yesterday's steps and compare with the app.
- **Not connecting:** Tailscale must be on. A wrong key looks like "Not Found"; the server's log
  says `mcp refused`.
- **Stop access:** empty `MCP_SHARE_KEY` on the server and run `docker compose up -d`.
- `make mcp` still serves the local database, for development.

## Logging on days you don't have laptop access

With only the local setup, this server runs when the laptop is on and reachable. (With FitBit
Port on a server, just open the app on your phone.) If some days
you genuinely won't have the laptop, don't try to log in the moment from your
phone — there's nothing here that reaches it. Instead:

1. Jot that day's fields anywhere fast on your phone (Notes, a text to
   yourself, whatever's lowest-friction) — date, caffeine/alcohol/late
   meal/stress/gym, the 1-5 felt rating, optional note.
2. Next time you're back at the laptop, ask Claude to log all the missed days
   in one go, e.g. *"Log the journal for the last 3 days: Monday — felt 3, had
   caffeine; Tuesday — felt 4, went to the gym; Wednesday — felt 2, stressful
   day, late meal."*

`log_journal` upserts by calendar date, so backfilling several days this way
works exactly like logging one day — no gaps, no duplicates, no new code
needed.

## Troubleshooting

- The server reads/writes `backend/data/fitbit.db` — the same database the
  dashboard uses, so entries logged via Claude show up in the dashboard's
  journal immediately, and vice versa.
- Run `make mcp` (or `cd backend && uv run python -m mcp_server.server`)
  directly from a terminal to check for startup errors before wiring it into
  Claude Desktop.
