# FitBit Port — Requirements: log files and a Logs card in Settings

_Status: **APPROVED 2026-12-12** as recommended (D1–D7), with the card moved to the end and the call count updated. Planned for **0.11.0** (R11-10 in [requirements-release-0.11.md](requirements-release-0.11.md)), added 2026-12-11. · New item, from the local-dev launcher discussion (2026-12-11)._

## Problem

The app has no log files and doesn't set up Python logging at all.

- **Where output goes today:**

  | How the app runs | Where its output goes |
  |---|---|
  | Background service (`make service-on`) | The systemd journal (`journalctl --user -u fitbit-port`) |
  | `make dev` | The terminal only, so it's gone when the terminal closes |
  | `make demo` | `backend/data/demo-*.log`, through a shell redirect |
  | `fitbit-port` launcher (outside the repo) | `~/.local/state/fitbit-port/`, through a shell redirect |
  | Docker (planned) / desktop app (stage 5) | `docker logs` only / nowhere |

- **Messages are lost.** Uvicorn sets up only its own loggers, so the app's 6 `logger.info` lines are never shown: backup written, sync skipped, digest saved, migration started, history fetch stopped. Its 25 warnings and exceptions do reach the terminal, but through Python's fallback output, with no time or logger name.
- **No way to find logs from the app.** When something goes wrong, you can't see from the app where to look.

Docker alone wouldn't fix this. It only collects what the app prints, and it doesn't help the service or the desktop app. So logging is set up in the app itself and works the same however the app runs.

## Decisions

- **D1 — Folder.** _Recommended:_ `backend/data/logs/`, next to the database. It's already git-ignored, and in Docker it sits on the data volume. **No setting in the app** to change it (your call, 2026-12-11). An environment variable, `LOG_DIR`, can still move it for Docker or the desktop app. _Alternative:_ `~/.local/state/fitbit-port/logs` (the Linux standard). Not recommended, because it puts the app's files in two places and needs its own Docker volume.
- **D2 — Size limit.** _Recommended:_ rotate at **5 MB, keep 3 old files** per log, so at most about 20 MB per log. No clean-up job needed. _Alternative:_ rotate daily and keep 14 days. Not recommended, because a bad day (a sync error loop) could still grow without limit.
- **D3 — Delete.** _Recommended:_ one **Delete all logs** button, with no options (your call, 2026-12-11) and a confirm dialog. It removes the old files and empties the files the app is writing to at that moment. Deleting those would leave the app writing to a file that no longer exists. New lines start straight after.
- **D4 — Which processes write files.** _Recommended:_ the backend (API, scheduler, sync) writes `backend.log`, and the MCP server writes `mcp.log`. Each process has its own file, because two processes rotating one file break each other. The MCP server uses stdout to talk to Claude, so it logs only to its file and stderr, never stdout. One-off commands (`make sync`, `make eval`, scripts) print to the terminal only.
- **D5 — Uvicorn's request log.** _Recommended:_ **not written to the file.** It adds one line per request, and the 30-minute sync and page polling would bury the useful lines. It still prints in the terminal or journal as today. Uvicorn's own warnings and errors go to the file.
- **D6 — Level.** _Recommended:_ `INFO` by default. The `LOG_LEVEL` environment variable can change it (e.g. `DEBUG`), with no setting in the app.
- **D7 — Show where the logs are.** _Recommended:_ the card shows the folder path with a **Copy** button, the total size, and **Show in folder**, which reuses the backups card's opener (`/api/backup/reveal`, `_opener()`). Where no opener exists (Docker, a server with no desktop), Show in folder is disabled, with the existing WhyDisabled tooltip explaining why. Copy and the path still work.

## Requirements

- **RL-01 (backend) — Logging setup.** One function, `setup_logging(process_name)` in `app/logging_setup.py`, is called once at backend start-up and at MCP server start-up.
  - It sends the `app.*` and `mcp_server.*` loggers, plus uvicorn's error logger, to a rotating file in the log folder (D1, D2, D4).
  - It also sends them to stderr, so the journal, `docker logs` and the terminal still show everything.
  - Line format: `2026-12-11 08:30:00 INFO app.main: database backup written: …`. Times are local, to match the rest of the app.
  - Level comes from `LOG_LEVEL` (D6). Uvicorn's access log stays off the file (D5).
  - Running it twice adds no duplicate handlers, so `--reload` and tests are safe.
- **RL-02 (config)** `config.py` gains `log_dir` (default `DATA_DIR / "logs"`, created on start) and `log_level` (default `INFO`). Both can be set from the environment and `.env`. The demo (`make demo`) points `LOG_DIR` at `backend/data/demo-logs` so it never mixes with the real logs.
- **RL-03 (privacy) — Nothing personal in the logs.**
  - A log line may contain data types, dates, counts, error codes, IDs, file paths and exception text.
  - It must never contain health values, journal or chat text, coach answers, or tokens and other secrets.
  - All 34 current log calls already follow this (31 checked 2026-12-11; the 3 added in 0.11 checked 2026-12-12).
  - A test scans the log calls in `backend/app` and `backend/mcp_server`, and fails on obviously risky arguments such as `token`, `secret`, `password`, `content`, `message`, `payload` or `note["text"]`.
  - The rule goes in `docs/requirements/non-functional-requirements.md`.
- **RL-04 (API)** These are new endpoints under `/api/logs`:
  - `GET /api/logs` returns `{ path, total_bytes, files: [{ name, bytes, modified }], can_reveal }`.
  - `POST /api/logs/reveal` opens the folder, or returns 409 with a reason if no opener exists.
  - `POST /api/logs/delete-all` removes the old files and empties the current ones (D3), then returns the new `GET` result.
  - The endpoints only ever touch `*.log` and `*.log.N` files inside the log folder, never anything outside it.
- **RL-05 (Settings) — Logs card.** It goes after Backups, at the end of the page (Settings was reordered in 0.11), and joins the side list.
  - It uses the same two-zone layout as the other cards (`Zones.tsx`).
  - It shows the folder path in monospace with a **Copy** button, which gives brief "Copied" feedback. The total size is shown as e.g. "1.2 MB in 3 files".
  - **Show in folder** works as in D7.
  - **Delete all logs** opens a confirm dialog (`Modal.tsx`): "Delete all log files? This can't be undone. The app keeps logging from now on." After it, a toast confirms and the size updates.
  - With no logs yet, the card says "No logs yet" and Delete is disabled, with a WhyDisabled reason.
- **RL-06 (docs)**
  - The README and `docs/guides/background-service.md` say where logs are and that the journal still has them.
  - A short "Logs" section goes in the deploy notes: in Docker, mount `/app/backend/data` and `docker logs` still works.
  - `docs/guides/demo-mode.md` names the demo log folder.
- **RL-08 (added 2026-12-12, your request) — Success lines, not only failures.**
  - Each finished sync writes one line, e.g. `sync done in 12.3s: 13 of 14 data types ok, failed: sleep; 436 rows stored (heart_rate 340, steps 96)`. "Rows stored" includes the overlap that is re-fetched every time.
  - Each coach run writes one line, e.g. `coach chat answered in 8.2s (opus, 3 turns, 2 tools)`, or `failed after …: timeout`, `stopped after …`, `refused: busy`. This covers chat, digest and page notes.
  - Neither line includes the question, the answer or any health value.
- **RL-07 (launcher, outside the repo)** The `fitbit-port` script in `~/.local/bin` stops saving the backend's output, because the app now writes its own file. It keeps the frontend log, and prints the app's log folder on start.

## Acceptance

- [x] With the backend running, a scheduled backup writes an `INFO … database backup written` line to `backend/data/logs/backend.log`, and the same line shows in the terminal or journal.
- [x] Starting the MCP server writes to `mcp.log` and nothing to stdout except the protocol. An MCP client still connects.
- [x] A forced 5 MB rotation (small limit in a test) keeps exactly 3 old files.
- [x] Delete all removes the old files and empties the current ones. The next log line lands in a fresh `backend.log`. Nothing outside the log folder is touched (test with a decoy file).
- [x] `--reload` and repeated `setup_logging` calls don't duplicate lines.
- [x] The privacy test (RL-03) passes, and fails on a planted `logger.info("…%s", token)`.
- [x] The Logs card shows the right path and size. Copy, Show in folder, Delete and the empty state work. Unit tests cover the card's states.
- [x] `make check` passes. Settings is checked with `ui-check.js` at 375, 1512 and 1920, light and dark.
- [x] Release: version bump, a CHANGELOG entry, release notes. Push and tag only when you say so.

## Out of scope

- Viewing or downloading logs inside the app. A "Copy last 200 lines" button would help with bug reports; it's left for later.
- Frontend (browser) logs, sending logs anywhere, and log-level or folder settings in the app.
- The Claude Code process's own logs (they live under `~/.claude`).
- Docker setup itself. That happens in the deployment session, which reuses `LOG_DIR` and the stderr output.

## Build log

- **2026-12-12, built on `release-0.11`.** RL-01..07 as specified.
  - **Backend:** `app/logging_setup.py` (`setup_logging("backend")` at the start of the lifespan, `setup_logging("mcp")` in the MCP server's `main()`). `config.py` gains `log_dir`, `log_level` and `log_dir_path()`. `app/api/logs.py` has `GET /api/logs`, `POST /api/logs/reveal` and `POST /api/logs/delete-all`. The test fixture points `log_dir` at a temp folder, so tests never write the real logs.
  - **Frontend:** `components/settings/LogsCard.tsx` comes after Backups, and Logs joins the side list.
  - **Docs and demo:** README "Logs", background-service guide, demo guide, NFR-023. `make demo` and the `backend-demo-check` preview set `LOG_DIR` to `data/demo-logs`. The launcher no longer saves the backend's output.
- **Small differences from the spec:**
  - When Show in folder can't open a folder, it answers **501**, not 409, to match the backups card's reveal. It's also off in demo mode, like that one.
  - The delete confirmation is a "Logs deleted" status pill in the card header, not a toast. Settings has no toast; its other cards confirm with pills.
  - There are no separate deploy notes yet, so the Docker note (`LOG_DIR`, `docker logs`) is in the README's Logs section.
- **Fixed on the way (affects every Settings dialog):**
  - `Modal` now renders into `document.body`. Every Settings card is a CSS container, which traps `position: fixed`, so the backup dialogs were boxed inside their card and ran off its edge.
  - The backdrop used `bg-black/50`, but the theme clears Tailwind's colours, so there was no dim at all. It now uses an explicit `#000` at 50%.
  - The "Free up space" dialog in `MinuteDetailSection` had its own copy of both bugs, and got the same fixes.
- **Checks:**
  - `make check` passes (728 backend, 561 frontend; 16 new backend tests, 10 new frontend tests).
  - `ui-check.js` on Settings at 375, 1512 and 1920, light and dark: no overflow, contrast or small-text issues.
  - Two small tap targets were flagged on other cards' labels ("Birth date", "Look back (days)"); they were already there.
  - A layout shift of 0.11 on first load comes from the side list and the Appearance card at the top. It's already there and isn't from this card.
  - On the demo stack, the log file reads `2026-12-12 19:05:54 WARNING app.main: sync disabled (demo mode): …`, and no request lines were written (about 900 requests). Delete-all emptied it, and the card then showed "No logs yet" with Delete off and its reason.
  - The demo check frontend on :5175 gets a 403 on POST, because the cross-site guard doesn't list that port. Delete was checked through the API instead; on :5173 it goes through.
  - A live MCP server started on the new code created `data/logs/mcp.log`.
- **2026-12-12, RL-08 added after the build.** `describe_sync()` in `sync/worker.py` and `describe_run()` in `chat/service.py`, with format tests. An end-to-end test runs a fake coach with a secret question and answer, and checks that the timing line lands in the log file without either. `make check` passes (731 backend, 561 frontend).
