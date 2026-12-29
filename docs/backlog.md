# FitBit Port — Backlog (v0.1)

## Open items (as of 2026-12-14; 0.12 line released at v0.12.3, covering 0.12.0 to 0.12.3)

1. ✅ **Released in 0.11.1.** **Overnight HRV (RH-05): no Takeout needed.** The user's export arrived 2026-12-13 and was checked read-only. (a) The API's `heart-rate-variability` samples are the same 5-minute overnight RMSSD readings, identical to the export (4 nights, every reading), so RH-05 can sync them like any other type. Not synced today: `get_heart_rate_variability` exists in the client but no sync job uses it. The export has no coverage column; coverage can be worked out as readings × 5 min ÷ time asleep. Needs a short requirements doc (store table, coverage threshold, optional Sleep-page curve). (b) **The Takeout importer recognises none of the new export's files**: it was written for Fitbit's old JSON export, and Google Health now exports CSVs (see [takeout-import.md](guides/takeout-import.md)). For this account the export holds nothing older than the API already gives (device data starts on the same day), so rewriting the importer has no value now. Removal assigned to 0.11.1 (user, 2026-12-13). [requirements-release-0.11.1.md](requirements/requirements-release-0.11.1.md) (importer removal) and [requirements-rh05-overnight-hrv.md](requirements/requirements-rh05-overnight-hrv.md) (RH-05, also 0.11.1) **APPROVED 2026-12-13**, BUILT on `release-0.11.1` and released in v0.11.1 (importer removed; RH-05 built, including the overnight curve in the Sleep page's new "Through the night" card, option A picked after a live trial). A new importer for the Google Health CSV export was later built anyway in 0.12.0 (item 10).
2. **Google sign-in in Testing mode (R2-18).** Decided for now: stay in Testing mode (a weekly reconnect; Personal mode is documented). **Revisit during or after the deployment plan**, since a deployed app makes the weekly expiry more costly.
3. **Other AI providers for the coach.** Later. See the section below.
4. ✅ **Released in 0.11.0.** **Sync: per-minute summaries for steps.** Checked live 2026-12-13: Google uses the Fitbit's count per minute and the phone's only where the Fitbit has none (the app's own rule). [requirements-steps-summaries.md](requirements/requirements-steps-summaries.md) **APPROVED and BUILT 2026-12-13** on branch `steps-summaries` (History fetch only), merged into `release-0.11`.
5. ✅ **Released in 0.11.0.** **Log files and a Logs card in Settings.** Drafted 2026-12-11 in [requirements-logging.md](requirements/requirements-logging.md), **APPROVED and built 2026-12-12 on `release-0.11`** (R11-10). Also fixed every Settings dialog (boxed in its card, no dimmed backdrop).
6. ✅ **Released in 0.12.3 (the 0.12 line).** **Assigned to 0.12.1 (user, 2026-12-13): a dev-only Motion preview page, see [requirements-release-0.12.1.md](requirements/requirements-release-0.12.1.md) Part B (APPROVED and BUILT 2026-12-13 on `release-0.12.1`: all four seen in the browser on `/dev/motion`; the Undo bar was misplaced and is fixed).** **0.10 motion:** the saved toast, the Undo bar, the Settings dialogs and the coach's confirmation cards, which demo data can't trigger, are now all checked on the `/dev/motion` page.
7. ✅ **Released in 0.11.0.** **Sleep breakdown and our own sleep score (0.11.0).** Spec APPROVED 2026-12-11 ([requirements-release-0.11.md](requirements/requirements-release-0.11.md)). **Built 2026-12-12 on `release-0.11`** (backend, Sleep page, Today, Health profile). Coach + demo (R11-08, R11-09) and logging (R11-10) built 2026-12-12. Released as v0.11.0 on 2026-12-13.
8. **Question: Auto theme from local sunset/sunrise (user idea, 2026-12-12).** Not a requirement yet. 0.11 adds set-by-you switch times (R11-12); this would let Auto follow the sun instead. Possible: the browser's location API (works on localhost and over HTTPS; on desktop Chrome it asks Google's location service using nearby Wi-Fi) or a city / latitude typed once, then sunrise and sunset worked out on this computer with no network call.
9. ✅ **Released in 0.11.0.** **BUG: raw list paging drops step and distance records (found 2026-12-13).** **APPROVED and BUILT 2026-12-13** on `steps-summaries` (sync uses rollUp for both; one-off re-check after a backup). Run on the real database 2026-12-13 (86 days re-checked, backup first). A `steps` or `distance` list that needs more than one page returns fewer records than the same range fetched one page at a time (about 40% of step records missing over a week), with no duplicates and no error. Heart-rate samples and rollUp summaries are fine. Active energy, zone minutes and time in zone page correctly. Real data: 24 of the last 60 days store steps more than 5% too low (about 9% overall, some days about half), so daily steps, goals, sitting time and anything built on them are off on those days. Also found: daily distance double-counts phone + Fitbit (no source column; about 47% too high). Spec: [requirements-steps-distance-fix.md](requirements/requirements-steps-distance-fix.md).
10. ✅ **Released in 0.12.3 (the 0.12 line); built on `release-0.12` (2026-12-13), see [requirements-takeout-import.md](requirements/requirements-takeout-import.md).** **New Takeout importer for Google Health's CSV export (user request, 2026-12-13). Assigned to 0.12.0 (user, 2026-12-13); needs its own requirements doc, and must follow RA-10 in [requirements-account-switch.md](requirements/requirements-account-switch.md) (export `encoded_fitbit_id` == API `legacyUserId`).** The old importer read Fitbit's old JSON export and was removed in 0.11.1 because it recognises none of the current export's files. A new one would read the Google Health CSVs (about 15 file types under `Takeout/Google Health/`, e.g. `Physical Activity_GoogleData/Steps/steps_YYYY-MM-DD.csv`; sleep in `Health Fitness Data_GoogleData/UserSleeps_*.csv`, `UserSleepStages_*.csv`). **Worth it only when an account has Fitbit history older than the API's data**: for this account the export starts on the same day as the API, so it would add nothing today. If picked up: requirements doc first, and build it against a real export (read in place, never committed; it holds location data), not from documentation as last time. Background: [requirements-release-0.11.1.md](requirements/requirements-release-0.11.1.md) (D-A1).
11. ✅ **Released in 0.12.3 (the 0.12 line), see [requirements-backup-restore.md](requirements/requirements-backup-restore.md). Still open: the merge option (D-B9, below).** **In-app backup restore (user request, 2026-12-13). Assigned to 0.12.0 (user, 2026-12-13); needs its own requirements doc. A restore must respect the account check (D-08 in [requirements-account-switch.md](requirements/requirements-account-switch.md)).** Today a restore is done by hand from the command line ([backup-restore.md](guides/backup-restore.md): stop the service, gunzip the backup over `backend/data/fitbit.db`, delete the `-wal`/`-shm` files, start again). The pieces exist: `app.backup` lists backups (`list_backups`, `list_kept_backups`) and makes a safety copy (`run_backup`), and the manual steps are tested. What's missing is doing the swap from Settings: pick a backup (from the list or a file), take a safety backup of the current database first, warn that everything added since is replaced (journal, goals, coach notes, settings), pause sync while swapping, then reopen the database. Possible extra: a **merge** option that adds a backup's journal, goals and coach notes without wiping the current database. Separate from item 10, but both could later share one "Import" card in Settings that recognises the file (a backup restores, a Takeout export imports). Requirements doc first.

12. ✅ **Released in 0.12.3 (the 0.12 line).** **Allowed addresses from `.env` (project review, 2026-12-13).** The cross-site write guard's addresses are hard-coded in `backend/app/main.py`, and the demo-check page on :5175 isn't on the list. Assigned to 0.12.1 (user, 2026-12-13): [requirements-release-0.12.1.md](requirements/requirements-release-0.12.1.md) Part A (APPROVED and BUILT 2026-12-13 on `release-0.12.1`). It's also the first piece of deployment stage 1.
13. ✅ **Released in 0.12.3 (the 0.12 line).** **Early-warning signal (idea, 2026-12-13; user: "good idea", maybe its own release).** Assigned to 0.12.2 (user, 2026-12-14); requirements drafted: [requirements-release-0.12.2.md](requirements/requirements-release-0.12.2.md) Part A (open questions answered 2026-12-14). **Built 2026-12-14** on `release-0.12.2` and reviewed live: shown on Today, Vitals and in the digest. _Original idea:_ Vitals flags each measure on its own. This would raise one signal when several drift together over a night or two: resting heart rate up, overnight HRV down, skin temperature and breathing rate up. That's a common early sign of getting sick. It should reuse the RH-06 rule (clear vs. too weak to tell from chance) so it doesn't cry wolf, and the coach could mention it. Needs a requirements doc: which measures, how far from your usual, how many nights, and where it shows (Today, Vitals).
14. ✅ **Released in 0.12.3 (the 0.12 line).** **Weekly review (idea, 2026-12-13; user: add it if it isn't already there).** Assigned to 0.12.2 (user, 2026-12-14); requirements drafted: [requirements-release-0.12.2.md](requirements/requirements-release-0.12.2.md) Part B (answered 2026-12-14: automatic on Sunday morning, review day set in Settings → Coach, "Run now" any time). **Built 2026-12-14** on `release-0.12.2` and reviewed live. It has one "Coach's view" card on Insights with a written-at line and a "Running…" status. Review lines are kept whole, and the coach can read past reviews (`get_weekly_reviews`). A manual weekly review already exists (Coach prompt); 0.12.2 makes it run by itself and keeps it on Insights. _Original idea:_ it isn't the same as Insights or the digest: Insights shows patterns over the last two weeks (what moves your HRV, and so on), and the coach digest is one morning note a day. A weekly review would compare this week with last week: sleep score trend, active zone minutes against the goal, steps, best and worst nights, and journal highlights. It could be a coach-written note once a week (like the digest, Sonnet) and/or a card on Insights, with an optional browser notification. Not a requirement yet.
15. **Moved to the deployment plan (user, 2026-12-13):** a login for the app and the Add to Home Screen manifest. Both are for phone access (stage 2.5). Not now. **Update 2026-12-21:** login not needed while the app is for the user only over Tailscale; the PWA is in 0.14. See "0.14 — Self-hosted" below.

16. ✅ **Released in 0.12.3 (the 0.12 line).** **Nap detail, and the coach noticing naps (user request, 2026-12-13).** Assigned to 0.12.1 (user, 2026-12-13). Requirements drafted: [requirements-naps.md](requirements/requirements-naps.md) (APPROVED 2026-12-13 as recommended; it answers the open questions below). **Built 2026-12-14** on `release-0.12.1`; real coach check done by you, confirmed 2026-12-14. Today naps are synced (with Google's main/nap flag) and appear only on the Sleep page: a ring on the calendar, "Plus a 25m nap at 14:10" under the selected night, stacked on the seven-night chart, and tagged in Recent sessions. Fitbit does record short naps (a 22-minute nap was recorded). What you want:
    - **Sleep page:** a nap's own stage timeline and HRV curve, like the "Through the night" card (for example, by picking the nap).
    - **Sleep score:** unchanged. Naps stay out of the score, totals, goal and averages.
    - **Today:** nothing, or at most a small mention with no detail.
    - **Coach:** notices naps and links them to short sleep or low recovery (for example, a nap after a short night or a low recovery morning), in the digest and in chat.
    - **Open questions for the doc:** whether short naps come with sleep stages or only the simpler asleep/restless/awake levels (check the stored payload of a real nap, read-only); whether a nap has enough overnight-style HRV readings to draw a curve; how the coach's tools should expose naps (for example a `naps` list in `get_day` plus a pattern in `get_insights`).

17. ✅ **Chart labels on the line (user review, 2026-12-14): option A.** Picked from mockups, built on `release-0.12.2`. Goal and average are named at the right end of their lines on the Sleep, Activity and trend charts, with a legend fallback on narrow charts (`components/RefLabels.tsx`).
18. ✅ **Past weeks for the zone-minutes goal (user request, 2026-12-14).** Built on `release-0.12.2` (Part C), reworked twice in review. The Goals card has "This week" and "Last weeks" tabs. Tapping a past week shows its 7 days, ‹ › step between weeks, and "now" goes back to this week. The coach gets the same 8 weeks in `get_goals`.
19. ✅ **0.12 line released (2026-12-14).** 0.12.0 to 0.12.3 ship together, tagged v0.12.3 on `main`, with one GitHub release page. The earlier versions weren't tagged on their own: their branches never carried their own version number. Notes: [v0.12.0-v0.12.3.md](releases/v0.12.0-v0.12.3.md).
20. ✅ **Habit goals: bedtime and wake time; results as context (user request, 2026-12-14).** Goals are only things you can decide to do; sleep score, resting heart rate and HRV become results shown next to the goals (resting heart rate kept as context, your call). Requirements drafted: [requirements-habit-goals.md](requirements/requirements-habit-goals.md) (APPROVED 2026-12-14 with changes to D-G4, D-G9 and D-G10; design option B). ✅ **BUILT 2026-12-14 and released in v0.12.3**; real coach check done by you, 2026-12-14. **Part B** (every-day and days-a-week goals side by side, zone minutes on days a week, one goal line per chart: every day first) and **Part C** (Settings order) and **Part D** (weekly cards Monday to Sunday, every-day bedtime and wake time) APPROVED and BUILT 2026-12-14, same build. **Release 0.12.3** (your call: the version only moves to 0.13 after a release).
21. **"N days a week" for daily goals (idea, 2026-12-14).** For example 10k steps on 5 days. Moved into item 20 (user, 2026-12-14): D-G9 in [requirements-habit-goals.md](requirements/requirements-habit-goals.md).
22. ✅ **Released in 0.13.0.** **Heart rate through the day (user request, 2026-12-15).** You wanted to see when you were nearly asleep at work, and no page shows a day's heart rate, though every minute is stored. Assigned to **0.13.0** (user, 2026-12-15). Requirements drafted: [requirements-daytime-heart-rate.md](requirements/requirements-daytime-heart-rate.md) (D-H1–D-H8, RD-01–RD-10), **APPROVED and BUILT 2026-12-16 on `release-0.13` (pushed, not released)**; answers 2026-12-16: on Vitals at the top, every minute when zoomed, day arrows + Grafana-style zoom, a get_heart_rate detail tool for the coach. Mockups next.
23. ✅ **Released in 0.13.0.** **Heart rate during an activity, with heart-rate zones (user idea, 2026-12-16).** Requirements: [requirements-activity-heart-rate.md](requirements/requirements-activity-heart-rate.md) (D-A1–D-A8, RA-01–RA-10), **APPROVED and BUILT 2026-12-17 on `release-0.13`** (panel B · List, Heat zones; not released).
    - See your heart rate for a run, walk or workout, either on the Activity page or by clicking the activity there, which opens Vitals' "Heart rate through the day" zoomed to that workout's time range (seamless).
    - On the Vitals chart, every context bar becomes clickable and zooms to its time range: workouts (amber), naps, and sleep too (user, 2026-12-17: "all the bars"). Open point: what a click on the overnight sleep bar shows, since it runs past midnight into the day before.
    - Show heart-rate zones 1–5 (bands on the chart, time in each zone for the workout). Open point: the API gives Fitbit's own zone limits (`heart_rate_zone_*` in `vitals_daily`: light, moderate, vigorous, peak, so 4 zones), not 5, so 5 zones need our own split (e.g. % of max or heart-rate reserve from age and resting rate).
24. ✅ **Released in 0.13.0.** **Cardio Load, our own (user idea, 2026-12-16).** **Built 2026-12-20 as "Heart load"** on release-0.13: [requirements-heart-load.md](requirements/requirements-heart-load.md) (D-C1–D-C8, RC-01–RC-12; Activity band bar, Today ring tile, Insights weeks chart). Google Health shows a "Cardio Load"; the Health API doesn't expose it, so it's computed locally from `heart_rate_minutes`.
    - Wanted: a daily/weekly load figure, a goal on it, and an explanation of how it works and how accurate it is.
    - Starting point for the discussion: Google describes it as a heart-rate-based training-load score (minutes weighted more the higher your heart rate is against your own range), compared with a target range from your recent load. The common open method behind scores like this is TRIMP (training impulse). It measures strain on the heart, not energy burned, and an exact match to Google's number isn't possible since their formula isn't public. Check Google's own description before writing the doc.
    - Related: the existing training-load vs recovery check (FR-016) could use it instead of active minutes.
25. ✅ **Animation while the coach writes (user request, 2026-12-17).** **BUILT 2026-12-17, released in 0.13.0.** Before: Today the waiting state is a fixed line of text, e.g. "The coach is writing a note…", which is easy to miss.
    - Wanted: a clear, animated "writing" state on everything the coach generates, so you notice it's working.
    - Where it shows now (to cover all of them): the page coach note (`PageCoachNote`: "The coach is writing a note…" / "Writing a new note…"), the chat (`ChatMessages`: "Thinking…" before the reply streams in), the weekly review on Insights (`CoachViewCard`: "Writing your first weekly review…") and in Settings (`WeeklyReviewSettings`: "Writing a review now…", "Writing…"). Check for any other place during the doc.
    - Open points: the style (e.g. a shimmer over the text, typing dots, a skeleton of the note that fills in, or the text appearing as it's written); must follow the 0.10 motion rules (no layout shift, respects reduced motion). Pick from 2–3 mockups.
    - Answers (user, 2026-12-17): (1) yes, a waiting state may loop (opacity or a sweep only; still when reduced motion is on), a new exception to the 0.10 "runs once" rule; (2) when re-writing, the old note stays readable and dimmed, with the animation on top; (3) long waits (weekly review) show something more than the animation, e.g. time so far and the usual length; (4) the four places above are the scope. Notes and reviews don't stream, so "text appears as it's written" is out (would need backend streaming). Mockups: design/mockups/coach-writing/; user picked **B + C** (dots on the Coach label + breathing skeleton). Doc: [requirements-coach-writing.md](requirements/requirements-coach-writing.md) (APPROVED and BUILT 2026-12-17).
26. **Felt load: how hard a session felt, next to heart load (user idea, 2026-12-20).** Not a requirement yet; discuss first. Assigned to the 0.13 backlog (user, 2026-12-20).
    - Why: heart load (item 24) counts only heart strain, so it under-reads lifting. The user's own example: a long leg session with heavy squats felt brutal (after a short night) but scored low, because heart rate rose in each set and fell back in the rests, leaving well over half the session below zone 1. An easy-feeling run of a similar length held a steady, high heart rate and scored high. Wrist readings also tend to read low during lifts (grip, forearm tension).
    - Idea: session RPE (Foster's sRPE, a common open method). After a workout, rate how hard the whole session felt, 0–10 (CR-10 scale), about 30 min after finishing. Felt load = rating × minutes (e.g. a 60-min session rated 8 = 480; the same 60 min rated 4 = 240). Works for any session type, including lifting, climbing, sport.
    - Where it could show: a quick "How hard was it?" rating on each workout (Activity page, maybe a prompt on Today after a sync brings in a new workout), shown beside heart load; weekly felt load on the Insights weeks chart. The coach reads both and can point out when they disagree (hard-feeling session, low heart load = muscle/nerve fatigue or poor sleep; easy-feeling session, high heart load = fit, or zones set too low).
    - Optional extras: acute vs chronic felt load (7-day vs 28-day, like heart load's target range); monotony and strain (week's mean ÷ SD) to flag too-similar weeks.
    - Open points: store per workout (new table keyed by workout id) vs in the journal; what happens when Fitbit splits or merges a workout; missing ratings (no load, not zero); whether the coach may ask for a rating; whether to ask for a muscle-soreness rating too.
    - Related: zones use an age-estimated max heart rate unless set in Settings; a wrong max shifts every zone and heart load.
27. ✅ **Show irregular-rhythm (AFib) alerts (project review, 2026-12-21).** **BUILT 2026-12-29** on `release-0.14` (not deployed): [requirements-rhythm-alerts.md](requirements/requirements-rhythm-alerts.md). Before: The sync already stores Google's irregular-rhythm notifications (job `irregular-rhythm-notification`, kept as JSON payloads), but no page or API shows them. Only the coach's prompt and playbook mention them. A health alert that exists only in the database is the gap to close first.
    - Idea: a line or band on Vitals, a Today banner when a new one arrives (same style as the early-warning signal), and the coach can read them (`get_day`, page notes).
    - Open points: wording (the app is not a medical device; say "Google flagged an irregular rhythm, worth showing a doctor", no diagnosis); how long the Today banner stays; history import skips this type today because its list has no date filter.
28. **Weight trend (project review, 2026-12-21).** Not a requirement yet. Weight and height show only as the latest value in Settings → Health profile (`body_measures.py` fetches the latest reading, not a series). Idea: sync the weight series and show a trend (Vitals or its own card), and give it to the coach.
    - Fact (export checked 2026-12-21, counts only): the tracker doesn't weigh you, so every reading comes from other apps (Apple Health, Google Health app, a workout app), and there were only a handful in about three months. The trend is only as good as how often you log weight somewhere.
    - Open points: where it shows; whether to log weight in the app (journal) when you have no smart scale; body fat is not fetched (none in the export).
29. **Reminders (project review, 2026-12-21; user unsure).** Not a requirement yet; maybe never. Today the only notification is the "sign-in expires soon" one. Ideas: journal check-in nudge, a bedtime reminder tied to the bedtime goal, an alert when sync keeps failing. Why unsure: as a web app a notification only fires while a tab is open; real push (also on the iPhone) needs the app installed as a PWA plus a push service. Revisit after the 0.14 deployment work, if the PWA happens.
30. **Later: public-domain deployment (user, 2026-12-21).** Not a requirement yet; after 0.14. Reach the app from any browser at a normal web address (e.g. Cloudflare Tunnel + Cloudflare Access on the user's own domain, ~$10/year) instead of only from Tailscale devices.
    - Why it waits: 0.14 has no app login because Tailscale is the only gate. On a public address one wrong Access rule would expose an app with no login, the health data and a coach that spends the user's Claude plan.
    - Needed, as layers so one mistake exposes nothing: (1) Cloudflare Access in front, only the user's email allowed; (2) an app login behind it with a passkey or password + two-step codes, secure session cookies (HttpOnly, Secure, SameSite) and attempt limits; (3) a daily coach limit so misuse can't burn the plan; (4) everything from 0.14 kept: no open ports (the tunnel connects outward), the Claude token only on the server on its own volume, automatic updates.
    - Accepted trade-offs: Cloudflare decrypts the traffic in the middle (user doesn't mind big companies seeing the data); strangers can see the address and try the login page, as with any public service.
    - Risk to keep apart in the doc: reaching the app lets someone use the coach and read data, but taking the Claude token needs a break-in to the server itself (a code-execution bug or weak SSH), which the public address alone doesn't give.
31. ✅ **BUILT 2026-12-23 on `release-0.14`.** **Coach chat keeps answering until you press Stop (user, 2026-12-23).** APPROVED 2026-12-23, 0.14.x; requirements: `docs/requirements/requirements-coach-background-chat.md`. Today leaving the app, reloading, New chat or opening another chat stops the answer; the run should belong to the server and only Stop ends it, like Claude Code chats.
32. ✅ **HRV verdict you can act on (user, 2026-12-25).** The Vitals card says "below your normal range" for days after the nights have recovered, because it reads only the 7-day average. Combine it with the last 3 nights into one verdict plus "What to do", in a full-width card (layout B, picked from mockups). APPROVED and BUILT 2026-12-25 on `release-0.14` (not released), 0.14.x: [requirements-hrv-verdict-sleep-score.md](requirements/requirements-hrv-verdict-sleep-score.md).
33. ✅ **Sleep score by the calendar (user, 2026-12-25).** Score beside the date in the selected-night panel, and an Hours / Score switch on the calendar (option 2b, picked from mockups). BUILT 2026-12-25 with item 32, same doc.

**Checked, not available (2026-12-21):** VO2 max / cardio fitness and floors. The Takeout export has no VO2 max or cardio fitness file at all, and every floors reading comes from the phone (Apple Health), not the tracker. The API client has neither type. Not worth adding.

## 0.14 — Self-hosted: your own private copy (user, 2026-12-21)

**Requirements drafted 2026-12-21:** [requirements-release-0.14.md](requirements/requirements-release-0.14.md) (Parts A–G, with the two architecture drawings; all questions answered). **APPROVED 2026-12-21** as recommended; not built. Build on branch `release-0.14`.

Release line **0.14 "Self-hosted"**: the app packaged with Docker and run on a server only you can reach (over Tailscale), for personal use (Docker stages from the deployment plan). Before or alongside it, from the 2026-12-21 project review:

- **Where it runs (user, 2026-12-21): Oracle Cloud Always Free (ARM VM) + Tailscale. No Cloudflare.** No home box. Reasons: the user's main worry is someone stealing the Claude credentials, and with Tailscale the server has no public address or open ports. Cloudflare Tunnel + Access (free, but needs a ~$10/year domain) was declined: a public hostname where one wrong Access rule exposes an app with no login and a coach that spends the user's Claude plan. Revisit Cloudflare only for a machine that can't run Tailscale, and then bring back an app login. Hardening for the doc: two-step login on Oracle, Tailscale and Google; no inbound ports (SSH via `tailscale ssh`); a separate server-only Claude token from `claude setup-token` (revocable on its own), never in the image or git; check the coach can use only its own tools (no shell or file access); automatic security updates; encrypted backups kept off the server.
- **Sync between the cloud copy and this PC (user, 2026-12-21).** Keep a copy of the cloud database on this PC as a local backup, and have chats, goals (and the other things you write) follow you whether you use this PC's app or the cloud one. **Optional and off by default:** someone who clones the repo may run it only locally or only in the cloud, with no second host. **Kind DECIDED (user, 2026-12-21): A, the cloud is the main copy and this PC keeps a copy.** The user uses the cloud app from every device, this PC included (through its Tailscale address), so chats, goals and the journal are the same everywhere because only one copy is live. This PC pulls a copy of the cloud database on a schedule and on demand, over Tailscale. The local app can open it read-only, and it is the copy to restore if the cloud server is lost. Declined: B, a hand-over that moves the live copy between hosts (only useful offline), and C, a two-way merge (needs a sync engine with conflict rules; the riskiest option). Open for the doc: how the pull works (an app feature in Settings → Backups, or a timer with `tailscale ssh`), how many copies to keep, and the read-only view. Note: two-device copying of the SQLite file was rejected on 2026-12-12 (data loss); this needs a proper design.
- **"Backend unreachable" state.** Pages each handle their own query errors, but nothing app-wide says the server is down or reconnecting. Add one banner in the app shell (and a calm retry), which matters more with containers, restarts and phone access. User: do it soon.
- **Serve the built frontend.** The backend doesn't serve `frontend/dist`; the deployed app needs nginx (stage 2) in front, serving the build and proxying `/api` and `/auth`.
- **Settings defaults.** Defaults still assume this PC: `TIMEZONE` (Asia/Bangkok), the OAuth redirect `http://localhost:8000/auth/callback`, `FRONTEND_URL` `http://localhost:5173`, the default allowed origins (`app/origins.py`) and Vite's proxy target. Stage 1 config cleanup lists each one in `.env.example` and checks nothing else is hard-coded.
- **End-to-end tests.** None today (about 71 backend and 98 frontend unit test files). Add a small Playwright smoke test (the app loads, Today renders on demo data, one page per tab) to run against each container build and in CI (stage 4).
- **App login: not needed for now (user, 2026-12-21).** The deployed app is for the user only, reached over Tailscale (tailnet = own devices), so the tailnet is the gate. Revisit only if the app is ever opened to other people or put on a public address. Item 15's login moves to "later".
- **PWA (Add to Home Screen): in 0.14 (user, 2026-12-21).** A web app manifest (name, icon, full-screen) so the iPhone opens it like an app with its own home-screen icon. Open points for the doc: app icon, whether to add a service worker for an offline screen now, and push reminders later (item 29).

**Declined (user, 2026-12-13):** exporting your data as CSV or JSON (the sources are already the Google API and Takeout), and personal experiments with a before/after comparison (overlaps coach notes, tries and the journal for now).

**0.12.0 scope (user, 2026-12-13):** account switch ([requirements-account-switch.md](requirements/requirements-account-switch.md), APPROVED), in-app backup restore (item 11) and the new Takeout importer (item 10). All three built on `release-0.12` 2026-12-13 (not released): [requirements-takeout-import.md](requirements/requirements-takeout-import.md) (item 10) and [requirements-backup-restore.md](requirements/requirements-backup-restore.md) (item 11).

Planned elsewhere: deployment with Docker (its own session); 1.0 (no rush).

Everything below is the history of the backlog. Sections marked ✅ are done.

> **⚠ Before implementing anything from this backlog** _(user request, 2026-11-30)_: first turn the open items into a proper SDLC requirements document (requirements, acceptance criteria, open questions resolved with the user). Start with the Journal check-in (item 12) and the Appearance move (item 13). Remind the user of this when they return, and get their go-ahead on the doc before any implementation.
>
> **Update 2026-11-30:** the requirements doc is now **built** (R2-01…R2-17, 2026-11-30); only R2-18 (OAuth Testing-mode expiry) remains open. See its §11 build log. Drafted as [requirements-release-0.2.md](requirements/requirements-release-0.2.md), covering items 12 and 13 plus the redesign follow-ups. **Approved 2026-11-30**, with every recommendation in §7 accepted, and built per its §8 delivery plan.

## ✅ DONE 2026-11-29 — History calendar refinements (from live review, 2026-11-23)

The 4 items originally logged here on 2026-11-23 have been written into `functional-requirements.md` and `design-system.md`. No action has been taken on the implementation yet — this is documentation only. See:

1. Calendar cell density (dot + summary, not flat block) → **FR-028a**, design-system.md's "Cell shape" bullet.
2. Apple-Health-style sleep detail (time to bed, time in bed, interruptions) → **FR-023**'s new bullet, design-system.md's Sleep bullet. Confirmed `sleep_sessions.payload_json.stages` already carries per-interval start/end/type — no schema change needed.
3. Activity graded shading + per-day workout listing → **FR-025**'s new bullet, design-system.md's Activity bullet.
4. Journal mood presets, Apple "State of Mind"-style → **FR-011a** (new, additive to the required `felt_rating`). This one *does* need a schema change (new mood-tags table/column) and touches the MCP `log_journal` tool and FR-019's calibration assumptions — flagged explicitly in FR-011a's checklist.

Next step for whoever picks this up: implement FR-028a, FR-023's addition, and FR-025's addition together (pure UI/derivation work, no schema change) as one calendar-polish pass; treat FR-011a as a separate pass since it's schema-level.

**Status 2026-11-29:** all 4 shipped (calendar polish commit `71d50ba`; FR-011a in two follow-up commits).

## ✅ DONE in 0.2 (R2-01…R2-17) — UI/UX refinement: "generic, hard to use, no personality" (user live review, 2026-11-29)

Overall verdict from the user: the UI reads as a generic "Claude-made" dashboard — minimal, but not very usable and without a personality of its own. Phase 6 (AI Coach) stays paused until this is addressed. Direction is not yet decided; the user is not a designer and wants a known method/skill to drive it rather than ad-hoc tweaks.

User-reported items, verbatim intent:

1. **Text color + size** — minimal is good, but it is hard to read (contrast and size too low).
2. **Daily journal** — not UX-friendly; needs actual design that makes logging pleasant, not a bare form.
3. **Calendar** — much cleaner after the polish pass, but still looks off proportionally.
4. **Charts** — proportions are off, scales hard to read, no X-axis labels, no legends.
5. **Activity tab** — clean and minimal, but the user does not want to *read text* to understand it; it should communicate visually.
6. **Detail panel next to each calendar** — too much empty space for the content; needs layout/space-to-content tuning and some design tricks to make it attractive.
7. **Recent-session logs** — undesigned, reads as a cluttered list.
8. **Insights tab** — just a grid of cards filled with lists; needs design ideas.
9. **Goals tab** — literally empty.
10. **Responsive, large and small screens** _(added 2026-11-29)_ — the redesign must work on both. On the user's big screen the proportions look strange right now. Written up as acceptance criteria in design-system.md, "Responsive layout".
11. **Theme: light + dark, automatic by local time, with a manual override** _(added 2026-11-29)_ — written up as acceptance criteria in design-system.md, "Theme".
12. **Journal: step-by-step check-in with a decision tree** _(requirement given 2026-11-30; **DONE 2026-11-30**: R2-01…R2-09, commits `9547e5b`, `004498c`, `22971a6`, `8f35d7e`, plus a follow-up commit for 375px tap targets; folded into FR-011/011a/029)_. Modelled on Apple Health's "State of Mind" flow. Each step unlocks the next, so logging is guided and notes have a structure to build from.
    - **Step 1, overall mood (required).** Five levels: **Unpleasant · Mildly unpleasant · Neutral · Mildly pleasant · Pleasant**. These are labels on the existing required 1–5 `felt_rating` (1 = Unpleasant … 5 = Pleasant), so FR-019's calibration ground truth and the History-calendar colour rule keep working. No new score column.
    - **Step 2, mood tags (optional, multi-select).** Shown only after Step 1. The chosen level decides which group is shown first, but every tag stays selectable, so mixed states like "mildly pleasant with a little anxiety" are possible:
      - Unpleasant: unpleasant group open, pleasant collapsed.
      - Mildly unpleasant: unpleasant group first, pleasant visible.
      - Neutral: both groups shown equally.
      - Mildly pleasant: pleasant group first, unpleasant visible.
      - Pleasant: pleasant group open, unpleasant collapsed.

      The orchestrator chose the tag lists (the user left it open). This replaces the fixed 10-tag preset in FR-011a:
      - **Pleasant (12):** content, calm, grateful, energized, happy, *relaxed, hopeful, proud, confident, focused, motivated, peaceful*.
      - **Unpleasant (12):** anxious, stressed, tired, irritable, overwhelmed, *sad, lonely, frustrated, worried, restless, bored, drained*.
      - Italic tags are new; the original 10 are kept so existing entries stay valid.
    - **Step 3, factors affecting today (optional, multi-select).** Examples from the user: health (sick or tired on a bad day, energized on a good day), fitness, work, relationship, food, lifestyle. The orchestrator chose 14 factors:
      - Health, Sleep, Fitness, Food & drink, Work, Money
      - Partner, Family, Friends, Social life
      - Self-care, Hobbies, Weather, Travel
    - **Step 4, note (optional free text),** prefilled with nothing, but with a short prompt based on the choices above (e.g. "What made work stressful?").
    - **Open questions for the requirements doc:**
      - (a) Should each factor carry a direction (helped / hurt), or should it be inferred from the mood level?
      - (b) Optional sub-details per factor, e.g. Health → sick / tired / pain / energized / recovered?
      - (c) How do the existing lifestyle toggles (caffeine, alcohol, late meal, stress, gym) fit? They must stay as structured booleans because FR-018 correlations use them. Map them under factors (Food & drink → late meal; Lifestyle → caffeine, alcohol; Fitness → gym; Work → stress), or keep them as a separate "habits" step?
      - (d) Can a day have more than one entry (morning and evening, like Apple), or does it stay one per date (FR-011)?
    - **Impact to carry into the requirements doc:**
      - FR-011 / FR-011a: revise the tag preset; add a `journal_factors` table keyed by journal date.
      - Validate the new preset lists server-side.
      - The MCP `log_journal` tool (FR-029) and the chat write path (FR-034) accept factors too.
      - Insights may later correlate factors and tags with metrics.
      - Fixes backlog redesign follow-up 6 (JournalForm tap targets under 44px) as part of the redesign.
13. **Move the Appearance (theme) selector to the Settings page only** _(requirement given 2026-11-30; **DONE 2026-11-30**: R2-10, commit `00f1534`)_. Remove the Auto · Light · Dark control from the sidebar footer (wide screens) and from the top of the page (phones). Settings already has the same control, which becomes the only one. Auto-by-local-time behaviour is unchanged. Update design-system.md's "Theme" acceptance criterion, which currently says "sidebar footer", in the requirements doc.

### Findings from the Claude-in-Chrome walkthrough (2026-11-29)

Walked all 8 pages in the built-in browser (Claude in Chrome was not connected) at ~1:30 AM local, with live synced data. Items marked **[bug]** are functional/data defects that should be fixed regardless of which visual direction is chosen; everything else is design/UX.

#### A. Cross-cutting

- **Readability is measurably below standard (confirms item 1).** `text-muted` `#6B7280` on `bg-card` is **3.78:1** contrast (WCAG AA needs 4.5:1 for body text); on Today 29 of 83 text runs (35%) fail. Nearly all text is 12–14px; the largest heading on most pages is 24px, so there's almost no type hierarchy. Sleep alone has 37 text runs at 10px (calendar deltas, day-strip letters).
- **No URL routing.** Every page stays at `/`; refresh always lands on Today, browser Back doesn't work, no page can be bookmarked.
- **Sidebar isn't fixed.** On long pages the sidebar scrolls away and its background ends partway down the window.
- **Three date formats in use:** "Sunday, November 29", "11/27/2026", and ISO "2026-11-27" (sometimes on the same page).
- **Units and precision are inconsistent.** Sleep mixes minutes (chart, stat cards) and hours (calendar). Raw floats leak everywhere ("7d avg 13834.86", "178.1 min stddev", "7d 117.93 · 28d 119.83"). Steps have no thousands separator ("56155").
- **Charts share the same gaps (confirms item 4):**
  - No x-axis or date labels on any chart.
  - No legends.
  - Goal and baseline values are shown as text but never drawn as a reference line or band.
  - Smoothed splines invent peaks and dips between points.
  - Y-axis ticks are uneven (150/100/75/50, 62/58/56/54).
  - Gaps in the data render inconsistently (a line segment that just stops, a dot floating on its own).
  - ~~Every chart replays a ~1.5s draw animation on each page switch, so pages look empty for a moment.~~ Fixed in 0.10.0.
- **Top-bar day strip** repeats on every page, but it isn't clear what it does, and it duplicates the History calendar on Journal/Sleep/Activity.
- **Empty states are bare text** ("No sleep data synced yet.", "not enough data yet (n=3)").
- **Red is overused.** Most Sleep calendar days are red, the Insights overreaching banner is red, and the Vitals anomaly is a red border. When almost everything is red, it reads as constant failure, and the user learns to tune it out.

#### B. Per page

- **Today**
  - The recovery card's sub-scores are labeled like raw readings ("Resting heart rate: 19" sits next to a real RHR of 61 bpm).
  - Steps has no goal ring, even though a Steps goal exists and design-system.md reserves rings for goal-relative values.
  - Health Monitor's "7d 59.6" pill is tiny and unexplained.
  - The Recovery and Last-night cards are each half-width and mostly empty.
- **Journal (confirms item 2)**
  - A selected day opens straight into an edit form; there's no read view of what was logged.
  - The form has its own date input, which can disagree with the calendar's selected day.
  - Native checkboxes and date picker.
  - The 1–5 rating has no meaning labels or faces.
  - Mood chips aren't grouped into pleasant/unpleasant until selected.
  - "Felt rating is required." shows in amber before the user has touched anything.
  - Two near-identical teal outlines mark "selected" and "today" on the calendar.
- **Sleep**
  - The selected night is numbers only, with no stage timeline (hypnogram).
  - Recent sessions is a text list of stage minutes (confirms item 7) where small stacked stage bars would read at a glance.
  - Same-day naps (11/23: 57 min and 335 min) aren't labeled as naps.
  - "Bedtime consistency 178.1 min stddev" is jargon with no good/bad context.
  - Sleep debt is shown as "936 min".
- **Vitals**
  - The page subtitle promises "vs. your personal baseline", but no baseline band is drawn.
  - Anomaly nights aren't marked on the line; only the whole card gets a red border.
  - The 5 cards leave an orphan in the 2-column grid.
- **Activity (confirms item 5)**
  - Every calendar cell carries a ±k number to read; the graded-intensity dots are too small to carry meaning on their own.
  - Workouts (selected day and the list) show only time + type: no duration, distance, or icon. Timestamps carry seconds.
  - The list isn't grouped by day.
- **Insights (confirms item 8)**
  - Ends in 10 identical "not enough data yet (n=3)" rows. These should collapse into one "3 of N entries — correlations unlock at N" progress element.
  - The overreaching banner states a conclusion without showing the load-vs-recovery trend behind it.
  - Says "12 day(s)".
- **Goals (confirms item 9)**
  - One goal card plus a native-select form, with no history, streaks, or edit/delete.
  - The Sleep goal lives in `metrics/config.yaml` and can't be set here, even though the Sleep page uses it.
  - Early in the day the ring reads as failure ("6%") with no "on pace" context.
- **Settings**
  - The token is <1 day from expiry. That warning appears only here; the sidebar footer still shows a green "Connected".

#### C. Functional / data bugs surfaced by the walkthrough

1. **[bug] Sleep "time in bed" equals "time asleep"** (409 vs 409 on 11/27) even though the same night reports 1 interruption and 5 min AWAKE. The FR-023 derivation from commit `71d50ba` needs checking.
2. **[bug] Sedentary minutes include sleep.** About 1,375 sedentary min/day (~23 h). This also makes the Insights "≥600 sedentary minutes" alert permanently on. FR-017's derivation should exclude sleep sessions.
3. **[bug] Today is judged as a failed day while it's still in progress.** At 1:30 AM the Activity calendar marks the 29th red "−7.5k" and Goals shows "6%". The current day needs an "in progress" state.
4. **[bug] Today and Vitals disagree on resting heart rate.** Today shows a green "in range" dot while Vitals flags "anomaly: 3 nights" for the same metric.
5. **[bug] Misleading "No sleep data synced yet."** It appears on Today when tonight simply hasn't happened yet and the last completed night is synced. It should show the latest completed night.
6. **[check] Night-date attribution.** The session with a 12:57 AM bedtime is labeled 11/27, and the 28th shows no sleep. Confirm whether nights are keyed by bedtime date or wake date, and use one rule everywhere.
7. **[risk] Lower-is-better goals.** Goals offers resting heart rate as a goal metric, but progress is `current / target`, which runs the wrong way for lower-is-better metrics.

**Status (2026-11-29):** C1–C7 are fixed in commit `ed821d7` (C6 is documented under FR-023: nights are keyed by wake date). The same commit fixes the re-walk's sidebar (now sticky), the ~15px layout shift (`scrollbar-gutter: stable`), and the recovery sub-score labels. Still open from C2: sedentary minutes now exclude sleep, but light activity outside active zones still counts as sedentary. That leaves typical days at ~950–1,000 min, so the ≥600 alert stays on. A real fix needs stepping minutes stored at sync, a backfill, and a recalibrated threshold. **Update 2026-11-29:** done. Per-minute steps are now stored in `steps_intervals`, and FR-017 uses a steps/HR/sleep per-minute rule (see FR-017). The threshold is now 800, and typical days come out at ~650–800 min.

8. **[bug, fixed in `5b1ca5c` (2026-11-29), found 2026-11-29 while building the design mockups] Sleep averages and sleep debt count an unsynced night as 0 minutes.** The 7-day average shows 5h 46m. That's exactly 2,424 min / 7, with the not-yet-synced night of Nov 28 counted as zero. The synced nights alone average about 7h. Sleep debt (15h 36m) is inflated the same way. Average and debt should skip nights with no session rather than treat them as no sleep, and the UI can say "6 of 7 nights synced". Check whether the recovery score's sleep input has the same problem. **Status:** fixed in commit `5b1ca5c`. Averages, debt and consistency now skip unsynced nights and use main sleep only (naps were also being counted as nights). New fields: `nights_counted_7d/28d` and `window_7d/28d`. The recovery sleep input had the nap problem too (a nap could become the "latest night"), and the same commit fixes it. Rule documented under FR-015. Live `/api/sleep?days=35` before: 7d avg 333.7 min / debt 1,024 min. After: 397.1 / 580, with 7 of 7 nights now that 11-28 has synced.
9. **[bug, open, small, reported 2026-11-29 by the C8 worker] Bedtime consistency doesn't handle midnight.** The bedtime/wake stddev compares clock times naively, so bedtimes of 23:30 and 00:30 look about 23 hours apart instead of 1 hour. No night in the current 7-day window crosses midnight in a way that triggers it, but an ordinary week easily will. Fix it with circular statistics, or by shifting times past noon by −24h before taking the stddev.

### Re-walk in the user's real Chrome window (1920×1057, DPR 1), 2026-11-29

The first walkthrough ran in a narrow (~1024px) browser pane. The user flagged that window size skews proportions, so every page was re-checked in the user's actual Chrome window. **Net result: the proportion problems are real, but at full size they come from content *stretching* to fill the space, not from cramping.** There's no max content width; the main column is ~1,600px on every page.

**Pane-size artifacts, now withdrawn:**
- Vitals card headers wrapping ("28d / 57.04" split across lines): fine at 1920.
- The calendar stacking above its detail panel: at 1920 they sit side by side as designed.
- Vitals charts looking empty: that was the ~1.5s draw animation, not missing data. (The replay-on-every-page-switch note still stands.)

**Confirmed or made worse at full size:**
- **Calendar cells are 140×140px squares that scale with width.** The calendar is 855px tall, its 5th row falls below the fold, and each cell is ~90% empty (12px date, 6px dot, 10px label). This is the main cause of "calendar looks off proportionally" (item 3). Fix direction: fixed-height cells (~64–80px) or a capped calendar width.
- **Detail panels stretch to the calendar's 855px height** (the grid row stretches both columns). Journal's form uses ~300px (~65% empty), Sleep's Selected Night ~100px (~85% empty), Activity's Selected Day ~65% empty. This is the root cause of item 6.
- **Wide, short charts:** the weekly charts on Journal/Sleep/Activity are 1,559×100px (≈15:1), so 7 points spread across ~1,200px and the curve flattens. Activity's 28-day trend charts are 481×100. Vitals (758×120) is the only page where the chart proportions work.
- **Eye travel in label→value rows.** On Today (Health Monitor) and Insights (week-vs-week, journal correlations), the label and its value are ~1,100–1,200px apart.
- **Stat cards hold one small number in a 523px-wide box** (Today, Sleep, Activity).
- **Activity's Workouts list is 2,742px tall,** with no limit, pagination, or day grouping.
- **Goals is ~85% empty space.** The "New goal" form spans the full width with its controls packed into the left ~300px.
- **[bug] Sidebar is `position: static`.** Scrolled 2,500px on Activity, the sidebar sits entirely off-screen (top −2,500). This is confirmed in real Chrome, so it isn't a pane artifact.
- **Layout shifts ~15px between pages.** Only scrolling pages show a scrollbar, so the cards and top-bar day strip jump sideways when switching pages. Vitals/Insights cards end at x=1888 vs 1873 elsewhere. Fix: `scrollbar-gutter: stable`.
- All functional bugs in section C reproduce identically here (e.g. Sleep "409 min vs. 409 asleep").

## ✅ DONE — Redesign build status and follow-ups (2026-11-30)

**Shipped (in `fitbit-port`):**
- `0930563`: foundation (Garden tokens, Auto/Light/Dark theme, react-router URLs, responsive shell, shared components).
- `afe1e82`: Today.
- `5c101df`: Sleep, Activity and the planner calendar.
- `8de5fa3`: Vitals and Insights.
- `1583ab0`: Goals and Settings.
- `4f75cf1`: the sidebar connection pill now warns when the Fitbit sign-in has expired (it used to show a green "Fitbit connected" while every sync failed).

Combined state verified by the orchestrator: 144 frontend tests, 152 backend tests, `tsc` and the production build all pass. Each page worker scanned its routes at 375/768/1280/1920/2560 in light and dark. **Final walk done 2026-11-30.** A Sonnet worker walked every page in the user's Chrome at 1920 and 375, in light and dark, using the shared `frontend/scripts/ui-check.js`. It found no contrast, text-size or chart failures. The polish pass fixed its findings in `763dc6b` (Goals phone overflow), `cbf47ee` (vitals axis label), `d960491` (dark headlines → `--fg`), `e5d6d0c` (Insights spacing), `5646eec` (Goals wide layout), `3dd3165` (calendar row fills the column) and `412f6bd` (tap targets). Settings' wide layout was judged already balanced and left as is. The orchestrator re-checked dark mode on Goals, Insights and Sleep: clean. **Redesign complete except Journal**, which is on hold (item 12).

**Resolved 2026-11-30:** the expired Google sign-in, which had stopped all syncing, was reconnected by the user. The next sync pulled 16 of 16 data types. The reconnect exposed a bug: the OAuth callback left the user on a raw JSON page at :8000. It's fixed in `7ac248f`: the callback redirects to Settings with the result and auto-syncs, and old failures no longer read as "expired". The underlying 7-day Testing-mode expiry is tracked as R2-18 in requirements-release-0.2.md.

**Follow-ups:**
1. **DONE (R2-11, `ce7c3bb`)** **Backend:** add `asleep_minutes` and `time_to_bed` to `/api/summary`'s sleep entry. Today currently fetches `/api/sleep` just for these.
2. **DONE (R2-12, `ce7c3bb`)** **Backend:** `/api/vitals` should return each vital's usual range (or z-threshold) and its "worse" direction. These are currently duplicated as constants in `frontend/src/lib/vitalStatus.ts`.
3. **DONE (R2-13, `ce7c3bb`)** **Backend:** `/api/insights` should return its thresholds (correlation minimum 14, sedentary-streak minimum 3, training-load lookback 14 days). These are currently duplicated in `frontend/src/components/insights/config.ts`.
4. **DONE (R2-15, R2-16; `fe13434`, `c746d21`, `38da1d4`, `d9beb12`)** **Backend + UI:** goals have no edit/delete, and the sleep goal still lives in `metrics/config.yaml` instead of the goals API. The UI says so honestly rather than faking it.
5. **DONE (R2-17; same commits)** **Product:** there's no active-zone-minutes goal, so the Activity zone chart makes no good/bad judgement.
6. **DONE (R2-07; `004498c`, `22971a6`, `8f35d7e`, `JournalForm` removed; 375px calendar tap targets in a follow-up commit)** **Journal redesign:** JournalForm's native checkboxes, rating buttons and date field are under 44px. Fix them as part of the Journal redesign once the requirement change arrives.
7. **DONE (R2-14, same commits)** Section C item 9 (bedtime consistency across midnight) is still open.

**Open after Release 0.2:** R2-18 only: the Google OAuth app is in Testing mode, so refresh tokens expire after about 7 days. **Decided:** stay in Testing mode for now (Personal mode documented); revisit during or after the deployment plan (see Open items).

## ✅ DONE in 0.7.0 (R7-02) — Background service: on/off switch (user request, 2026-12-06)

The background sync service (R3-05, `make service-install`) is opt-in and must stay optional. In normal use you start the app before chatting with the coach, and that run syncs on startup. The user wants a simple way to **turn the service on and off**, not just install it and uninstall it with `make`. A possible approach: a Settings → Sync toggle that runs `systemctl --user enable --now` / `disable --now`, with the service's state shown next to it. A `make service-on` / `service-off` pair is a cheaper first step.

- **Current state:** installed and **on** during local development of Release 0.4, so the coach always has fresh data. Turn it off with `make service-uninstall`.
- **Related:** the coach must not assume fresh data. `get_day` returns `last_synced` and the prompts say when data is stale (`92d6270`).
- **When:** decide whether it joins Release 0.4 (for example alongside phase 4, when the dashboard chat makes the app the main entry point) or a later housekeeping release.

## ✅ DONE (style A) — Sleep stage timeline (hypnogram) (user request, 2026-12-06)

Every night is already stored with its full stage timeline: segments with start, end and type (LIGHT, DEEP, REM, AWAKE; Google sends no separate "restless" stage). The dashboard only shows proportional totals (`StageBar`, not in time order). The user wants a Google Health-style timeline showing *when* each stage happened, in three places:

1. **Today → "Last night" card:** under the current range design (the bed → wake bar).
2. **Sleep page:** a new card above "Past seven nights".
3. **Sleep page → selected night:** above the "Sleep stages" section.

Style chosen from 2–3 clickable mockups on real data. Scheduled before phase 3.

**DONE (style A, "Stepped"; `5a00b63` API segments, `616e1f8` UI):** `SleepTimeline` on the Today card and the selected night, and a "Night by night" card above "The past seven nights" (click a row to select). Not yet checked in a browser at 375px or in dark mode.

## OPEN, later — Other AI providers for the coach (user idea, 2026-12-06)

Let the coach run on other providers, not only Claude. Two separate paths:

1. **Other chat apps over MCP.** The `fitbit-port` MCP server is plain MCP over stdio, so any app that can start a local MCP server can already use the coach tools, prompts and resources. Work: document and test per app (Gemini CLI, for example). Apps that only accept remote MCP servers would need an HTTP transport plus authentication, since the server would then be reachable over the network: a security design step, not just a config change.
2. **The dashboard chat on another model via its API** (OpenAI, Gemini, …). `coach_tools` has no provider-specific code (FR-029), and phase 4 puts the chat engine behind a small interface (Q6). A second engine would map the same tools to that provider's function calling and use the user's API key, billed by that provider. Needs: a Settings choice of provider and model, key storage like the Google token (encrypted), and the same turn cap and usage log.

**Privacy note:** each provider receives the same compact summaries the coach sends to Anthropic today. The choice should say so.

## ✅ DONE (a9d047c) — Goals: time goals in hours and minutes (user request, 2026-12-07)

The Goals page asks for time targets in raw minutes (the sleep goal shows "450"). Nobody thinks in minutes like that.

1. **Hours + minutes input for every time-based goal.** Sleep: pick e.g. **7 h 30 min**, not 450. Use the same picker everywhere a goal is a duration (sleep, active zone minutes, any future time goal). Store minutes as now; only the input and display change. Show values as "7h 30m", as the rest of the app does.
2. **Active zone minutes: show a per-day view too.** The weekly goal (150 min by default) should also read as a daily equivalent ("about 21 min a day"), and/or allow choosing a per-day target. To decide when scheduling: either a display-only daily equivalent, or a real per-day/per-week choice.

Not scheduled yet; small (one Sonnet session). Candidate to slot in alongside phase 6 or as a 0.5.x polish.

**DONE (`a9d047c`):** shared `DurationTarget` (hours + minutes fields) for add and edit, "7h 30m" display on cards, history and weekly progress, and a per week / per day switch for active zone minutes (per day stores daily x 7, with the other unit shown live and a daily equivalent on the card). Not yet checked in a browser at 375px or in dark mode.

## ✅ DONE in 0.7.0 (R7-01) — Goals: reorder goals (user request, 2026-12-07)

Let the user move goals up and down on the Goals page (e.g. small up/down buttons on each card, keyboard-accessible; drag-and-drop optional). The order is saved (a `position` column on goals) and used wherever goals are listed (Goals page, Today, the coach's `get_goals`). Small; not scheduled yet.

## ✅ FIXED 2026-12-08 — CI failure after the security fix (2026-12-07)

The push of `218edc0` (cross-site write guard, Takeout demo gate, scan off the event loop) failed the **backend pytest** job on GitHub CI, although `make check` passed locally (503 tests). Not yet investigated (out of time). Start by reading the failing test in the Actions log; likely suspects are an environment difference in CI (e.g. `SYNC_ENABLED`/settings defaults, a test relying on local state, or test order with the new `test_cross_site_guard.py` / Takeout demo-mode test patching `settings`).

**Fixed:** `test_cross_site_guard.py::test_reads_are_not_affected` read the database without `tmp_db`. Locally it silently read the real `fitbit.db` (so it passed); on CI there is no database, so it failed. The tests now use `tmp_db`, and an autouse fixture in `conftest.py` points every test at a throwaway database so no test can reach the real one. Reproduced and verified in a clean clone with `TZ=UTC` and an empty environment.

## ✅ DONE in 0.8.0 (R8-08) — Backups: choose where they are saved (user request, 2026-12-09)

Let the user pick the backup folder in Settings → Backups. The default stays `~/.local/share/fitbit-port/backups/`. Today it can only be changed with `BACKUP_DIR` in `backend/.env`.
- **Scope:** the setting covers nightly backups and the kept-forever `fitbit-before-freeing-*` backups. Ideally the kept-forever ones get their own choice (e.g. a USB drive), with nightly backups as the fallback.
- **Checks before saving a folder:** the folder exists and can be written to (a test write). It isn't inside the repo or a synced cloud folder, because backups hold the encrypted Google sign-in.
- **Drive not plugged in:** if the chosen folder is missing at backup time, fall back to the default and say so in Settings. Never skip a backup silently.
- **Moving existing backups:** offer to move them to the new folder, or leave them where they are (the app should still list both).
- **Open question:** a typed path vs a folder picker. The app runs in a browser, so a native picker needs a backend helper (e.g. `zenity`/`kdialog` on Linux).

## ✅ DONE in 0.8.0 (R8-09) — Backups: bring minute detail back from a kept-forever backup (idea, 2026-12-09)

Copy only the minute-level rows out of a `fitbit-before-freeing-*` backup into the current database (a merge, not a whole-database restore), then lower `minute_detail_cutoff`. Journal, goals and notes added since the backup are kept. Not scheduled.

## ✅ DONE in 0.10.0 (chat bubbles and streamed-text fix in 0.10.1) — Motion pass (option C · Guided, 2026-12-10)

Spec: [requirements-motion.md](requirements/requirements-motion.md) (approved with all recommended decisions). Mockup: `design/mockups/motion/` (git-ignored, real data). Formerly R8-06. It also fixes the chart-replay item above. Release not assigned yet; 0.9.0 is out, so nothing blocks it.
- **Core (RM-01 to RM-06):**
  - One `lib/motion.ts` holds the timings and helpers.
  - Main card enters first, then up to 6 more, 70 ms apart, only the first time a page opens after each app load.
  - Numbers, rings, bars and charts fill in once.
  - The coach sheet slides in (the docked panel stays instant), with typing dots while it really waits and words fading in.
  - Confirmation cards and toasts ease in, and anything with Undo shows a timer bar.
- **Extras (RM-07a–f):**
  - The day panel crossfades on calendar picks.
  - Numbers count from old to new after a sync.
  - A check mark draws in when a goal is met.
  - Skeletons replace "Loading…" text.
  - Modals fade in.
  - The "Ask about this" card gets a brief outline.
- **Rules:**
  - Follows the OS reduced-motion setting; no in-app setting.
  - No animation library.
  - No bounce or looping motion.
  - Layout shift < 0.01; each page settles within 1 s.
- **Build plan:**
  1. RM-01 and the Today page in the main session, as the reference.
  2. Sonnet workers wire the other pages, each owning its own files.
  3. UI check, with the new layout-shift measurement.

## ✅ DONE in 0.8.2 (older days only; steps still open, see Open items) — Sync: per-minute summaries from Google for the first sync (finding, 2026-12-10)

Google's API offers `POST v4/users/me/dataTypes/{type}/dataPoints:rollUp` with a `range` and a `windowSize` (e.g. `"60s"`, minimum 1 s). It returns `rollupDataPoints[]` and supports `pageSize` up to 10,000 and `dataSourceFamily`. It was tested read-only on 2026-12-10: a 1-hour window at 60 s returned 31 buckets, so minutes with no data seem to be left out.
- **Heart rate:** each bucket has `heartRate.beatsPerMinuteAvg`, `beatsPerMinuteMin` and `beatsPerMinuteMax`. That matches `heart_rate_minutes` and needs about 12 times fewer rows than the raw readings (one about every 5 s).
- **Steps:** each bucket has `steps.countSum`.
- **Limits:** at most 14 days per call for heart rate, total calories and zone types; 90 days for the others.
- **Not checked yet:** whether phone and Fitbit step sources are merged in the buckets. The app keeps them apart for sitting time; try `dataSourceFamily`.
- **Idea:** use per-minute summaries for the first sync and for older backfills, and keep raw readings for the recent few-hours sync. The extra fields `sum_bpm`, `first_s` and `last_s` would need a rule for summary rows.
- Source: https://developers.google.com/health/reference/rest/v4/users.dataTypes.dataPoints/rollUp. Not scheduled.

## ✅ DONE in 0.9.0 — Settings: one column on big screens (user request, 2026-12-10)

On wide screens Settings uses two columns. With so much text, that feels confusing and overwhelming. The text itself is fine; the two-column layout is the problem.
- Use a single column at every width, like the phone layout.
- The inside of each card may need a new layout to suit the wider column, e.g. the label and help text on one side and the controls on the other. Check every card: connection, appearance, backups, sync/History, Takeout, coach and service.
- **Clickable mockups first:** 2–3 options on real data, compared at 1512 and 1920 (see the design-choices practice). Not scheduled.

## ✅ DONE in 0.9.0 — Today: Coach notes as a wide two-part panel (user request, 2026-12-10)

On Today, the left and right columns drift apart in height, starting from the Coach notes card: long notes make the right column much taller than Recovery and Steps.
- Make Coach notes a full-width panel split into two parts, like Health monitor. Ideas:
  - Things to try (and goals) on one side, the latest observation on the other.
  - Notes on top with goals below.
  - Any other layout that keeps the columns even.
- **Clickable mockups first:** 2–3 options on real data at 1512 and 1920, plus 375. Not scheduled.

## ✅ DONE in 0.9.0 (UI bugs; tuning as RH-06 option A) — Insights: "What moves your HRV" panel, UI bugs and noisy findings (user review, 2026-12-10, on release-0.9)

UI bugs, seen at about 1700 px wide:
- **Tooltip overflows:** the strength "i" tooltip ("Strength of the pattern: r = 0.18 over 81 nights…") runs past the card's right edge. Keep it inside the card or viewport, and wrap the text.
- **Panel not filled:** the rows and the journal progress bars stop at about 2/3 of the card width, leaving an empty strip on the right. Let rows fill the card, or rebalance the text and strength columns.

Tuning (look into later):
- The panel shows a lot of noise: most rows are "weak", with |r| around 0.0–0.2, and some say "about the same". Consider hiding or collapsing weak findings, a minimum effect size or |r| threshold, showing only the top few, or a "show weak patterns" toggle.
- The journal factors (caffeine, alcohol, late meal, stress at 0 of 5 nights) take up a lot of space. Maybe collapse them into one line.
- Owned by the 0.9 HRV work (RH-04). The UI bugs are planned for 0.9, on `release-0.9`. The tuning stays later.

## ✅ DONE in 0.9.0 — Charts: hover tooltips on every graph (user request, 2026-12-10)

On Today, hovering a bar or data point shows its value in a tooltip. Most graphs on the other pages (Sleep, Vitals, Activity, Insights, Goals and others) don't.
- Give every chart the same hover tooltip as Today, using the same component and style: the value with its unit and the date or time.
- Make it reachable by keyboard focus and by tap on touch screens.
- Start by listing every chart and whether it has a tooltip, then reuse Today's tooltip setup.
- Check at 375, 1512 and 1920, light and dark. Not scheduled.

## ✅ DONE in 0.9.0 — Release 0.9 UI/UX fixes (user decision, 2026-12-10)

There is no 0.8.3. These UI/UX fixes join Release 0.9. In the implementation plan they come **first**, before the 0.9 HRV features:
1. Settings: one column on big screens (mockups first).
2. Today: Coach notes as a wide two-part panel (mockups first).
3. Charts: hover tooltips on every graph.
4. Insights "What moves your HRV": tooltip overflow and the unfilled right strip.

Then come the 0.9 HRV features (RH-01..RH-05, already built on `release-0.9`). Build on `release-0.9`. Next step: add these as a UI/UX section at the top of the 0.9 requirements (`docs/requirements/requirements-hrv.md`), then mockups, then build. The HRV "noise" tuning stays a later item.

### ✅ DONE in v0.9.0 — Insights "What moves your HRV": two follow-ups (user review, 2026-12-10) (1f555f4 tooltip wraps; a5fa4ee RH-06 option A, chance findings folded)

1. **Tooltip text still runs past the card (bug).** At the user's ~2000 px window, the "i" tooltip on a finding ("Strength of the pattern: r = −0.11 over 69 nights…") spills out of its box, past the card edge. Cause (found 2026-12-10): the tooltip box is capped and placed inside the card (UX-04 works), but its row in `components/insights/Correlations.tsx` has `whitespace-nowrap`, which the tooltip inherits, so the text doesn't wrap and overflows the box. Fix: the tooltip sets its own `whitespace-normal` (in `components/InfoTip.tsx`, so every InfoTip is safe), and the test checks the text, not only the box, stays in the card.
2. **Too many weak correlations (tuning).** Most findings are |r| 0–0.2 ("weak", or "about the same"), which reads as noise. Options: hide findings below a strength or effect-size threshold, show only the top few, or collapse the weak ones under "N weak patterns hidden". Keep the minimum-per-side rule and the no-cause wording. Needs a short requirements note and the user's pick before building.

## ✅ DONE in 0.9.1 — Sleep: the Sleep page counts time in bed, the coach counts time asleep (user decision, 2026-12-10)

The same night can show different hours on the Sleep page and in the coach.
- **Sleep page uses `duration_minutes` (time in bed):** 7-day and 28-day averages (`SleepStats`), the goal bar and goal comparison, the week chart (`WeekChart`), Recent sessions, the calendar, and the `sleepHeadline` / `avg_duration_minutes_*` fields from `/api/sleep`.
- **Only some parts use time asleep:** the selected-night detail (`NightDetail`, which shows both) and "Night by night".
- **Coach uses `asleep_minutes`:** `backend/app/coach_tools/reads.py`.
- **Workaround so far:** 5be4d35 tells page notes not to dispute the page's figures. It hides the gap without fixing it.
- **Decision needed first:** which figure the Sleep page's averages and the sleep goal use. The recommendation is time asleep everywhere, with time in bed shown as a second figure where it helps. Check that the recovery score's sleep input, sleep debt and Today's "Last night" agree with whatever is chosen.
