# Coach chat engine (`POST /api/chat`)

The backend of the dashboard chat (Release 0.4: R4-10 engine, R4-14 confirm-first writes, R4-15 local history). It streams the coach's answer as server-sent events; the chat panel (phase 6) is its main client, and you can also try it with `curl`.

## How it works

1. `POST /api/chat` validates the message and starts one run of the **local Claude Code** through the Claude Agent SDK (`claude-agent-sdk`, pinned). It uses your own Claude Code sign-in (Pro/Max): there is no API key, and `ANTHROPIC_API_KEY` / `ANTHROPIC_AUTH_TOKEN` are blanked in the child process so it can never switch to API billing.
2. Claude Code runs with only this app's **read tools** (`get_day`, `get_metric_trend`, `get_goals`, `get_coach_notes`, `get_insights`) from our MCP server, started with the backend's own Python on the same database file the app uses. No built-in tools (no files, shell or web), no user settings or hooks, no slash commands, and an empty scratch working directory (`~/.cache/fitbit-port/coach-scratch`). The coach can only *propose* writes, never run them (see Confirm-first writes below); `delete_coach_note` and `ping` are not available in chat at all.
3. The model gets at most **6 turns** (a turn is one model call). If it runs out, the engine resumes the session once with no tools and asks it to answer with what it has; the answer says what it couldn't check, and `done.cap_reached` is `true`.
4. Follow-ups: send the `conversation_id` from the first `done` event. The server maps it to the Claude Code session (table `chat_conversations`) and resumes it.
5. Behind it all is a small interface (`app/chat/engine.py`), so another engine could be added later. Tests use a scripted fake engine; CI never calls Claude.

## Requirements

- Claude Code installed and signed in (run `claude` once in a terminal). The backend finds `claude` on `PATH`, then `~/.local/bin/claude`. If the backend runs as a service whose `PATH` lacks it, set `COACH_CLAUDE_PATH`.
- Without it the stream ends with an `engine_unavailable` error.

## Settings (environment or `backend/.env`)

| Variable | Default | |
|---|---|---|
| `COACH_ENABLED` | `true` | `false` makes `POST /api/chat` answer 503 and never starts Claude Code. `make demo` sets it to `false`. |
| `COACH_MODEL_DEFAULT` | `opus` | Used when the request has no `model`. The request may ask for `opus` or `sonnet`. |
| `COACH_MAX_TURNS` | `6` | Model turns per message before the forced answer. |
| `COACH_TIMEOUT_S` | `90` | Wall-clock limit per message. |
| `COACH_MAX_CONCURRENT` | `2` | Messages answered at once; more get a `busy` error. |
| `COACH_CLAUDE_PATH` | empty | Path of the `claude` binary. |

## API

`POST /api/chat`, JSON body:

```json
{"message": "How did I sleep last night?", "conversation_id": "optional", "model": "sonnet",
 "context": [{"label": "Sleep, last 7 days", "metric": "sleep", "range": "7d", "values": {"2026-12-05": "7h 15m"}}]}
```

- `message`: required, 1 to 4000 characters.
- `conversation_id`: optional, 1 to 64 letters, digits, `-` or `_`. Use the same one for follow-ups.
- `model`: `opus` (default) or `sonnet`.
- `context`: optional pinned items (FR-028), at most 8 and about 2 KB in total. They are put into the prompt as a delimited block and the coach is told to use them first.

Response: `text/event-stream`. Events:

| Event | Data |
|---|---|
| `token` | `{"text": "..."}` a piece of the answer |
| `tool` | `{"tool": "get_metric_trend", "summary": "metric=resting_hr, days=7"}` the coach looked something up (name and short arguments, no data) |
| `done` | `{"session_id", "num_turns", "cap_reached", "terminal_reason", "conversation_id", "tool_count"}` always last on success |
| `confirm` | `{"action_id", "kind", "summary", "details", "before", "after"}` the coach proposed a write; nothing has been written yet (see below) |
| `error` | `{"code", "message"}` always last on failure; code is `rate_limited`, `timeout`, `engine_unavailable`, `engine_error` or `busy` |

`503` (JSON) when `COACH_ENABLED=false`; `422` for an invalid body. Like the rest of the API it is meant for localhost only.

`GET /api/chat/usage?days=14` returns the log rows (newest first, no message text) and per-day totals (`chats`, `turns`, `tool_calls`, `cost_usd`, `capped`, `aborted`, `errors`) for the last `days` local days.

## Try it

```bash
curl -N http://localhost:8000/api/chat -H 'Content-Type: application/json' \
  -d '{"message": "How did I sleep last night? Two lines.", "model": "sonnet"}'

curl -s 'http://localhost:8000/api/chat/usage?days=7' | python3 -m json.tool | head -40
```

`-N` turns off curl's buffering so the tokens appear as they arrive. To stop a message, press Ctrl-C: the backend stops Claude Code and logs the message as `aborted`.

## Confirm-first writes (R4-14)

The coach may propose four writes: `save_coach_note` (a note or a "try"), `update_coach_note` (mark a try done or skipped), `set_goal` and `log_journal`. It is told to do so only when you ask or clearly agree, and never to claim something was saved.

**The model never executes them.** How it works with the Agent SDK (`claude-agent-sdk` 0.2.190):

- The run uses `permission_mode="default"` (not `dontAsk`, which would deny the tools without asking anyone). The four read tools are in `allowed_tools`; `delete_coach_note` and `ping` are in `disallowed_tools`; there are no built-in tools. The write tools are neither, so Claude Code asks the SDK's `can_use_tool` callback (`make_permission_callback` in `claude_code.py`).
- The callback **always denies** with "Waiting for the user to confirm in the app; don't retry." and records the proposal. It first runs a dry validation (the same rules the tools use) and, if the call is invalid, denies with the reason so the model can fix it. The engine then yields a provider-neutral `ConfirmEvent(kind, details)`. The model carries on and finishes its turn normally.
- The chat service turns that into a pending action: it works out a plain-words `summary` and `before`/`after` (goal: current target to new target; note: `null` to the note text and kind; journal: the day's existing entry, if any, to the new one), stores a `chat_actions` row (`pending`) linked to the conversation and the assistant message, and sends the `confirm` SSE event.
- `POST /api/chat/actions/{id}/confirm` runs the write through `coach_tools` (notes get `source = "chat"`) with the same validation as everywhere else, and returns `{"status": "done", "result": {...}}`. `POST /api/chat/actions/{id}/reject` returns `{"status": "rejected"}`.
- Statuses: `pending`, `done`, `rejected`, `expired`. Deciding twice, or deciding after the action expired, is `409`; an unknown id is `404`. If a write is no longer valid when confirmed (for example the note was deleted meanwhile) the answer is `422` and the action stays pending so you can reject it. A pending action expires after **24 hours**.

## Conversation history (R4-15)

Conversations are kept locally so you can reopen, search and delete them.

- `GET /api/chat/conversations?q=&limit=50` returns `{conversations: [{id, title, created_at, updated_at, message_count, model}]}`, newest first. The title is the first message trimmed to 60 characters; `q` matches titles and message text (plain substring, case-insensitive).
- `GET /api/chat/conversations/{id}` returns the messages. User messages carry the pinned `context`; assistant messages carry `tools`, `actions` (each with its current status), `cap_reached`, an `error` and, when you pressed Stop, `aborted: true` with the partial answer kept.
- `DELETE /api/chat/conversations/{id}` and `DELETE /api/chat/conversations` ("delete all") return `204`. They remove the messages, the conversation's pending/decided actions and its Claude Code session mapping.
- The morning digest is not a conversation and never appears here.

## What is logged and stored

**Usage log.** Table `chat_usage`, one row per message: time (UTC), model, model turns, tool names and count (a proposed write counts as a tool call under its tool name), duration, API duration, cost (informational: on a plan nothing is billed per message), input/output tokens, terminal reason, `cap_reached`, `aborted`, error code, the plan's 5-hour and 7-day utilization at the time (0 to 1, from Claude Code's rate-limit events) and the conversation id. **It never holds the question or the answer**, and deleting history does not touch it.

**Chat history (privacy).** Since R4-15 the text of your messages and the coach's answers **is stored locally in the app's SQLite database** (`chat_messages`, plus `chat_actions` for proposed writes, which hold the proposed note text, goal or journal values). Nothing leaves your machine except what Claude Code itself sends to Anthropic when you chat. Because it lives in the database, it **is included in backups** (see docs/guides/backup-restore.md). To remove it: delete one conversation or all of them from the Coach page (or the two `DELETE` endpoints above); delete your old backups too if they should not keep it. `chat_conversations` still holds only ids, the model and timestamps.

Claude Code itself keeps its own session transcripts under `~/.claude/projects/` (needed to resume follow-ups); that is outside this app and not part of the backups.

## Morning digest (R4-11)

Once a day the coach writes one short note (a recap of at most 60 words plus up to 6 data bullets) into Today's Coach notes card, labelled "from the morning digest". It is the only model call the app makes unprompted, and it is **on by default**.

- **When it runs:** in the background after a sync finishes (the scheduled sync, the startup sync and "Sync now"), never on a page load. It waits until last night's main sleep (a session ending today, local date) has synced, skips the day if a digest note already exists, and tries at most 3 times a day (a failure is logged and retried after the next sync). Never two at once.
- **Model and limits:** Sonnet, the same read-only tools, 6-turn cap and 90 s timeout as the chat, through the same engine. The prompt tells the model to use the "usual" values the tools return and never to mention today's steps or active minutes.
- **Format (approved 2026-12-07):** a short casual recap first (2-3 plain sentences, no jargon, no diagnosis, ending with exactly one concrete suggestion for today), then the data as short bullets. Stored in the note as the recap paragraph, a blank line, then lines starting with `- `:

  ```
  You slept a bit less than usual but recovery looks fine. Keep today easy and get outside for a short walk.

  - Recovery: 72 (usual ~70)
  - Sleep: 6h 58m asleep (usual 6h 53m) · deep 1h 17m · REM 1h 41m
  - Resting HR: 58 bpm (usual 56-60)
  - HRV: 50 ms (usual 40-55)
  - Flags: none
  ```

  Missing data gets a bullet such as `- Sleep: not synced yet`.
- **Trimming:** the 60-word limit applies to the recap only (an over-long recap is cut at a sentence boundary instead of failing). At most 6 bullets are kept, each cut to 90 characters; other lines are dropped. With no bullets the recap is saved alone.
- **Length limit:** digest notes may be up to 1000 characters (`DIGEST_NOTE_MAX_CHARS`; worst case is about 950). Every other note, including `save_coach_note` from Claude Desktop, keeps the 600-character limit.
- **Card:** Coach notes shows the recap as a paragraph and `- ` lines as a compact list (label before the colon muted and semibold). Any note can use `- ` lines.
- **Turn it off:** Settings -> Coach -> Morning digest, or `PUT /api/coach/settings {"digest_enabled": false}`. `GET /api/coach/settings` returns `{digest_enabled, coach_enabled, digest: {last_run_at, last_status, today_note_id}}`. The switch lives in the `app_settings` table (key `coach_digest_enabled`, default on). With `COACH_ENABLED=false` (demo mode) no digest ever runs.
- **What is logged:** a `chat_usage` row with `run_kind = 'digest'` (chat rows are `'chat'`); `GET /api/chat/usage` reports `run_kind` per entry and a `digests` count per day next to `chats`. Attempt bookkeeping (`digest_attempt_date`, `digest_attempts`, `digest_last_run_at`, `digest_last_status`) is in `app_settings`. The note text is the note itself, in `coach_notes`.

## Coaching playbook (R4-18)

The dashboard engine runs without skills or MCP resources, so it can't read `guide://coaching`. Instead `build_system_prompt` appends the text of `backend/app/coach_tools/playbook.md` (the same file the MCP resource serves) to the system prompt, under the engine's own rules (data, tools, confirm-first writes, health boundary, plain-text format and the "Sources:" format). Tone, "only the numbers that answer the question" and the in-range vitals rule come from the playbook, so they are written once. The digest uses the same prompt. Edit the playbook, restart the backend, and both Claude Desktop and the dashboard chat follow it.

## Evaluating the coach (R4-20)

`make eval` sends about 10 typical questions through this engine against the **demo** database (`backend/data/demo.db`, `COACH_ENABLED=true`) and checks each answer: last night's asleep time appears as "6h 58m"-style text, recovery and steps match the data, no invented figure for a metric with no data, no diagnosis words, at most 3 Sources bullets, in-range vitals not listed, a write proposed but never claimed as saved. The expected values are computed from the demo data at run time. It runs on Sonnet; `EVAL_MODEL=opus make eval` or `make eval ARGS="--only sleep_last_night"` change that. It spends a little plan usage, so it is never part of `make check` or CI: run it after changing the playbook, the prompts or the model. Results (answers and per-check outcomes) are saved to `backend/evals/results/` (git-ignored) so runs can be compared. The runner refuses any database that isn't a demo one.

## Rate limits and failures

If your plan's limit is hit, the stream ends with `rate_limited` and a message suggesting to try later or to use Sonnet. A stale `conversation_id` whose Claude Code session is gone ends in `engine_error`; start a new conversation id.

## Personal use only

This drives your own, unmodified Claude Code, signed in with your own login, from your own machine. Anthropic's terms ask products built on the Agent SDK to use API-key authentication and don't allow offering a claude.ai login to other people, so keep this as a personal single-user tool: don't share it as a product, don't expose it beyond localhost, and don't run it in high-volume loops (plan limits assume ordinary individual use). The app never reads or copies your Claude credentials.
