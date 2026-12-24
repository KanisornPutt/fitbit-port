# FitBit Port docs

| Area | Document | What it holds |
|---|---|---|
| Requirements | [requirements/functional-requirements.md](requirements/functional-requirements.md) | Numbered FR-xxx requirements, as shipped |
| | [requirements/non-functional-requirements.md](requirements/non-functional-requirements.md) | NFR-xxx: privacy, performance, reliability, config |
| | [requirements/requirements-release-0.2.md](requirements/requirements-release-0.2.md) | Release 0.2 spec: decisions, acceptance criteria, build log |
| | [requirements/requirements-release-0.3.md](requirements/requirements-release-0.3.md) | Release 0.3 spec (housekeeping): decisions, build log |
| | [requirements/requirements-release-0.4.md](requirements/requirements-release-0.4.md) | Release 0.4 spec (AI Coach, six phases): phase 1 approved, decisions open |
| | [requirements/requirements-release-0.7.md](requirements/requirements-release-0.7.md) | Release 0.7 spec: reorder goals, background-service switch, Google Takeout import (removed in 0.11.1; a new one for the CSV export came in 0.12.0) |
| | [requirements/requirements-release-0.8.md](requirements/requirements-release-0.8.md) | Release 0.8 spec: faster sync, warm coach, motion pass (before 1.0) |
| | [requirements/requirements-hrv.md](requirements/requirements-hrv.md) | Release 0.9 spec: UI/UX fixes (UX-01..05) and the HRV method (RH-01..06) |
| | [requirements/requirements-account-switch.md](requirements/requirements-account-switch.md) | 0.12.0: one account per database, Disconnect, Wipe data |
| | [requirements/requirements-backup-restore.md](requirements/requirements-backup-restore.md) | 0.12.0: restore a backup from Settings |
| | [requirements/requirements-takeout-import.md](requirements/requirements-takeout-import.md) | 0.12.0: import a Google Health Takeout export, with the real export's findings |
| | [requirements/requirements-release-0.12.1.md](requirements/requirements-release-0.12.1.md) · [naps](requirements/requirements-naps.md) | 0.12.1: allowed origins, motion preview, nap detail |
| | [requirements/requirements-release-0.12.2.md](requirements/requirements-release-0.12.2.md) | 0.12.2: early warning, weekly review, chart labels |
| | [requirements/requirements-habit-goals.md](requirements/requirements-habit-goals.md) | 0.12.3: habit goals (bedtime, wake time, every day or N days a week), results as context |
| | [requirements/requirements-daytime-heart-rate.md](requirements/requirements-daytime-heart-rate.md) · [activity heart rate](requirements/requirements-activity-heart-rate.md) | 0.13.0: heart rate through the day, heart rate during an activity, zones 1–5 |
| | [requirements/requirements-coach-writing.md](requirements/requirements-coach-writing.md) | 0.13.0: a clear "coach is writing" state |
| | [requirements/requirements-heart-load.md](requirements/requirements-heart-load.md) | 0.13.0: heart load (our own Cardio Load) and Training load on Insights |
| | [requirements/requirements-release-0.14.md](requirements/requirements-release-0.14.md) | 0.14 "Self-hosted" (draft): Docker, Oracle + Tailscale, PWA, copy to this PC |
| | [requirements/requirements-hrv-verdict-sleep-score.md](requirements/requirements-hrv-verdict-sleep-score.md) | 0.14.x (draft): HRV verdict you can act on, sleep score by the calendar |
| Design | [design/design-system.md](design/design-system.md) | "Field Notes" + Garden palette: tokens, type, theme, responsive rules, patterns |
| | [design/inspiration-and-credits.md](design/inspiration-and-credits.md) | Projects and references the design builds on |
| Guides | [guides/google-oauth-setup.md](guides/google-oauth-setup.md) | Set up your own Google OAuth client and `.env`: steps, trade-offs, troubleshooting |
| | [guides/mcp-server-setup.md](guides/mcp-server-setup.md) | Register the MCP server in Claude Desktop or Claude Code |
| | [guides/oauth-testing-mode.md](guides/oauth-testing-mode.md) | Why the sign-in expires weekly, and the options (Personal mode etc.) |
| | [guides/release-process.md](guides/release-process.md) | Cut a release: version bump, changelog, tag, push and GitHub Release |
| | [guides/backup-restore.md](guides/backup-restore.md) | Local SQLite backups, the schedule, and how to restore one |
| | [guides/takeout-import.md](guides/takeout-import.md) | Import a Google Health Takeout export: what's read, what's skipped, privacy |
| | [guides/background-service.md](guides/background-service.md) | Run the backend as a background user service so sync continues |
| | [guides/demo-mode.md](guides/demo-mode.md) | `make demo`: the app on synthetic data with sync off, for screenshots and demos |
| Releases | [releases/v0.13.0.md](releases/v0.13.0.md) | Release notes for 0.13.0: heart rate through the day, zones, heart load |
| | [releases/v0.12.0-v0.12.3.md](releases/v0.12.0-v0.12.3.md) | Release notes for the 0.12 line: account switch, restore, naps, weekly review, habit goals |
| | [releases/v0.11.0-v0.11.1.md](releases/v0.11.0-v0.11.1.md) | Release notes for the 0.11 line: sleep score, overnight HRV |
| | [releases/v0.10.1.md](releases/v0.10.1.md) · [v0.10.0](releases/v0.10.0.md) | Release notes for the 0.10 line: motion |
| | [releases/v0.9.1.md](releases/v0.9.1.md) · [v0.9.0](releases/v0.9.0.md) | Release notes for 0.9.x: the UI/UX pass, the HRV method, one sleep figure |
| | [releases/v0.8.2.md](releases/v0.8.2.md) · [v0.8.1](releases/v0.8.1.md) · [v0.8.0](releases/v0.8.0.md) | Release notes for 0.8.x |
| | [releases/v0.7.0.md](releases/v0.7.0.md) | Release notes for 0.7.0, with a screenshot |
| | [releases/v0.4.0-v0.6.0.md](releases/v0.4.0-v0.6.0.md) | Release notes for the AI Coach releases, 0.4.0–0.6.0 |
| Images | [images/](images/) | README and release-note screenshots, all from `make demo` (synthetic data) |
| Planning | [backlog.md](backlog.md) | Feedback, findings and follow-ups, with their status |

**Local only, git-ignored:**
- `archive/raw/`: the original raw requirements and architecture notes.
- `../design/mockups/`: the clickable mockups, which contain real personal data.

Both exist only on the original machine.

Release notes are in [../CHANGELOG.md](../CHANGELOG.md).
