# FitBit Port

Local-only dashboard + coaching MCP server for Fitbit Air data, synced via
the Google Health API. See [docs/v.0.1/raw/architecture-overview.md](docs/v.0.1/raw/architecture-overview.md)
and [docs/v.0.1/raw/requirements.md](docs/v.0.1/raw/requirements.md) for the
full design.

## Status

Phase 1 (Connect) scaffolding is in place: repo layout, FastAPI app, the
Google OAuth flow (`app/auth/`), encrypted token storage, SQLite schema, and
an MCP server stub. The Health API client, sync worker, metrics, and
dashboard pages beyond navigation are stubs for later phases.

## One-time setup

1. Install [uv](https://docs.astral.sh/uv/getting-started/installation/) (not installed on this machine yet):
   ```bash
   curl -LsSf https://astral.sh/uv/install.sh | sh
   ```
2. Follow [docs/google-oauth-setup.md](docs/google-oauth-setup.md) to create
   your Google Cloud project, OAuth client, and `backend/.env`.
3. Install dependencies:
   ```bash
   make install
   ```

## Running

```bash
make dev       # FastAPI backend on :8000
make frontend  # React dashboard on :5173 (proxies /api and /auth to :8000)
```

Open `http://localhost:8000/auth/login` (or the Settings page in the
dashboard) to connect your Google Health account.

## Coach MCP server

```bash
make mcp  # starts backend/mcp_server/server.py over stdio
```

Exposes `coach_tools.log_journal` (FR-011/FR-029) over MCP so you can log the
daily journal from Claude Desktop or Claude Code instead of opening the
dashboard. See [docs/mcp-server-setup.md](docs/mcp-server-setup.md) for how
to register it.

## Tests

```bash
make test
```
