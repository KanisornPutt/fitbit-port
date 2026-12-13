# FitBit Port — Requirements: release 0.12.1 (allowed addresses in `.env`, testable motion)

_Status: **APPROVED 2026-12-13** as recommended (D-A1–D-A3, D-B1–D-B3). **BUILT 2026-12-13** on branch `release-0.12.1` (from `release-0.12`), not released; see the build log. Release 0.12.1 (your call, 2026-12-13: "for this 0.12.x"), built after 0.12.0 is released. · Backlog item 6 (motion), deployment plan stage 1 (config cleanup)._

## Background

Two small pieces of housekeeping from the 2026-12-13 project review:

1. **Allowed addresses are hard-coded.** The cross-site write guard in `backend/app/main.py` (`_LOCAL_ORIGINS`) lists `frontend_url` plus six fixed addresses (`localhost`/`127.0.0.1` on 5173, 5174 and 8000). Any other address needs a code change. Two current effects:
   - The `frontend-demo-check` launch config serves the demo on **:5175**, which isn't on the list. Writes from that page are probably refused with 403 (not yet confirmed in a browser).
   - The deployment plan (stage 1, and the Tailscale `.ts.net` address in stage 2.5) needs the list to come from `.env`.
2. **Four 0.10 motion pieces were never seen in a browser** (backlog item 6): the saved toast, the Undo bar on a coach try, the Settings dialogs and the coach's confirmation cards. Demo data can't set them off (the coach is off in demo, and the rest need real actions or open coach tries), so they were only checked in unit tests and CSS.

## Part A — Allowed addresses from `.env`

### Decisions

- **D-A1 — Default when the setting is unset.** _Recommended:_ **keep today's list as the default**, so nothing changes for a `.env` without the new line. _Alternative:_ default to `frontend_url` only. That's stricter, but it silently breaks `make demo` and the backend's own :8000 pages until `.env` is edited.
- **D-A2 — Replace or add to.** _Recommended:_ **`ALLOWED_ORIGINS` replaces the default list**, and `frontend_url` is always allowed. Then you can narrow the list, for example in Docker. _Alternative:_ `EXTRA_ALLOWED_ORIGINS` adds to the fixed list. Simpler, but the fixed list can never be shrunk.
- **D-A3 — Demo-check port.** _Recommended:_ **add :5175 to the default list** (it's one of this repo's own launch configs), rather than making `make demo` pass the setting in.

### Requirements

- **RA-01 (backend).** New setting `allowed_origins: str` in `app/config.py` (env `ALLOWED_ORIGINS`), a comma-separated list. Spaces and trailing `/` are trimmed, and empty items are ignored. Unset or blank means the default list (D-A1, plus :5175 per D-A3). The guard uses that list plus `frontend_url` (D-A2). It is read once at start-up, so a change needs a restart.
- **RA-02 (backend).** A malformed item (not `http://` or `https://` followed by a host, and optionally a port) is skipped and logged as a warning at start-up. It never stops the app from starting.
- **RA-03 (docs).** Add `ALLOWED_ORIGINS` to `.env.example` with a short comment and an example. Note it in the background-service guide and in the deployment plan's stage 1 list.
- **RA-04 (tests).** Extend `test_cross_site_guard.py` to cover: the default list, a custom list (an origin on it is allowed, one off it is refused), `frontend_url` always allowed, blank meaning the default, a malformed item skipped, and no `Origin` header (curl or MCP) still allowed.

## Part B — Make the unchecked motion testable

### Decisions

- **D-B1 — How to set them off.** _Recommended:_ **a dev-only Motion preview page** at `/dev/motion`. It shows each of the four pieces with made-up props, each with a button to start it (show the toast, answer a try and Undo it, open each dialog, add a confirmation card and confirm or reject it). It needs no data, no coach and no backend writes, so it works in `make dev` and against demo. _Alternative 1:_ have `seed_demo.py` add open coach tries and a pending confirmation. That only covers two of the four, and the confirmation card needs the chat panel, which is off in demo. _Alternative 2:_ keep checking by hand in normal use (today's state).
- **D-B2 — Kept out of the real app.** _Recommended:_ the route and its module load **only when `import.meta.env.DEV`** (a lazy import inside that check), so a production build has neither, and it never appears in the sidebar. _Alternative:_ a hidden route in every build. Simpler, but it ships test-only code.
- **D-B3 — Real components or copies.** _Recommended:_ the page renders **the real components** (`SavedToast`, the coach-notes `TryRow`, the Settings `Modal`, `ConfirmCard`). Export `TryRow` if needed. Copies would test the copies, not the app.

### Requirements

- **RB-01 (frontend).** `frontend/src/pages/dev/MotionPreview.tsx`, routed at `/dev/motion` only in dev builds (D-B2). One section per piece, each with a short label and its trigger buttons:
  - **Saved toast:** a "Show toast" button. It shows, then dismisses itself after its usual time.
  - **Undo bar:** a try row with Kept / Skipped. Answering shows the outcome with Undo, and Undo returns it to open. It disappears after `UNDO_MS` as on Today.
  - **Settings dialogs:** buttons for the Modal as it's used by the Logs, Wipe and Backup-folder dialogs, including the busy state, with nothing behind them doing any work.
  - **Confirmation cards:** "Add card" adds a pending `ConfirmCard`, and Confirm / Reject plays its outcome, with handlers that don't call the API.
- **RB-02 (frontend).** A "Reduced motion" switch on the page sets the existing `fp-reduced-motion` testing key and reloads, so both paths can be seen without changing the OS setting.
- **RB-03 (tests).** A unit test that the route is absent when `DEV` is false and present when it's true, plus a render test of the page with all four sections.
- **RB-04 (check).** Look at all four on `/dev/motion` in the browser at 375, 1512 and 1920, light and dark, both with motion on and reduced. A `ui-check.js` pass on the page covers contrast and layout. Then mark backlog item 6 done, with what was seen.

## Checks

- [x] `make check` passes.
- [ ] Part A: with no `ALLOWED_ORIGINS`, `make demo` on :5174 and the demo-check page on :5175 can both save (for example a goal). With `ALLOWED_ORIGINS=http://localhost:5173`, a write from :5174 gets 403.
- [x] Part B: `pnpm build` output has no `MotionPreview` (`grep -r MotionPreview frontend/dist` finds nothing). `/dev/motion` works in `make dev`. RB-04 done.

## Out of scope

- The other deployment stage 1 items (container, volume, the frontend's own ports) stay in the deployment plan.
- A login, and the Add to Home Screen manifest: deployment phase (stage 2.5), your call 2026-12-13.

## Build log

- **2026-12-13, built on `release-0.12.1`.**
  - **Part A.** `app/origins.py` (default list with :5175, parsing, warnings), the `allowed_origins` setting, the guard in `main.py` reading it, `.env.example`, and a "Pages allowed to change data" section in the background-service guide. `test_cross_site_guard.py` has 8 new tests (blank, default ports, custom list replaces default, `frontend_url` kept, malformed skipped with warnings, guard with a custom list, :5175 allowed by default).
  - **Part B.** `pages/dev/MotionPreview.tsx` at `/dev/motion`, lazy-loaded only when `import.meta.env.DEV`. To use the real components: `TryRow` and `UNDO_MS` are exported from `CoachNotesCard` (with an optional `save` prop, which the preview uses so nothing is written), `ChatContext` and `NO_CHAT` from `ChatProvider`, and `WipeDialog`, `DeleteDialog` (Logs) and `MoveDialog` (backup folder) from their cards. There are 5 tests: the route exists in dev and is absent when `DEV` is false, all four sections render, and the toast, dialog, confirmation card and try/Undo flows work without `fetch`.
  - **Bug found with the preview:** the Undo bar (`absolute bottom-0`) had no positioned try row to sit in. On Today it ran along the bottom of the whole Coach notes card (an `@container`, which acts as the containing block); in the preview it ran along the bottom of the window. Fixed with `relative` on the try row, plus a test.
  - **Checks.** `make check`: 834 backend, 596 frontend, `tsc -b` clean. A production `vite build` has no `MotionPreview`, `Motion preview` or `dev/motion` anywhere in its output. Browser (demo-check frontend on :5175): toast in and out (gone by 3.5 s); Undo bar on the row's bottom edge, shrinking; Wipe dialog busy state (all buttons disabled, then closes), Logs and Move dialogs open, and Esc closes each; confirmation card Save shows "Saved. See it on Goals."; with reduced motion, Undo still works and there's no bar. `ui-check.js` found nothing at 375 dark, 375 light, 1920 light or 1512 dark (with reduced motion): no contrast failures, overflow, small text, small tap targets or layout shift.
  - **Not checked:** the "Part A" save from :5174 and :5175 against a running demo backend (only the guard itself was tested, in unit tests). The demo backend wasn't running, so the preview page's background requests got 502s, which don't affect the page.
- **2026-12-13, later: Settings section-list fix (user report).** Clicking "Wipe data" in Settings → "On this page" left Backups highlighted. Cause: during the click's smooth scroll the IntersectionObserver gave the highlight to each card passing the band (10–30% from the top), and the last cards can never reach that band because the page bottoms out. Fix in `SectionList` (`pages/Settings.tsx`, e3bd424): a click locks the highlight until `scrollend` (or 1.2 s); at the bottom of the page the last card wins, and at the top the first. 3 tests (lock during the scroll, Wipe data kept, the top and bottom rules). Browser (demo on :5175, 1512 wide, coach panel collapsed): clicking Wipe data scrolls to the bottom and keeps Wipe data; clicking Logs keeps Logs; a normal scroll mid-page follows the cards, the bottom shows Wipe data, and the top shows Health profile. `make check`: 834 backend, 598 frontend.
