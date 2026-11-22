# Registering the coach MCP server with Claude Desktop

`backend/mcp_server/server.py` (FR-030) exposes the project's `coach_tools`
(FR-029) over MCP, stdio transport, reading/writing only the local SQLite
store — never the live Google Health API. Today it exposes one real tool,
`log_journal` (FR-011), plus the `ping` smoke test.

This lets you log the daily journal entry (including the required 1-5 "felt"
rating) from Claude Desktop or Claude Code, without having the dashboard
open.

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
the MCP tools indicator, with `ping` and `log_journal` available.

## 4. Try it

Ask Claude something like:

> Log today's journal: had caffeine, went to the gym, felt rating 4, note
> "good energy today".

Claude will call `log_journal` with the right fields. Entries are upserted by
calendar date — re-logging the same date updates it instead of creating a
duplicate, and the 1-5 `felt_rating` is required on every call.

## Logging on days you don't have laptop access

This server only runs when the laptop is on and reachable — there's no phone
app or cloud fallback, by design (the project stays local-only). If some days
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
