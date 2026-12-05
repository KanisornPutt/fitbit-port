# FitBit Port — Release 0.3 Requirements Specification (Housekeeping)

_Status: **APPROVED and BUILT 2026-12-05** (the user accepted every recommendation in §5) · Drafted 2026-12-05 by the orchestrator session · Follows [requirements-release-0.2.md](requirements-release-0.2.md)._

Release 0.3 is a housekeeping release. There are no new dashboard features. It makes the app dependable to live with day to day, before Phase 6 (the AI Coach) starts. Approved 2026-12-05; built per §6.

## 1. Why now

Three things surfaced since 0.2:
- **Gaps when the app isn't running.** Sync only happens while the backend runs. On 2026-12-05 the servers had been off for 5 days, so Dec 1–5 only arrived on restart. That's harmless here, because Google keeps the data, but nothing warns you about it.
- **History stops at 90 days.** The first sync backfilled 90 days (daily data from 2026-08-25, sleep from 2026-09-18), but the user has worn the Fitbit for months longer.
- **Nothing protects the code or the data.** No CI runs tests on push, there are no database backups, and the 7-day sign-in expiry is only flagged a day ahead.

## 2. Scope

**In scope:** R3-01 … R3-08 below.

**Out of scope:**
- The AI Coach (Phase 6), which comes next.
- New dashboard features.
- Leaving OAuth Testing mode. The user decided 2026-11-30 to stay in Testing.

## 3. Requirements

MoSCoW priority. Acceptance criteria are checkboxes.

### Epic A — Safety nets

**R3-01 (M) — Continuous integration on GitHub.**
A GitHub Actions workflow runs on every push and PR to `main`: backend `pytest`, plus frontend `vitest`, `tsc -b` and `vite build`.
- [ ] The workflow is in `.github/workflows/ci.yml`, with cached `uv` and `pnpm` dependencies.
- [ ] A red check on a deliberately broken test, and green on `main`.
- [ ] No secrets are needed. Tests use fixtures, never the real DB or Google.
- [ ] A status badge in the README.

**R3-02 (M) — Automatic local database backups.**
- [ ] A nightly scheduled job (APScheduler, around 03:00 local) writes a consistent copy of the SQLite DB using SQLite's online-backup API, safe while the app is running.
- [ ] Backups go to a local folder outside the repo, or git-ignored, with timestamped files.
- [ ] Keep 14 daily backups plus 1 per month for 6 months; older ones are deleted automatically.
- [ ] Settings shows the last backup's time and size, and has a "Back up now" action.
- [ ] A documented restore procedure in `docs/guides/`, tested once by restoring into a scratch copy.
- [ ] Backups contain the encrypted token table. That's acceptable because they stay local. The guide says so.

**R3-03 (S) — Earlier sign-in expiry reminder.**
Today the warning starts after day 6.
- [ ] A countdown from `obtained_at` shows in Settings and the sidebar from day 5 ("Sign-in expires in about 2 days, reconnect any time").
- [ ] On day 7, the existing "expired" state appears.
- [ ] An optional browser notification while the dashboard is open, asked for once and off by default (Q3).

### Epic B — Complete, continuous data

**R3-04 (M) — Deeper history backfill.**
- [ ] Find out how far back the Google Health API returns data for this account, per data type, and document the finding.
- [ ] A one-time "Import full history" action in Settings fetches everything older than the current earliest record, in chunks, with progress (per type: done / in progress / failed).
- [ ] It can be resumed after interruption, and stays within rate limits (the existing 429 backoff).
- [ ] Metrics and baselines recompute afterwards.
- [ ] `sync_backfill_days` stays the default for first runs; the import is opt-in.

**R3-05 (S) — Sync keeps running when the dashboard isn't open.**
- [ ] A documented, opt-in way to run the backend as a background user service that starts at login, e.g. a systemd user unit installed by `make service-install` and removed by `make service-uninstall`. The scheduler then syncs every 30 minutes, so there are no gaps.
- [ ] Settings shows "Last synced …", and highlights it when the last sync is more than 2 hours old.

### Epic C — Correctness and process

**R3-06 (S) — MCP journal updates don't wipe tags or factors.**
Today an omitted `mood_tags` or `factors` clears that day's set. Claude Desktop updating only the mood would erase your feelings and factors.
- [ ] For MCP `log_journal` and `POST /api/journal`, **omitted means keep existing** and an **explicit `[]` means clear**.
- [ ] The dashboard keeps sending both arrays explicitly.
- [ ] Tests cover all three cases (omitted, empty, values).

**R3-07 (S) — Release process documented, with GitHub Releases.**
- [ ] `docs/guides/release-process.md`:
  - bump the version in both package files;
  - update the CHANGELOG;
  - tag `vX.Y.Z`;
  - push;
  - create the GitHub Release from the changelog entry.
- [ ] A GitHub Release exists for `v0.2.0` (and optionally `v0.1.0`). This needs the GitHub CLI or the website (Q4).

**R3-08 (C) — Developer conveniences.**
- [ ] `make check` runs everything CI runs, locally.
- [ ] A `pre-push` reminder in the docs to run the README's "Before publishing" checklist if the repo's visibility ever changes.

## 4. Non-functional

- **No new dependencies** beyond what CI needs. Backups use Python's standard `sqlite3`.
- **Privacy:** backups, history imports and the service all stay local, and no health data goes to GitHub. CI uses only test fixtures.
- **Quality gates as in 0.2:** tests, types and build pass; new logic has tests; each worker commits only its own files.
- **UI changes** (Settings additions) pass `frontend/scripts/ui-check.js` at 375 and 1920 in light and dark.

## 5. Decisions (the user accepted every recommendation on 2026-12-05)

| # | Question | Decision |
|---|---|---|
| Q1 | Where do backups go? | **`~/.local/share/fitbit-port/backups/`**: outside the repo, and survives repo moves. |
| Q2 | Run the backend as a background service (R3-05)? | **Yes, opt-in via `make service-install`.** It ends the "app was closed, data gap" problem. |
| Q3 | Browser notification for sign-in expiry? | **Off by default.** The countdown banner is enough; enable only if you want it. |
| Q4 | How to create GitHub Releases? | **Install the GitHub CLI (`gh`), then you run `gh auth login` once.** I can't do the login for you. Alternatively, paste the changelog into GitHub's web form yourself. |
| Q5 | How far back should the history import go? | **Everything the API will return.** It's a one-time, resumable import. |

## 6. Delivery plan (after approval)

The work splits into independent pieces with few shared files, so they can run in parallel on Sonnet (Haiku for the mechanical parts):

| Worker | Items |
|---|---|
| CI and process (Haiku) | R3-01, R3-07 (docs part), R3-08 |
| Backups (Sonnet) | R3-02 |
| History import (Sonnet) | R3-04. It starts with the "how far back" investigation and reports before importing anything. |
| Sync and journal (Sonnet) | R3-03, R3-05, R3-06 |

Then I verify the combined result, a short Settings check runs in the browser, and the release ships: CHANGELOG `0.3.0`, tag `v0.3.0`, push, and the GitHub Release if Q4 is resolved.


## 7. Build log (2026-12-05)

**Commits:**

| Commit | What |
|---|---|
| `f0f5ce2` | CI workflow, release-process guide, README badge and guide links (R3-01, R3-07 docs) |
| `3be3217`, `1a5cf61` | Backups: nightly gzip-compressed online backup, retention, `/api/backup/*`, BackupCard, restore guide (R3-02). A live backup is 39 MB, compressed from 282 MB. |
| `17a9f6e` | Expiry countdown from day 5 and opt-in notification (R3-03); systemd user unit and `make service-*` (R3-05); journal omitted-means-keep (R3-06); `make check` (R3-08) |
| `7f58be4` | History import (R3-04) |
| `129574f` | Today and JournalCard tests pin their clock. A whole-suite run with the clock shifted +60 days found no other date-dependent tests. |
| `7f38fb7` | Settings wiring for the backup and import cards; ui-check measures label tap targets |

**R3-04 finding:** the Google Health API has no device data (steps, heart rate, sleep, daily vitals) before 2026-09-18/19, which the 90-day sync already covers. Workouts and total calories go back to 2026-07-30. Older Fitbit history would need a Google Takeout export, a possible future import. Details: [../guides/history-import.md](../guides/history-import.md).

**Verified by the orchestrator:**
- `make check`: 200 backend and 236 frontend tests, `tsc -b` and `vite build` all pass.
- Settings `ui-check` is clean at 375 and 1920 in light and dark.
- New endpoints respond live.

**Not verified here, needs the user or GitHub:**
- **R3-01:** the first CI run on GitHub, visible on the repo's Actions tab after the v0.3.0 push. The "red on a broken test" check is not exercised.
- **R3-05:** `make service-install` is opt-in. The rendered unit passes `systemd-analyze --user verify`.
- **R3-07:** the GitHub Release pages need `gh` plus `gh auth login`, or the web form.
- **R3-04:** the real import has not been run; the user starts it from Settings.
