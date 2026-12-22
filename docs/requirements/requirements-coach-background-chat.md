# FitBit Port — Requirements: coach chat keeps answering until you press Stop

_Status: **APPROVED 2026-12-23** as recommended (your answer: "As recommended"). Release **0.14.x**, built on `release-0.14`. · Backlog item 31._

## Background

You asked (2026-12-23): the coach should only stop answering when you press Stop, the way Claude Code chats keep running.

**What the app does today** (checked 2026-12-23 on `release-0.14`):

1. A chat answer runs inside the browser's request (`POST /api/chat`, a server-sent event stream). The `claude` run is tied to that connection (`backend/app/chat/service.py` `stream_chat`). When the connection closes, the server stops the run, logs it as "stopped", and saves the part already written.
2. The connection closes, and the answer stops, when you:
   - click **New chat** or open **another conversation** (`ChatProvider.tsx` aborts first),
   - reload, close the tab, or leave the app by typing a URL,
   - on the iPhone, switch away from the app long enough for iOS to drop the connection.
3. Switching pages and opening or closing the panel do **not** stop it, because the chat state lives in `Shell.tsx`.
4. Page notes and the weekly review already run in their own server task (`asyncio.shield`), so leaving doesn't stop them. Chat is the only coach run tied to your browser.
5. Limits that stay: at most **2 coach runs at once** (`coach_max_concurrent`; a third gets "busy"), **90 s** per run (`coach_timeout_s`), and the **6-turn cap**.

## Goal

A chat answer belongs to the server, not to your browser tab. It runs to the end unless you press **Stop**. You can leave, start another chat, reload or close the app, and the answer is there, finished or still being written, when you come back.

## Decisions

_Approved by you on 2026-12-23 as recommended._

- **D-B1. What ends an answer:** only **Stop**, finishing, an error, the 90 s timeout, the turn cap, or the backend restarting. Leaving, New chat, another conversation, reload and closing the tab no longer stop it. _Recommended._
- **D-B2. Keep the 90 s timeout and the limit of 2 runs at once.** Without a tab holding it open, a stuck run would otherwise use plan usage and a run slot with no one watching. _Recommended._ (Alternative: raise the timeout to 3 min.)
- **D-B3. Coming back to a chat that is still answering:** the chat opens with the answer so far and keeps streaming from there, with the typing dots and the Stop button, as if you had never left. This works after a reload too, and from another device (e.g. start on the PC, open the same chat on the phone). _Recommended._
- **D-B4. One answer at a time per chat.** While a chat is still answering, its Send button is off and Stop shows instead, as now. You can still start or open other chats. _Recommended._ (Claude Code lets you queue a message; that's out of scope.)
- **D-B5. Showing it in the chat list:** a chat that is still answering shows the chat's typing dots next to its title in History. A chat that finished while you were away shows a small dot until you open it. _Recommended._ (Simpler option: the typing dots only, no "new answer" dot.)
- **D-B6. Write proposals while you're away:** if the coach proposes a change (goal, journal entry) while you're away, the Confirm card waits in that chat until you open it, as pending actions already do. Nothing is saved without your OK. _Recommended._
- **D-B7. Backend restarts mid-answer:** the answer so far is saved and marked "stopped" (as a dropped connection is today). The run doesn't resume. _Recommended._
- **D-B8. Release: 0.14.x**, built on `release-0.14` (approved; 0.14 isn't released yet, so per the version rule it stays 0.14.x).

## Requirements

- **RB-01. Server-owned runs.** `POST /api/chat` starts the run in its own server task and returns at once with the conversation id and a run id. The task keeps every event of the answer in memory until the run ends, then writes the turn to the history (as `finish_turn` does today) and drops the buffer shortly after.
- **RB-02. Watch a run.** `GET /api/chat/runs/{run_id}/events?after=N` streams the events from number N on, then the live ones until the run ends. Any number of tabs or devices can watch. Closing a watcher never touches the run.
- **RB-03. Stop.** `POST /api/chat/runs/{run_id}/stop` ends the run (D-B1). The answer so far is saved and marked "stopped", as now.
- **RB-04. Find running answers.** The conversation list and the single-conversation reply say whether a run is in progress and give its run id, so the app can re-attach (D-B3, D-B5).
- **RB-05. Frontend.** New chat, opening another conversation and leaving the app stop *watching*, never the run. Opening a chat with a run in progress re-attaches (D-B3). Stop calls RB-03. On the phone, coming back to the app re-attaches if the connection dropped.
- **RB-06. Chat list marks** per D-B5. A "new answer" mark is kept in the browser (localStorage) and is cleared when you open the chat.
- **RB-07. Limits unchanged** (D-B2): the 2-run limit counts server runs, so a third message while two answers are still being written still gets "busy", now even when you've left those chats.
- **RB-08. Usage log and log lines unchanged:** one usage row per run, and "stopped" means you pressed Stop (or a restart, D-B7), not that you left.
- **RB-09. Tests:** leaving / New chat / opening another chat doesn't stop the run; re-attach mid-answer gets the whole text exactly once; Stop works from a second tab; restart mid-run saves the partial answer; the limit of 2 still holds; the existing chat tests still pass. Browser check per the usual ui-check (375 / 1512 / 1920, light + dark), including reload mid-answer.

## Out of scope

- Queuing a second message in a chat that is still answering (D-B4).
- Resuming a run after a backend restart (D-B7).
- A notification when an answer finishes while the app is closed (see backlog 29, Reminders).

## Build log

**2026-12-23, BUILT on `release-0.14`** (not released, not pushed).

- **Backend.** New `app/chat/runs.py`: `POST /api/chat` starts the answer as its own asyncio task (`runs.start`) that keeps every SSE frame in memory; the POST response is just the first watcher (`runs.watch`), so the browser leaving closes only the watcher. `stream_chat` / `run_logged` are unchanged, so the usage log, history and "stopped" marking work as before. The run id and conversation id come as response headers (`X-Run-Id`, `X-Conversation-Id`) instead of a new event, so the stream format is unchanged. A finished run stays readable for 60 s. Shutdown (lifespan) stops running answers and saves them as stopped (D-B7). Deleting a chat (or all chats) stops its answer first.
- **API shape (small change from RB-02/03):** the re-attach and Stop routes are keyed by the conversation, not the run (`GET /api/chat/conversations/{id}/run?after=N`, `POST /api/chat/conversations/{id}/stop`), since a chat has at most one answer at a time (D-B4). `running` is on the chat list and on a chat. A second message in a chat that is still answering gets 409.
- **Frontend.** `ChatProvider`: New chat, opening another chat and leaving only stop watching; Stop calls the server (`stopRun`), and a Stop pressed before the server named the chat is sent as soon as it does. Opening a chat that is still answering re-attaches from the start. A dropped connection re-attaches up to 3 times (1 s apart). `pagehide` remembers the answering chat so a reload re-opens it (`lib/chatMarks.ts`, localStorage `fp.coach.openRun`) and marks it "away" (`fp.coach.away`) for the History "New answer" dot, which clears when you open the chat. History polls every 3 s while a chat is answering and refreshes when an answer starts.
- **Tests.** `backend/tests/test_chat_runs.py` (9): leaving doesn't stop, re-attach gets every frame once, Stop keeps the partial answer, Stop before the task starts, one answer per chat, the limit of 2 counts runs nobody watches, shutdown saves as stopped, API headers/flags/409/stop/404, delete stops first. Frontend: Stop goes through the server, New chat never stops the answer, opening an answering chat streams on, History marks. `make check` 1130 backend / 869 frontend passed.
- **Browser check** (scratch backend on a copy of the demo DB with a slow fake coach, no Claude calls; 1024 desktop + 375 phone): reload mid-answer re-opened the chat and streamed on (History "Answering…"); New chat mid-answer, the answer finished on the server ("answered in 18.6s") and History showed "New answer", which cleared on opening, with the whole text once; Stop showed "Stopped." and the server logged "stopped"; a reload after Stop didn't re-open the chat. Found and fixed during the check: a new chat didn't show in History until its answer ended. Not checked: the light theme (the list marks use the existing main-colour tokens), a real iPhone connection drop, and the real coach (the service on :8000 still runs the old code until it is restarted).
- **Security review fixes (2026-12-23, after the build).** (1) Deleting a chat, or all chats, now also forgets the answer's kept frames, so its text can't be read through `/run` in the 60 s after the delete (`runs.discard` / `runs.discard_all`; delete-all answers 409 if an answer is still stopping). (2) The maintenance pause (wipe, restore, account switch) now stops every running answer and forgets every kept answer before it goes on, so no partial answer lands in, or stays readable from, a wiped or restored database; it refuses with "busy" if an answer doesn't stop in time. 3 more tests (12 in `test_chat_runs.py`).
- **Second review fix (2026-12-23, pre-existing gap).** The maintenance pause also stops a digest, weekly review or page note that is being written (`maintenance._stop_coach_jobs`), so it can't save a note into a wiped or restored database; new ones can't start while paused (their triggers are a sync or a write request, both already blocked). Refuses with "busy" if one doesn't stop in time. A page-note request waiting on a note stopped this way gets an error instead of the note (only possible during a wipe/restore). 1 more test.
