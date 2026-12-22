# FitBit Port — Requirements: coach chat keeps answering until you press Stop

_Status: **DRAFT 2026-12-23**, awaiting your approval. Release: open (D-B8). · Backlog item 31._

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

_Recommendations; open until you approve._

- **D-B1. What ends an answer:** only **Stop**, finishing, an error, the 90 s timeout, the turn cap, or the backend restarting. Leaving, New chat, another conversation, reload and closing the tab no longer stop it. _Recommended._
- **D-B2. Keep the 90 s timeout and the limit of 2 runs at once.** Without a tab holding it open, a stuck run would otherwise use plan usage and a run slot with no one watching. _Recommended._ (Alternative: raise the timeout to 3 min.)
- **D-B3. Coming back to a chat that is still answering:** the chat opens with the answer so far and keeps streaming from there, with the typing dots and the Stop button, as if you had never left. This works after a reload too, and from another device (e.g. start on the PC, open the same chat on the phone). _Recommended._
- **D-B4. One answer at a time per chat.** While a chat is still answering, its Send button is off and Stop shows instead, as now. You can still start or open other chats. _Recommended._ (Claude Code lets you queue a message; that's out of scope.)
- **D-B5. Showing it in the chat list:** a chat that is still answering shows the chat's typing dots next to its title in History. A chat that finished while you were away shows a small dot until you open it. _Recommended._ (Simpler option: the typing dots only, no "new answer" dot.)
- **D-B6. Write proposals while you're away:** if the coach proposes a change (goal, journal entry) while you're away, the Confirm card waits in that chat until you open it, as pending actions already do. Nothing is saved without your OK. _Recommended._
- **D-B7. Backend restarts mid-answer:** the answer so far is saved and marked "stopped" (as a dropped connection is today). The run doesn't resume. _Recommended._
- **D-B8. Release:** this is app work, not deployment work. **Open:** build it on `release-0.14` as the next 0.14.x patch, or hold it for 0.15. _Recommended: 0.14.x_ (0.14 isn't released yet, so per the version rule it stays 0.14.x).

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
