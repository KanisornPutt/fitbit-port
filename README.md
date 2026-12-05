# FitBit Port

[![CI](https://github.com/KanisornPutt/fitbit-port/actions/workflows/ci.yml/badge.svg)](https://github.com/KanisornPutt/fitbit-port/actions/workflows/ci.yml)

> The repository is private, so this badge renders only for viewers signed in to GitHub with access to it.

A local-only, single-user health dashboard for Fitbit Air data. It syncs from the Google Health API into SQLite on your machine and shows sleep, activity, vitals, goals, insights and a daily journal in a React dashboard. It also exposes the journal to Claude Desktop and Claude Code through an MCP server.

**Current version: 0.3.0.** See [CHANGELOG.md](CHANGELOG.md) for release notes and [docs/README.md](docs/README.md) for the full documentation.

## Guides

- [Release process](docs/guides/release-process.md): bump the version, update the changelog, tag and publish a GitHub Release
- [Backup and restore](docs/guides/backup-restore.md): the local SQLite backups and how to restore one
- [Background service](docs/guides/background-service.md): run the backend as a user service so sync continues when the dashboard is closed

## Stack

- **Backend:** FastAPI, raw `sqlite3`, APScheduler. It syncs on startup and every 30 minutes.
- **Frontend:** React, Vite, TypeScript, Tailwind v4, TanStack Query, Recharts and react-router.
- **MCP server:** FastMCP over stdio, wrapping `backend/app/coach_tools`.

## One-time setup

1. Install [uv](https://docs.astral.sh/uv/getting-started/installation/) and [pnpm](https://pnpm.io/installation).
2. Follow [docs/guides/google-oauth-setup.md](docs/guides/google-oauth-setup.md) to create your Google Cloud project, the OAuth client and `backend/.env`.
3. Install dependencies:
   ```bash
   make install
   ```

## Running

```bash
make dev       # FastAPI backend on :8000
make frontend  # React dashboard on :5173 (proxies /api and /auth to :8000)
```

To connect your Google Health account, open the dashboard's **Settings → Connect**. The Google sign-in returns you to Settings and starts a sync.

> The OAuth app runs in Google's **Testing** mode, so the sign-in expires after about 7 days and the dashboard asks you to reconnect. See [docs/guides/oauth-testing-mode.md](docs/guides/oauth-testing-mode.md) for the options.

## Journal from Claude (MCP)

```bash
make mcp  # starts backend/mcp_server/server.py over stdio
```

`log_journal` uses the same vocabulary as the dashboard check-in: 5 mood levels, 24 feeling tags, 14 factors and 5 habits. See [docs/guides/mcp-server-setup.md](docs/guides/mcp-server-setup.md) to register it.

## Tests

```bash
make test
```

The frontend also has a shared in-browser UI check (contrast, text size, tap targets, overflow and chart proportions). With the dev server running, load `frontend/scripts/ui-check.js` in the page and call `await window.uiCheck()`.

## Repository layout

```
backend/            FastAPI app, sync worker, metrics, MCP server, tests
frontend/           React dashboard, tests, scripts/ui-check.js
docs/               requirements, design system, guides, backlog (see docs/README.md)
design/mockups/     clickable design mockups. Git-ignored: they contain real personal data
.claude/            launch configs and the vendored ui-ux-pro-max skill (MIT, see its LICENSE)
CHANGELOG.md        release notes
```

## Versioning

- Releases are tagged `vX.Y.Z` on `main`, and both `frontend/package.json` and `backend/pyproject.toml` carry the same version.
- Each release gets an entry in [CHANGELOG.md](CHANGELOG.md). Its detailed requirements live in `docs/requirements/` (e.g. `requirements-release-0.2.md`).

## Before publishing this repository

This repo is meant to stay local and private. Before adding any remote or making it public:

1. **Never committed, by design:**
   - `backend/.env` (secrets)
   - `backend/data/` (your health database)
   - `design/mockups/` (real data inlined in the mockups)
   - `docs/archive/raw/` (raw notes)

   Check with `git check-ignore -v <path>`.
2. **Tracked docs mention a few real personal figures as examples**, mainly bug write-ups in `docs/backlog.md` and `docs/requirements/`. Review and redact them first.
3. Search the history too, e.g. `git log -p | grep -i <something personal>`. A file removed in a later commit is still in the history.
