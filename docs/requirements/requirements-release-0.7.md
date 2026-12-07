# FitBit Port — Release 0.7 Requirements Specification

_Status: **APPROVED and BUILT 2026-12-07**, released as **0.7.0** (the user asked for these three backlog items: "do 1, 2 and 4"). R7-03 ships **untested on a real export**, with an in-app note (the user's call); check it against the real export when it arrives · Drafted by the orchestrator session · Follows [requirements-release-0.4.md](requirements-release-0.4.md) (releases 0.4.0–0.6.0)._

Three backlog items: reorder goals, an on/off switch for the background service, and an import of older Fitbit history from a Google Takeout export.

## R7-01 (S) — Reorder goals

_From the backlog entry "Goals: reorder goals" (2026-12-07)._
- [ ] Each goal card on the Goals page has **Move up / Move down** controls (compact icon buttons with 44 px hit areas and clear labels; keyboard and screen-reader friendly). The first card has no "up", the last no "down".
- [ ] The order is saved (a `position` column on `goals`, set for existing rows by creation order) and used everywhere goals are listed: the Goals page, Today, and the coach's `get_goals`.
- [ ] API: `PUT /api/goals/order` with the full list of goal ids in order (validated: same set of ids). New goals go to the end.

## R7-02 (S) — Background service on/off switch

_From the backlog entry "Background service: on/off switch" (2026-12-06)._ The service stays optional: in normal use you start the app before using it.
- [ ] Settings → **Sync** gets a "Keep syncing when the dashboard is closed" switch with the current state in plain words: "On: syncs every 30 minutes, starts at login" / "Off" / "Not installed" / "Not available on this system".
- [ ] **On** = installed, enabled at login and running (`systemctl --user`); **Off** = disabled at login. Turning it off doesn't kill the backend that is answering the request: if the dashboard is being served by the service itself, it stops after replying and the page says the backend is stopping and how to start it again (`make dev`).
- [ ] The backend runs only fixed, known commands (no user input in the command line), user-level systemd only (never sudo), and reports failures in plain words.
- [ ] `make service-on` / `make service-off` do the same from the terminal. Demo mode hides the switch.

## R7-03 (M) — Import older Fitbit history from Google Takeout

The Google Health API holds device data only from 2026-09-18 for this account (see [history-import.md](../guides/history-import.md)). Older history lives in Fitbit's own export via Google Takeout.
- [ ] Settings → **History import** gets a second option: "Import a Fitbit export (Google Takeout)". The user enters the path of the downloaded `.zip` or its unzipped folder on this computer (the file never leaves the machine and is never copied into the repo).
- [ ] The importer reads the Fitbit export's JSON/CSV files for: sleep sessions (with stages), daily steps, resting heart rate, HRV, SpO2, breathing rate, skin temperature, active zone minutes, workouts and distance, mapping each to the same tables and units the sync uses.
- [ ] **Only fills gaps:** for any date and type the app already has from the API, the API data wins and the export is skipped. Re-running the import is idempotent.
- [ ] Runs in the background with per-type progress (rows imported, date range, skipped), resumable, and reports unknown or unreadable files instead of failing. Metrics and baselines recompute afterwards.
- [ ] A guide (`docs/guides/takeout-import.md`): how to request the Fitbit export from Google Takeout, what's imported, and that the export contains personal data and should be kept private.
- [ ] Tests use small synthetic fixture files in the export's format, never real data.

**Dependency:** the user requests the export (Google Takeout → Fitbit) now; it can take hours to days. The importer is built against the documented format and fixtures, then checked against the real export (read-only, nothing committed) when it arrives.

## Non-functional

- Quality gates as before: `make check` passes; new logic has tests; UI changes pass `ui-check.js` at 375 and 1920, light and dark.
- Privacy: no personal data in git (fixtures are synthetic); the export path and contents stay local.

## Delivery

Two Sonnet workers in parallel with separate files: (1) R7-01 + R7-02, (2) R7-03. Then a review, browser checks, and release **0.7.0**.
