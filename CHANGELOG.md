# Changelog

All notable changes to FitBit Port. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased] — 0.14.0 "Self-hosted", Parts A and B

The app is ready to run on a server, and runs in Docker. Requirements: [requirements-release-0.14.md](docs/requirements/requirements-release-0.14.md). Guide: [self-hosting.md](docs/guides/self-hosting.md).

### Added
- **"Can't reach FitBit Port" banner.** When the server stops answering, a banner at the top says so with a Retry button, keeps checking, and clears itself (refreshing the page's data) when the server is back. Pages keep their own error states.
- **Add to Home Screen (PWA).** A web app manifest and icons (a placeholder "FP" monogram for now), so the app opens full screen from the phone's home screen. A small service worker shows an offline page when the server can't be reached; it never stores API answers, so no health data is kept by the browser.
- **Server mode** (`DEPLOY_MODE=server`). Hides what only works on a desktop: the background-service switch, choosing the backup folder and the "Show in folder" buttons (their API routes answer 404). Restore and Takeout import take an uploaded file instead (`UPLOAD_MAX_MB`, 2048 by default). Settings shows "Running on a server". `TIMEZONE` is required in server mode.
- **`PUBLIC_URL`** sets the Google redirect URI, the frontend URL and an extra allowed origin from one address. Local defaults are unchanged.
- **`backend/.env.example`** lists every setting with a comment; a test keeps it complete. Another test refuses new hard-coded `localhost` addresses outside the defaults.
- **Docker.** `backend/Dockerfile` (uv, non-root, the `claude` bundled in `claude-agent-sdk`), `frontend/Dockerfile` (the built app on nginx: `/api`, `/auth`, `/sync` and `/health` proxied, an unbuffered chat stream, security headers, gzip), and `compose.yaml` (one `/data` volume, secrets only from a host `.env`, nginx on `127.0.0.1` only, health checks). `make up` / `make down`; `make images-multiarch` for amd64 + arm64.
- **Smoke end-to-end test.** Playwright, `make e2e` against the demo and `make e2e-docker` against the built containers (its own project and volume), at phone and desktop widths.
- `GET /api/app-info` (deploy mode and version).
- **`make deploy-update TAG=…`** updates a server to a tag: backup, build, restart, health check, and back to the running version if one of them fails.
- **CI** builds the containers and runs the smoke test in them, and builds the arm64 images.
- **A copy of the server's backups on your own computer** (`make copy-on`, 0.14.2). A small hourly check fetches each new backup over Tailscale, verifies it, and keeps 14 daily and 6 monthly copies. Settings → Backups on the server shows the last copy and warns after 2 days without one. Off unless you set a key on both sides.
- **Claude on your computer can use the server's data** (0.14.2). The server offers the coach tools at `/mcp`, over Tailscale and with a key; Claude Code connects directly, Claude Desktop through a small bridge (`make mcp-remote`). Off unless you set `MCP_SHARE_KEY`.
- **Irregular-rhythm (AFib) alerts from Google are shown** (0.14.2). A banner at the top of Today until you press "Got it", a card on Vitals with every alert (or whether alerts are off), and the coach's morning note opens with an unread one. Before, the sync stored them, under the day they were fetched, and nothing showed them.
- **`make dev-copy`** runs the app on a scratch copy of your real data, with sync off.
- **A server setup guide**: [self-hosting.md, way 3](docs/guides/self-hosting.md), from the Oracle account to moving your data.
- **Loading screen** ([requirements-loading-screen.md](docs/requirements/requirements-loading-screen.md)). The logo's two leaves grow while the app is on its way, instead of a blank page. Web fonts no longer hold up the first paint.
- **`make phone`** builds the app and serves it to your phone (port 4174, gzipped), in place of the much heavier dev server.
- **Pages load their data faster**, with the same numbers, and the placeholders pulse while you wait.

### Changed
- **The coach keeps answering until you press Stop** ([requirements-coach-background-chat.md](docs/requirements/requirements-coach-background-chat.md), backlog 31). A chat answer now runs on the server: leaving the app, reloading, closing the tab, New chat, opening another chat or the phone dropping the connection no longer stop it. Coming back to the chat (also after a reload, or from another device) picks the answer up where it is. History marks a chat that is still answering ("Answering…") and one that finished while you were away ("New answer"). New API: `GET /api/chat/conversations/{id}/run` (re-attach) and `POST /api/chat/conversations/{id}/stop`; `running` on the chat list and on a chat; a second message in a chat that is still answering gets 409. The 90 s timeout and the limit of 2 answers at once stay.

### Fixed
- The Vite dev server now proxies `/health`.
- **Updating a journal day through Claude or the coach keeps what you didn't mention.** `log_journal` used to set every habit it wasn't given back to "no" and empty the note. Now a habit or note left out stays as saved, and an explicit "no" or empty note still clears it. The coach's confirmation card shows the entry as it will be saved. The dashboard form works as before.
- **An old chat can be continued on another machine.** After a backup was restored elsewhere, continuing a chat failed, because Claude Code's own session record stays on the old machine. The coach now starts a new session from the chat's earlier messages.

## [0.13.0] — 2026-12-20

Your heart rate, read closely. Heart rate through the day on Vitals; heart rate, zones 1–5 and heart load for every workout; heart load as a weekly measure on Today, Activity and Insights, read against recovery; a clear "coach is writing" state; and phone fixes. Requirements: [requirements-daytime-heart-rate.md](docs/requirements/requirements-daytime-heart-rate.md), [requirements-activity-heart-rate.md](docs/requirements/requirements-activity-heart-rate.md), [requirements-coach-writing.md](docs/requirements/requirements-coach-writing.md), [requirements-heart-load.md](docs/requirements/requirements-heart-load.md).

### Added
- **"Heart rate through the day" on Vitals.** A full-width card at the top of the page shows one day's heart rate.
  - **Picking a day:** ‹ › arrows and a Today button; the day is in the address (`/vitals?day=…`).
  - **Range and detail:** waking hours or 24 hours. Detail is 5-minute averages, or every minute when you zoom to 3 hours or less (Auto / 1 min / 5 min).
  - **Zoom:** drag across the chart, click an hour label, or drag on the overview strip under the chart. Zoom out goes back one step, double-click resets, and the zoom stays when you step days.
  - **Context on the chart:** asleep, naps (in their own colour), workouts, dips and the quietest awake stretch. Pick which ones to show with chips at full width, or with a Layers button and bottom sheet on a phone. The choice is remembered.
  - **Dips:** up to 3 half-hours a day that are clearly lower than the 90 minutes either side (at least 4 bpm and 6%), skipping sleep, naps, workouts and the first half hour after waking. They are listed under the chart and worded as a dip, never as "sleepy".
  - **Phones:** the resting-rate line has no label, so the chart uses the full width.
- **Activity's day panel** links to that day's heart rate ("Heart rate for this day →").
- **The coach** gets an hourly heart-rate summary, the day's dips and the quietest awake stretch in `get_day`. A new `get_heart_rate(date, from, to)` tool gives 5-minute rows, or every minute for 2 hours or less, for questions about a specific time or a workout.
- `GET /api/heart-rate/day`. The demo seed now has a realistic daytime heart rate (an after-lunch dip, workouts with intervals).
- **Heart rate during an activity.** Every workout on Activity (the Workouts list and the day panel) opens Vitals zoomed to that workout.
  - **Clickable bars:** every workout, nap and sleep bar on the chart and on the overview strip zooms to it (click, tap, or Tab and Enter).
  - **The zoom is in the address** (`/vitals?day=…&from=HH:MM&to=HH:MM`), so a link, Back, a bookmark or a refresh lands on the same view.
  - **Workout panel** under the chart: average and highest heart rate, duration, distance, pace and calories, and time in each of zones 1–5 (zone 5 on top). If too much heart rate is missing, it says so and shows Google's own summary instead.
  - **Heart-rate zones 1–5** from your heart-rate reserve (resting rate to max: 50–60% … 90–100%). Shown as bands behind the line in the Heat colours (pale yellow to deep red). The heart line turns ink while zones are on. Zones turn on by themselves for a workout; a tap on the Zones chip changes it for that view only.
  - **Max heart rate** in Settings → Health profile: blank means estimated from your age (208 − 0.7 × age), or the highest you've reached in 90 days if that's higher.
- **The coach** gets heart rate and time in zones for each workout and the day's zones in `get_day`, and a zone for each row of `get_heart_rate`.

- **A clear "coach is writing" state** on page notes, the weekly review on Insights and in Settings. Typing dots (the chat's) sit next to the Coach label, and grey lines breathe where the note will appear; the note fades in when it lands. When a new note replaces an old one, the old note stays readable, dimmed. The weekly review also shows the time so far, its usual length, a progress bar and that you can leave the page ("taking longer than usual" after twice the usual time). Waiting states loop; with reduced motion they stay still.
- `GET /api/coach/weekly` adds `running_since` and `usual_seconds` (middle of the last 5 successful runs); `GET /api/page-notes/{page}` adds `writing`, so a note being written still shows after you leave the page and come back.

- **Today's journal card: pick a day from the week row.** Tap a face (or an empty circle) in "This week" to show that day in the card: a logged day shows its mood, feelings, factors and note with Edit; a past day that wasn't logged offers the five faces to log it there. "Back to today" returns; the page always opens on today.
- **Heart load** (our own take on Google's Cardio Load, worked out here from your heart rate). Each minute above 40% of your heart-rate reserve while you're moving or in a workout counts, harder minutes much more (Banister TRIMP). Each Mon–Sun week is compared with your usual week (the average of the 4 weeks before; the first target comes after 3 full weeks): under, maintaining (80–110%), building (110–150%) or too much too fast (over 150%).
  - **Activity:** a Heart load card with the week's total, a band bar showing where the week sits, "N to go · N days left", Mon–Sun day bars and ‹ › to step back through weeks; a "How heart load works" note with the limits.
  - **Today:** a Heart load card built like Steps: ring with the % of your usual week (a second, darker lap above 100%), the total, "to go", the status chip and this week's day bars with your usual day as a line. Its title opens the Activity card.
  - **Its own colour, plum,** for the ring and day bars (Today and Activity); the status keeps its colour in the chip.
  - **Insights:** Training load is now an 8-week chart of heart load against your usual band and target, with each week's average recovery under it. Findings: "Load spike, recovery dropping", "Load high, recovering well" and "Below your usual for 3 weeks"; past findings select their week. Above it, 14 days day by day (the last 14 days; select an earlier week to see that week and the one before): daily heart load beside HRV, each with its trend line and a word (rising, steady or falling: it takes a 5% move across the 14 days), and a line naming the pattern to watch, load rising while HRV falls. Replaces the old active-minutes check.
  - **Workout panel** on Vitals shows the workout's heart load.
  - **Goals:** "Heart load · weekly", following your weekly target (default) or a number.
  - **Settings → Health profile:** optional sex, for the heart-load formula.
  - **The coach** gets the day's and week's heart load in `get_day` and the new Training load block in insights. `GET /api/heart-load?weeks=N`. When minute detail is freed, each day's heart load is saved first.

### Changed
- **Steps today on Today is more compact:** a smaller ring and a shorter week chart (no y-axis or legend; hover or tap a bar for its value), matching the new Heart load card.
- **The Vitals page waits for the heart-rate card's data** before it appears, so nothing shifts as it loads.
- **Today's card titles open their page**, like Heart load: Recovery opens Training load on Insights, Steps today the Steps card on Activity, Last night Sleep, the journal entry Journal, and Health monitor Vitals. A link to a card now opens the page at that card (it used to open at the top), once the page has drawn it.

### Fixed
- **Today's journal card** keeps its own height instead of stretching to match the column beside it, so an empty entry doesn't open up a big blank card.
- **Coach on a phone:** the keyboard's return key adds a new line instead of sending (Send is the button; with a real keyboard Enter still sends, Shift+Enter adds a line).
- **Coach on a phone:** the page can no longer be dragged down to show empty space; it is exactly one screen tall and only the conversation scrolls.
- **Coach on a phone:** "Ask" on a card, "Ask the coach" and the weekly-review prompt now open the Coach tab with the card attached (or the text in the box), instead of a sheet over the page. With the iPhone keyboard up, that sheet let the page behind show and shake. Back returns you to where you were on the page. From 768 to 1099 px the side sheet stays, with the page behind it locked.
- **Coach chat:** the typing dots keep moving after the "Looked up" line appears, until the answer starts, so a long think no longer looks stuck.
- **Phones: more room on screen.** The tab bar slides away once you've scrolled about 30 px down (on every page, and in the Coach conversation, including the glide after a flick) and comes back after about 30 px up, near the top, or on a new page; the Coach page grows into the space. Scrolling the app does by itself (a reply arriving, Back restoring your place) and sideways scrolling don't move it. A new or different chat on Coach, or a touch where nothing can scroll, brings it back, so it can't get stuck hidden. The Coach page on a phone also drops the Opus/Sonnet switch and its hint line (the last pick still applies).

## [0.12.3] — 2026-12-14

Habit goals: goals are things you can decide to do. Bedtime and wake time are new goals, a goal can count every day or N days a week, and sleep score, resting heart rate and HRV move to a Results section as context. Released together with 0.12.0, 0.12.1 and 0.12.2, which were built but not tagged on their own. Requirements: [requirements-habit-goals.md](docs/requirements/requirements-habit-goals.md).

### Added
- **Bedtime and wake time goals.** Bedtime is judged on when you settle down (the start of the main sleep). The time you fell asleep is shown beside it for reference. Wake time is your final wake-up. Both count at or before the target. Each can be **every day** (every night judged) or **N nights a week** (default 5). A night with no data is neither a hit nor a miss. Naps never count.
- **Goals on N days a week.** Steps, active energy, total calories, sleep and zone minutes (with a daily target) can count on N days a week, next to the every-day goal (weekly total for zone minutes). You can have one goal of each kind per metric. The add form asks "How often", and card titles name the kind ("Steps · every day", "Bedtime · 5 nights a week").
- **Habit cards.** A ring of hits out of what the week needs, the latest time or value large, and this week's chart, Monday to Sunday. The "Last weeks" tab shows your past 8 weeks, and you can tap a week to see its days. Every-day bedtime and wake time cards show the last 14 nights instead.
- **Results.** Sleep score, resting heart rate and HRV now sit in a Results section on Goals: this week against last week and your usual range, with a plain word (steady, better or worse). They are context, not goals.
- **Your levers.** With a bedtime or wake time goal, the Goals page and the sleep goal card show "Your levers: bed by X, up by Y". The sleep goal card shows time in bed as well as time asleep (still judged on time asleep).
- **The coach** can read and set the new goals: `set_goal` takes a `kind`, and with two goals for one metric it asks which one you mean. It refuses resting heart rate and HRV goals and says why.

### Changed
- **Resting heart rate and HRV goals are removed.** Existing ones are deleted when the app starts, because they are results, not habits.
- **One goal line per chart.** Where one goal line is shown (Activity, Sleep, the sleep score's duration part), the every-day goal is used first, then the days-a-week one.
- **Settings order:** Connection, Sync, Appearance, Health profile and Coach come first, then History, Backups, Logs and Wipe data.

## [0.12.2] — 2026-12-14

An early-warning signal when several vitals drift together, and a weekly review that writes itself. Requirements: [requirements-release-0.12.2.md](docs/requirements/requirements-release-0.12.2.md).

### Added
- **Early-warning signal.**
  - It shows when 2 or more overnight vitals have sat at least 1.5 SD on their worse side of your usual for 2 nights in a row. With 3 or more vitals, or 3 nights, it becomes a "stronger sign".
  - It appears at the top of Today's Health monitor and above the Vitals charts. Vitals also shades the nights it was on.
  - The coach sees it in `get_day`, and the morning digest leads with it.
  - It never names an illness, and it clears by itself.
- **Weekly review.**
  - Every Sunday morning (the day is set in Settings → Coach), the coach writes a review of the last 7 days against the week before. It covers sleep, recovery, resting heart rate and HRV, steps and zone minutes against your goals, your tries and journal highlights, plus one suggestion for next week.
  - It shows at the top of Insights in the **Coach's view** card, which now holds the week's review, earlier weeks, the latest pattern you kept and your tries, all in one card. Today shows a line that day.
  - Run now writes a fresh one any day, up to 3 times a day.
  - The weekly review in chat is unchanged, except that it now checks how last week's "Next week" suggestion went.
  - The coach can read past weekly reviews (`get_weekly_reviews`).

- **Last weeks for the zone-minutes goal.** The Goals card has "This week" and "Last weeks" tabs. Last weeks shows your past 8 weeks against the target; tap a week (or use ‹ ›) to see its 7 days, and tap "now" to go back to this week. The coach sees the same weeks in `get_goals`.
- **Chart labels:** goal and average lines are named at the right end of the line on the Sleep, Steps and Active zone minutes charts. On a phone they're named in the legend.

### Fixed
- Coach lines (weekly review and morning digest) are no longer cut off with "…" when they run a little long.
- A long weekly review is saved whole. The save limit was below the longest review the app allows, so a wordy week could lose its last lines, "Next week:" included. A review with no opening paragraph now shows as a list instead of one raw block.

## [0.12.1] — 2026-12-14

Allowed addresses from `.env`, a dev-only page to see the motion that demo data can't set off, and nap detail. Requirements: [requirements-release-0.12.1.md](docs/requirements/requirements-release-0.12.1.md), [requirements-naps.md](docs/requirements/requirements-naps.md).

### Added
- **`ALLOWED_ORIGINS` in `.env`.** The web pages allowed to change data are no longer hard-coded. Blank keeps the default list (now including the demo-check page on :5175, whose saves used to be refused); a list replaces it; `FRONTEND_URL` is always allowed; mistyped entries are skipped with a warning.
- **Motion preview (`/dev/motion`, dev builds only).** The saved toast, the Undo bar, the Settings dialogs and the coach's confirmation cards, each with buttons to set them off, using the real components and no API writes. A production build leaves the page out.
- **Nap detail.** On the Sleep page, a day with a nap gets a Night/Nap switch on the "Through the night" card. The nap view shows the nap's stages and a heart-rate curve: the tracker takes no HRV during naps. Today's Last night card adds one line, such as "Plus a 22m nap at 2:10 PM". Insights has a Naps card that compares nap days with days without, on the night before and that morning's recovery. It states only the clear patterns. Naps still never count toward the sleep score, totals, goal or recovery.
- **The coach notices naps.** `get_day` lists a day's naps, `get_insights` adds the nap pattern, and the morning digest mentions yesterday's nap when it fits a pattern, such as after a short night. The demo seeds a few naps.

### Fixed
- **Insights left big gaps between cards** on wide screens, because cards in a row shared its height. The middle cards now stack in two columns like Today, each card at its natural height.
- **The Undo bar on a coach try ran along the bottom of the whole Coach notes card** instead of the try you answered. Found with the new preview page.

## [0.12.0] — 2026-12-14

One Google account per database, wiping and restoring data from Settings, and a new importer for Google Health's Takeout export.

### Added
- **One account per database, Disconnect and Wipe data.** Sign-in now checks which Google account it is before saving anything. The first sign-in records the account, and a different account is refused with a pointer to Wipe data, so two people's data never mix. **Disconnect** revokes and deletes the sign-in and keeps the data. **Wipe data** (last card in Settings, type `WIPE`) always makes a kept-forever `fitbit-before-wipe-…` backup first, then clears everything that belongs to the person and keeps your preferences, backups and logs. Requirements: [requirements-account-switch.md](docs/requirements/requirements-account-switch.md).
- **Restore a backup from Settings.** **Backups → Restore…**: pick a backup (or a file), check it, see what you'd lose, then restore. A kept-forever `fitbit-before-restore-…` backup is made first, so a restore can be undone. Your current sign-in, backup folder and schedule are kept. A backup from a different account is refused. Requirements: [requirements-backup-restore.md](docs/requirements/requirements-backup-restore.md).
- **Import from Google Takeout (Google Health CSV export).** **History → Import from Google Takeout** reads the `.zip` in place (or the extracted folder, or several parts), checks whose export it is, previews what's new and fills only the gaps: data already fetched from Google is never changed. Built and checked against a real export: watch-only steps and distance, every source for active energy, newest version of each sleep, workouts the API already has under another ID skipped. Location, social and survey files are never opened. Requirements: [requirements-takeout-import.md](docs/requirements/requirements-takeout-import.md); guide: [takeout-import.md](docs/guides/takeout-import.md).

### Changed
- **Bring back minute detail** checks the backup's account: a different account is refused, a backup made before 0.12.0 merges with a warning.
- While a wipe, restore or import runs, the scheduled sync, History fetch and the coach's warm session pause, and other changes answer "Busy" until it ends.

### Fixed
- **Settings → "On this page": clicking Wipe data highlighted Backups.** The smooth scroll passed the other cards, they took the highlight, and the last cards can't scroll up far enough to take it back. The clicked card now keeps the highlight until the scroll ends, the bottom of the page highlights the last card, and the top highlights the first.

## [0.11.1] — 2026-12-13

Overnight HRV readings with a low-quality check, the "Through the night" card, and the old Takeout importer removed. Release notes (one page for 0.11.0 and 0.11.1): [docs/releases/v0.11.0-v0.11.1.md](docs/releases/v0.11.0-v0.11.1.md).

### Added
- **Overnight HRV readings and a low-quality check (RH-05).** The sync now fetches the 5-minute HRV readings your tracker takes during sleep. A night whose readings cover less than half of your time asleep is a low-quality reading: its HRV is left out of the recovery score, the 7-day trend, the normal range, steadiness and Insights, and Today and Vitals say so. The coach sees each night's coverage. The Sleep page has a new "Through the night" card: the stage timeline with the night's HRV curve under it on the same time axis. Requirements: [requirements-rh05-overnight-hrv.md](docs/requirements/requirements-rh05-overnight-hrv.md).

### Changed
- The demo (`make demo`) seeds overnight HRV readings, so the "Through the night" curve shows. README screenshots retaken on 0.11.1.

### Removed
- **The Fitbit Takeout importer** (0.7.0) and its Settings section. It was built for Fitbit's old export format and couldn't read Google Health's current export, so it imported nothing. Its empty bookkeeping tables are dropped. Requirements: [requirements-release-0.11.1.md](docs/requirements/requirements-release-0.11.1.md).

## [0.11.0] — 2026-12-13

Sleep breakdown and our own sleep score, log files, Auto theme times, and a steps and distance fix. Release notes (one page for 0.11.0 and 0.11.1): [docs/releases/v0.11.0-v0.11.1.md](docs/releases/v0.11.0-v0.11.1.md). Requirements: [requirements-release-0.11.md](docs/requirements/requirements-release-0.11.md), [requirements-logging.md](docs/requirements/requirements-logging.md).

### Added
- **A sleep score for every night (R11-02–R11-07).** Our own 0–100 score with a band, built from five parts, each judged against a published standard for your age group or against your own usual. The Sleep page leads with a score card and dial, a "Night by night" breakdown (time to fall asleep, time to sound sleep, sound sleep, full awakenings, awake time, restlessness, efficiency, sleeping heart rate with its lowest point, HRV), "The past seven nights" with nightly scores, and an "Against the standard / usual" card. Today's Last night card shows the score. Every figure has an **i** tooltip naming what it's judged against. HR-based figures are stored per night in a new `sleep_nightly` table, and stored nights were re-fetched once to keep short awakenings.
- **Health profile (R11-05).** Settings → Health profile: an optional birth date that picks the age group for the sleep standards, with the latest height and weight from Fitbit shown beside it.
- **The coach sees the sleep score (R11-08).** `get_day` returns the score, band and breakdown. An earlier-than-usual bedtime is treated as progress, not a slip.
- **Log files and a Logs card in Settings (R11-10).** The backend and MCP server write log files in `backend/data/logs` (5 MB each, 3 old files kept), with nothing personal in them, plus one line per finished sync and per coach run. Settings → Logs shows the folder and its size, opens it, and can delete all log files.
- **Auto theme times you set (R11-12).** Settings → Appearance: choose when Auto switches to dark and back to light (default 19:00 and 07:00).
- A guide for anyone setting up their own Google OAuth client.

### Changed
- Settings order: Health profile, Connection, Appearance, Coach, Sync, History, Backups, Logs.
- "Interruptions" becomes **full awakenings** and leaves out the lights-out awake stage.
- History fetch reads older steps as per-minute summaries too (backlog item 4, [requirements-steps-summaries.md](docs/requirements/requirements-steps-summaries.md)).
- The demo (`make demo`) seeds short awakenings, overnight heart rate and a birth date, so every new card shows (R11-09).

### Fixed
- **Steps were missing on some days, and distance was counted twice (backlog item 9).** Google's list of step and distance records quietly drops records when a range needs more than one page, which happened whenever the sync caught up after the laptop was off or asleep (about 4 in 10 days were more than 5% low). Daily distance also added the phone's records to the Fitbit's. The sync now reads Google's per-minute summaries for both, which merge sources per minute (the Fitbit's count, or the phone's where the Fitbit has none), and the first sync after the update re-checks every stored day once, after a backup. Settings → History notes it for a week. Requirements: [requirements-steps-distance-fix.md](docs/requirements/requirements-steps-distance-fix.md).
- Settings dialogs now cover the page with a dimmed backdrop instead of staying boxed inside their card.
- Today: a nap is never shown as last night's sleep.

## [0.10.1] — 2026-12-10

Coach chat motion. Release notes: [docs/releases/v0.10.1.md](docs/releases/v0.10.1.md). Requirements: [requirements-motion.md](docs/requirements/requirements-motion.md) (RM-05).

### Added
- New chat bubbles rise in (8 px plus fade, 280 ms): your message, and the coach's reply when its Thinking line appears. This happens once; history, reopened chats and a remounted panel or Coach page don't replay it. Not under reduced motion.

### Fixed
- Streamed coach text now visibly fades in. Each token started a 150 ms fade that the next token, a few tens of ms later, cut short, so the text just popped in. Recent pieces now keep fading until they're done.

## [0.10.0] — 2026-12-10

Calm motion that guides the eye on a page's first view and confirms what you just did. Release notes: [docs/releases/v0.10.0.md](docs/releases/v0.10.0.md). Requirements: [requirements-motion.md](docs/requirements/requirements-motion.md).

### Added
- **First-view entrances (RM-01–03):** the page's main card rises in first, then up to 6 more, 70 ms apart. This happens only the first time a page opens after each app load. Settings and Coach have no entrance. Headline numbers count up, rings and bars fill, and chart lines draw in.
- **Coach (RM-04–05):** the phone sheet and the overlay panel slide in and out. The docked panel (≥ 1100 px) stays instant. Typing dots show while the coach thinks, and new text fades in.
- **Feedback (RM-06):** confirmation cards rise in, the saved toast rises in and fades out, and the Undo bar on coach notes counts down its 8 seconds.
- **Extras (RM-07):** a goal-reached check draws in, the Journal and day detail crossfade when you pick another day, an outline flashes on the card you asked the coach about, Settings dialogs fade and scale in, and skeletons stand in while data loads.
- One set of timings in `frontend/src/lib/motion.ts`, with no animation library. Only opacity, transform and stroke are animated.
- `ui-check.js` now reports layout shift (`layoutShift`, failing at ≥ 0.01) and animations still running.

### Changed
- Pages no longer jump as data arrives. Today, Journal, Insights, Goals and Activity wait for every query their headline reads, show a headline-shaped skeleton meanwhile, then land at once.
- The OS "reduce motion" setting is followed everywhere: final values appear at once and nothing moves. For testing, localStorage `fp-reduced-motion=1` acts the same.

### Fixed
- Charts no longer replay their draw-in animation every time you switch pages.

## [0.9.1] — 2026-12-10

One sleep figure across the app. Release notes: [docs/releases/v0.9.1.md](docs/releases/v0.9.1.md). Requirements: [requirements-release-0.9.1.md](docs/requirements/requirements-release-0.9.1.md).

### Changed
- **Sleep is measured as time asleep everywhere** (AWAKE stages left out), falling back to time in bed for a night with no stages. This covers the Sleep page (averages, headline, goal bar, sleep debt, week chart, Recent sessions, calendar), Today (Last night, the headline, the recovery hint), sleep goal progress (Goals page, Today, the coach's `get_goals`) and the recovery score's sleep part. Previously these used time in bed while the coach used time asleep.
- Today's Last night shows "Asleep" as the main figure with "In bed" beside it. The sleep goal card says "Measured on time asleep".
- `/api/sleep`: `avg_duration_minutes_7d/28d` are renamed `avg_asleep_minutes_7d/28d`.
- Recent sessions no longer draws a goal line on its bars, which show time in bed. The week chart still shows the goal.

### Fixed
- The coach's sleep figures no longer skip nights without stage data.
- Page notes no longer mention the old time-in-bed difference.

## [0.9.0] — 2026-12-10

A calmer, clearer UI and a better way to read HRV. Release notes: [docs/releases/v0.9.0.md](docs/releases/v0.9.0.md). Requirements: [requirements-hrv.md](docs/requirements/requirements-hrv.md).

### Added
- **HRV normal range and 7-day line** (Vitals): nightly dots, a 7-day average line and a shaded normal range (baseline ± 0.5 SD of ln RMSSD, shown in ms). The verdict ("Inside your normal range", "Above", "Below … for N days") reads from the 7-day line. Anomaly flags keep using nightly values.
- **HRV steadiness** (Vitals): the spread of the last 7 nights (CV of ln RMSSD), "Steady" or "Less steady than usual" against your own 80th percentile over 60 days. Needs 5 of 7 nights and 30 nights of history. Information only: it doesn't change the score.
- **What moves your HRV** (Insights, replaces the correlations card): findings in plain words ("After gym days, your HRV averaged 5.6 ms lower (8 nights vs 39)"), automatic factors from stored data (workout day, short sleep, late bedtime, very active day) next to journal factors, and at least 5 "yes" and 5 "no" nights per factor (`journal_correlation.min_per_group`).
- **Chance test** for those findings (RH-06): a finding shows only when |r| ≥ 1.96/√n and the difference is at least 2% of the "no" average (`journal_correlation.significance_z`, `min_rel_diff`). The rest fold into "N other patterns checked, too weak to tell from chance" with a Show/Hide toggle. The coach's `get_insights` uses the same rule.
- **A tooltip on every chart** (Activity, Sleep, Vitals, Insights, Goals and the rest): value, unit and date on hover, keyboard focus or tap, in one shared style.
- Coach tools: `get_metric_trend` for HRV returns the 7-day average and the normal range; `get_insights` includes steadiness and the HRV findings.

### Changed
- **Recovery's HRV part** blends last night with the 7-day trend, 50/50 (`recovery_score.hrv_trend_blend`), on a log scale; it falls back to last night alone with fewer than 3 nights in the week. `min_sd.hrv` is now in ln units (0.08). Today's HRV row says "last night + 7-day trend", with both parts in its tooltip.
- **Settings** is one column at every width: cards with the text on the left and the controls on the right when there's room, and a sticky "On this page" section list at wide widths. No setting or behaviour changed.
- **Today:** Coach notes moved out of the right column into a full-width panel below the top area, with a strip of today's goals underneath, so the two top columns end at about the same height.
- The coach playbook explains HRV generically: trend over single nights, normal range, steadiness, no diagnosis. Demo data covers every new state.

### Fixed
- The **i** tooltips stay inside their card and the screen, wrap their text, and no longer widen the page on phones.
- "What moves your HRV" rows and journal progress bars fill the card width.
- Goals page: card header buttons wrap instead of spilling under the "Add a goal" card at middle widths, and the week chart stays inside its card.
- Today: the Last night goal label stays inside its card.

## [0.8.2] — 2026-12-10

Choose how far back to sync. Release notes: [docs/releases/v0.8.2.md](docs/releases/v0.8.2.md).

### Added
- **Look back** setting (Settings → Sync → History): days to reach back, 90 by default, 1 to 3,650, with a live "From <date>" preview and quick choices (90 days, 1 year, 2 years, All). The first sync of a data type uses it too. A shorter value never deletes anything.
- **Fetch older data:** fetches only the missing days per data type, after a normal backup. Shows progress with a "checking" stage first, can be stopped, and resumes after a restart. Never writes at the same time as the regular sync.
- **On this computer:** the oldest minute detail, the oldest daily data, and where the last fetch aimed. A one-off "Just updated" note after a fetch, never saved.
- Older heart rate, distance, active energy and active zone minutes are fetched as Google per-minute summaries (`dataPoints:rollUp`, 60 s). Raw readings always replace a summary of the same minute.

### Changed
- The History import card and the new look-back controls are one **History** card. API: `/sync/history`, `/sync/history/lookback`, `/sync/history/fetch` and `/sync/history/stop` replace `/sync/history-import`.
- Older steps stay raw readings: Google's step summaries merge phone and watch steps and zero-fill minutes, which would overstate sitting time.

### Fixed
- A sync test failed between 00:00 and 04:00 local time.

## [0.8.1] — 2026-12-10

Backups you can rely on, plus small fixes after 0.8.0. Release notes: [docs/releases/v0.8.1.md](docs/releases/v0.8.1.md).

### Added
- **Backup schedule** (Settings → Backups → Automatic backups):
  - **Back up automatically:** on by default.
  - **Time:** midnight by default.
  - **Catch up if a backup was missed:** on by default. If the computer was off or asleep at the set time, it backs up within about 30 minutes of the app running again, at most once a day.
  - **Warn when the last backup is over 2 days old:** on by default.
  - When automatic backups are off, the other options are greyed out and say why.
- **Tooltips on disabled buttons** across Settings, the coach and the check-in, in the app's card style, explaining why each button can't be used yet.

### Fixed
- **Nightly backups never ran on a computer that sleeps:** the old fixed 3 AM timer was skipped when the machine was asleep. The check now runs with every sync (every 30 minutes) and at startup.
- **Tests could write a backup into the real backups folder:** every test is now pointed at a throwaway folder too.

### Changed
- **Takeout import:** **Choose .zip…** and **Choose folder…** open your file manager's picker. Typing the path still works.
- **Bring minute detail back** is always shown. Until you've freed some minute detail, **Choose a backup file…** is greyed out, with a tooltip (on hover or keyboard focus) saying why.

## [0.8.0] — 2026-12-10

A faster sync, a slightly quicker coach, and control over your stored data: free old minute detail when you choose, choose where backups go, and bring freed detail back. Release notes: [docs/releases/v0.8.0.md](docs/releases/v0.8.0.md). Requirements: [docs/requirements/requirements-release-0.8.md](docs/requirements/requirements-release-0.8.md).

### Added
- **Free up old minute detail** (Settings → Backups → Minute-level detail): pick "older than 1–5 years" and confirm in a dialog. A full backup is made first and **kept forever** (`fitbit-before-freeing-*.db.gz`, never removed by the nightly clean-up). Daily numbers and sitting time for those days are saved first. **Nothing is ever removed automatically.**
- **Choose the backup folder** with your system's folder picker (or type a path). It checks the folder can be written and warns about cloud-synced folders. A dialog with no default asks whether to move existing backups. If the folder goes missing (e.g. a USB drive is unplugged), backups go to the default folder with a warning.
- **Bring minute detail back** from a kept-forever backup in the folder, or from any backup file you pick. It only adds the minute rows back; journal, goals and notes added since stay as they are. A normal backup is made first.

### Changed
- **Warm coach:** each conversation keeps its Claude Code process running between messages (closed after 5 minutes idle, at most 2 at once). Follow-ups start a little sooner.
- **Much faster sync:** about 11 s instead of nearly 3 minutes. Minute-by-minute data re-fetches only the last few hours, data types are fetched four at a time, and writes are batched.
- **Heart rate is stored per minute** (min, average, max), not every 5 seconds. Existing data is converted automatically on first start. On the development database that took 2.8 million rows down to 107 thousand and the file from 309 MB to 28 MB.

### Security
- The API refuses data-changing requests that come from other websites (a page open in your browser can no longer post to `localhost:8000`). The Takeout import is off in demo mode and scans exports without blocking the server.

### Fixed
- Tests could reach the real database when a test forgot its test database; every test now starts pointed at a throwaway one, and CI is green again.

## [0.7.0] — 2026-12-07

Three backlog items: reorder goals, a switch for the background service, and an import of older history from a Google Takeout export (untested on a real export). Release notes: [docs/releases/v0.7.0.md](docs/releases/v0.7.0.md). Requirements: [docs/requirements/requirements-release-0.7.md](docs/requirements/requirements-release-0.7.md).

### Added
- **Reorder goals:** Move up / Move down on each goal card. The order is used on Goals, Today and by the coach. Existing goals now start in the order they were created.
- **Background service switch** in Settings → Sync ("Keep syncing when the dashboard is closed"), plus `make service-on` / `make service-off`. Turning it off from a dashboard served by the service stops it right after replying.
- **Import a Fitbit export (Google Takeout)** in Settings → History import: point it at the downloaded zip or folder to fill older history (sleep with stages, steps, resting HR, HRV, SpO2, breathing rate, skin temperature, zone minutes, workouts, distance). It only fills gaps; data from Google's API always wins. See [Takeout import](docs/guides/takeout-import.md). _Built against the export's documented format; not yet tried on a real export._

## [0.6.0] — 2026-12-07

Coach quality: a playbook the coach follows everywhere, evidence from your own patterns, a short coach note at the top of each page, and a way to test the coach's answers. Phase 7 of [docs/requirements/requirements-release-0.4.md](docs/requirements/requirements-release-0.4.md). Release notes (0.4.0–0.6.0): [docs/releases/v0.4.0-v0.6.0.md](docs/releases/v0.4.0-v0.6.0.md).

### Added
- **A short coach note at the top of each page** (Journal, Sleep, Vitals, Activity, Insights, Goals): a few casual sentences on what the page's headline means for you today. It's written only when you open the page, kept until 6 AM, and can be refreshed with "New note" (5 times a page a day). Runs on Sonnet; a Settings switch turns it off.
- **Coach's view on Insights:** your latest pattern-level insight from a weekly review, and a 30-day summary of your tries (done, skipped, no answer).
- **A coaching playbook** the coach follows everywhere (dashboard chat, digest and Claude Code via `guide://coaching`): how to read your metrics, the app's rules, the tone, and what makes a good "try".
- **`get_insights`:** the coach can use your habit correlations, sitting streaks, training load and this-week-vs-last-week in one lookup. The weekly review can offer to save one pattern as an **insight** note.
- **Digest model choice** in Settings → Coach (Sonnet by default, or Opus). The usage meter counts page notes separately.
- **`make eval`:** a small evaluation set (11 questions on the demo data) to check the coach's answers after prompt or model changes. Never part of CI.

## [0.5.0] — 2026-12-07

The AI Coach in the dashboard: a chat panel on every page and a full Coach page, a morning digest, and coach answers grounded in your own data on your Pro/Max plan, with nothing written until you press Save. Phases 4–6 of [docs/requirements/requirements-release-0.4.md](docs/requirements/requirements-release-0.4.md), plus recovery, goals and sync fixes found in real use. Release notes (0.4.0–0.6.0): [docs/releases/v0.4.0-v0.6.0.md](docs/releases/v0.4.0-v0.6.0.md).

### Added
- **Coach chat in the dashboard (Release 0.4, phase 6):** a coach panel docked on the right of every page on wide screens (resizable up to half the window, collapsible), a sheet on smaller screens, and a full **Coach** page with your chat history (search, delete). "Ask about this" on cards pins their numbers to your question. The coach can propose saving a note or try, setting a goal or logging your journal; nothing is written until you press Save on its card. Chats are kept locally and can be deleted from Settings, which also shows a small usage meter. Answers default to Opus, with Sonnet one tap away.
- **Pages reflow to the space they have**, so they drop to one column next to the coach panel instead of squeezing. On phones, the tab bar is Today, Journal, Coach, Sleep and More (Activity moved into More).
- **Morning digest (Release 0.4, phase 5):** once a day, after last night's sleep has synced, the coach (Sonnet, read-only) writes a short note of at most 80 words onto Today's Coach notes card. On by default; Settings has a new Coach card with a "Morning digest" switch and the last run. At most 3 tries a day, never on a page load, and logged in the usage log as a digest. New `GET`/`PUT /api/coach/settings`. See docs/guides/coach-chat-engine.md.
- **Coach chat engine (Release 0.4, phase 4, backend only):** `POST /api/chat` streams the coach's answer as server-sent events from your local Claude Code (your own sign-in, no API key), limited to the read tools, 6 model turns, 90 seconds and 2 chats at once. Follow-ups resume the conversation; pinned dashboard context is accepted. `GET /api/chat/usage` lists the usage log (counts and timings, never message text). New settings `COACH_ENABLED` (`make demo` turns it off), `COACH_MODEL_DEFAULT`, `COACH_MAX_TURNS`, `COACH_TIMEOUT_S`. See docs/guides/coach-chat-engine.md.

### Changed
- **Coach answers read like a conversation:** a few sentences, only the numbers that answer your question, "your vitals look normal" instead of listing in-range vitals, and a short **Sources** list of the figures used.
- **Goals take times in hours and minutes:** sleep and active zone minutes are set as e.g. **7 h 30 min** (not 450) and shown as "7h 30m" everywhere on the Goals page. Active zone minutes can be entered per day or per week (per day stores daily x 7), and its card shows "2h 30m a week · about 21 min a day". Stored values are still minutes.
- **Recovery reads like other readiness scores:** a normal day for you is now about **70** (it was 50), with "Rest day" below 58, "Go easy today" 58–63, "Normal day" 64–81 and "Ready to push" from 82. Resting heart rate, HRV and sleep each count a minimum spread (±3 bpm, ±10 ms, ±45 min), so tiny normal wobbles no longer drag the score down. Past days are rescored the same way.
- **The morning digest reads like a coach:** a short, casual recap ending with one suggestion for today, then the numbers as bullets (Recovery, Sleep, Resting HR, HRV, Flags). It no longer mentions today's steps or activity. Coach notes show "- " lines as a list.

### Fixed
- **Active zone minutes, distance and active energy were undercounted on days split across syncs;** the next sync re-fetches the last 90 days to repair them.
- **History import in Settings works again.** The card called the wrong address, so it showed "Could not read import progress" and the Import button failed (since 0.3.0).
## [0.4.1] — 2026-12-06

Coach notes learn what worked: a note can be a suggestion to try, with quick Done and Skip feedback. Phase 3.1 (R4-17) of [docs/requirements/requirements-release-0.4.md](docs/requirements/requirements-release-0.4.md).

### Added
- **Things to try (Release 0.4, phase 3.1):** a coach note can now be a suggestion to try; Today's Coach notes card lists open tries first with Done and Skip buttons (and a brief Undo), an unanswered try quietly shows as "No answer" after 7 days, and `weekly_review` compares done days with other days when there is enough data. New `update_coach_note` tool and `PATCH /api/coach/notes/{id}`. See docs/guides/mcp-server-setup.md.

## [0.4.0] — 2026-12-06

The first part of the AI Coach: Claude can read your data, run short coaching routines, and keep notes or set goals, all through the local MCP server and with your confirmation before anything is written. Phases 1–3 of [docs/requirements/requirements-release-0.4.md](docs/requirements/requirements-release-0.4.md); the dashboard chat (phases 4–6) comes in 0.5.0. The coach tools work in Claude Code; on this Linux build of Claude Desktop the Chat tab doesn't start local MCP servers (see the build log). Release notes (0.4.0–0.6.0): [docs/releases/v0.4.0-v0.6.0.md](docs/releases/v0.4.0-v0.6.0.md).

### Added
- **Coach memory and write tools (Release 0.4, phase 3):** Claude Desktop can save a short coach note (`save_coach_note`) or set a goal (`set_goal`), but only after showing you the exact change and getting your yes. A new Coach notes card on Today shows the latest note, with "See all" for the last 30 and a delete button on each. See docs/guides/mcp-server-setup.md.
- **Sleep stage timeline:** a stepped hypnogram showing when each stage (Awake, REM, Light, Deep) happened through the night, on Today's "Last night" card and on the Sleep page's selected night, plus a new "Night by night" card with the past seven nights on one clock (click a row to select that night). `/api/sleep` sessions and `/api/summary` sleep entries now carry merged `segments`.
- **Coach prompts and resources over MCP (Release 0.4, phase 2):** pick `morning_checkin`, `evening_reflection` or `weekly_review` from Claude Desktop's "+" menu for a short, grounded coaching routine, and attach `profile://me` (goals, usual ranges, journal vocabulary) or `summary://week` (one line per day) as context. See docs/guides/mcp-server-setup.md.
- **Coach read tools over MCP (Release 0.4, phase 1):** `get_day`, `get_metric_trend` and `get_goals` let Claude Desktop answer questions about your sleep, vitals, activity, journal and goals from the local database (daily summaries only; missing data comes back as null with a reason). See docs/guides/mcp-server-setup.md.
- **Today and the Journal page show when an entry was logged:** "Logged at 8:45 PM", "Logged 8:45 PM · edited 9:10 PM" after a later edit, or "Logged Sun, Dec 6 · 8:45 PM" when logged on a different day. Entries saved before this change show no time until their next save.

### Changed
- **Today on wide screens** is laid out in two steady columns: Recovery and Steps beside Last night, Journal and Coach notes, with Health monitor across the bottom showing resting heart rate and HRV side by side, with taller charts. The journal card adds a "This week" mood strip. Phones are unchanged.

### Fixed
- **The MCP server now updates the database structure when it starts**, so coach writes work even if the dashboard backend hasn't run since an upgrade.
- **The coach's morning check-in now reports last night's sleep.** It used to ask for "yesterday", which returned the night before. The coach tools also report when the data last synced, so stale data is flagged instead of presented as current.

### Docs
- The background service guide explains when the service is worth using (it's optional) and notes the planned on/off switch.

## [0.3.0] — 2026-12-05

A housekeeping release: safety nets and complete data, with no new dashboard features. Requirements: [docs/requirements/requirements-release-0.3.md](docs/requirements/requirements-release-0.3.md).

![Today page (demo data)](docs/images/today.png)

*The Today page, shown with synthetic demo data (`make demo`).*

### Added
- **Demo mode.** `make demo` seeds about 60 days of synthetic data and runs the app on :5174 (API on :8001) with sync switched off, leaving your real stack alone. A new `SYNC_ENABLED` setting (default `true`) turns off every Google call, and `DATABASE_URL` now selects the database file. See [Demo mode](docs/guides/demo-mode.md).
- **Automatic backups.**
  - A compressed copy of your database is saved every night at 03:00 to `~/.local/share/fitbit-port/backups/`.
  - It keeps 14 daily backups plus one a month for 6 months.
  - Settings shows the last backup and has a **Back up now** button.
  - See [Backup and restore](docs/guides/backup-restore.md).
- **Full-history import** in Settings. It's a one-time, resumable import of anything Google still holds that's older than your current data (workouts and calories back to Jul 30, 2026), with per-type progress. See [History import](docs/guides/history-import.md).
- **Background service (opt-in).** Run `make service-install` to keep syncing every 30 minutes while the dashboard is closed. See [Background service](docs/guides/background-service.md).
- **Earlier sign-in reminder.**
  - A countdown in the sidebar and Settings starts 2 days before the weekly Google sign-in expires.
  - An optional once-a-day browser notification, off by default.
- **"Last synced" highlight** when the last sync is more than 2 hours old.
- **Continuous integration:** tests, type checks and the build run on GitHub for every push. Run `make check` to do the same locally.
- **Release process guide:** [Release process](docs/guides/release-process.md).

### Changed
- Updating a journal entry from Claude Desktop (MCP) or the API without sending feelings or factors now **keeps** the existing ones. Sending an empty list still clears them.

### Fixed
- Two Today page tests had "today" hard-coded and began failing as the date moved on. They now pin their own clock.
- The UI check script now counts a checkbox's whole label as its tap target.

## [0.2.0] — 2026-11-30

The release that turns the journal into a guided daily check-in and tidies up what the redesign left behind. Requirements: [docs/requirements/requirements-release-0.2.md](docs/requirements/requirements-release-0.2.md).

### Added
- **Guided journal check-in.** A 4-step flow: Mood → Feelings → Factors → Note.
  - Pick one of five moods, from *Unpleasant* to *Pleasant*.
  - Feelings come from 24 tags, ordered by your mood, with every tag still selectable.
  - Factors: 14 things that shaped your day, plus a "Today I had…" row of habits.
  - The note prompt adapts to your choices.
  - A sticky step bar follows your scrolling and fills in as you go.
  - The same check-in is used on the Journal page and on Today.
- **Redesigned Journal page:** a story headline, a weekly mood chart, faces on the calendar, and a read view of any day with Edit.
- **Journal vocabulary API** (`GET /api/journal/options`). The app and Claude Desktop (MCP `log_journal`) share one list of moods, feelings, factors and habits, and both accept factors.
- **Goals:** edit and delete, a sleep goal, and a weekly active-zone-minutes goal (150 min by default) with daily progress.
- **Activity zone chart:** weekly progress and a pace line once you set a goal.

### Changed
- The theme switch (Auto / Light / Dark) now lives only in **Settings → Appearance**.
- Vitals usual ranges and Insights thresholds come from the server instead of being copied into the app.
- Today reads its sleep details from the daily summary.
- The sleep goal on the Goals page drives the Sleep page, sleep debt and the calendar colours. The old config value remains the default.

### Fixed
- **Last night's sleep, today's workouts and today's daily vitals now sync the same day.** They used to arrive a day late, and Today showed the night before.
- Bedtime consistency now handles bedtimes either side of midnight.
- Journal calendar days are large enough to tap on phones.
- The UI check script now reads every colour format, which removes a false contrast alarm during animations.

## [0.1.0] — 2026-11-30

The first complete version: sync, dashboard, metrics and the "Field Notes" redesign.

### Added
- **Google Health connection and sync.** OAuth with encrypted token storage, a 90-day backfill, then incremental syncs every 30 minutes and on startup. Each data type is synced independently, so one failing type doesn't stop the others.
- **Dashboard pages:** Today, Journal, Sleep, Vitals, Activity, Insights, Goals and Settings.
- **Metrics:**
  - personal baselines and anomaly flags for resting heart rate, HRV, SpO2, breathing rate and skin temperature;
  - a recovery score;
  - sleep debt and consistency;
  - training load vs. recovery;
  - sedentary streaks;
  - journal correlations.
- **Daily journal** with a 1–5 felt rating, mood tags and habits, also loggable from Claude through the MCP server.
- **History calendars** for Journal, Sleep and Activity.
- **"Field Notes" redesign** in the Garden palette:
  - a story headline on each page and annotated charts;
  - light and dark themes, automatic by local time, with an override;
  - responsive from phone to wide screens;
  - one web address per page.

### Fixed
- **Sleep:**
  - Time in bed vs. time asleep is now correct.
  - Unsynced nights no longer count as zero sleep, and naps no longer count as nights.
  - Durations show as hours and minutes.
- **Activity:**
  - Sedentary time no longer counts sleep or walking.
  - Daily steps no longer double-count the watch and the phone.
- **Today:** it is shown as "in progress" instead of being judged as a missed day.
- **Connection status:**
  - Today and Vitals agree on vitals status.
  - The sidebar warns when the sign-in has expired.
- **Google sign-in** now returns to the app instead of showing raw JSON.

[0.7.0]: #070--2026-12-07
[0.6.0]: #060--2026-12-07
[0.5.0]: #050--2026-12-07
[0.4.1]: #041--2026-12-06
[0.4.0]: #040--2026-12-06
[0.3.0]: #030--2026-12-05
[0.2.0]: #020--2026-11-30
[0.1.0]: #010--2026-11-30
