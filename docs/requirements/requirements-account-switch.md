# FitBit Port — Requirements: one account per database (disconnect, wipe data, account check)

_Status: **APPROVED 2026-12-13** as recommended (D-01–D-09, RA-01–RA-10). Ships in **0.12.0**; building on `release-0.12` (2026-12-13). **Update 2026-12-13 (user):** 0.12.0 also gets in-app backup restore (backlog item 11) and a new Takeout importer (backlog item 10), each with its own requirements doc. That overrides D-09's "Restore stays in the backlog"; RA-10 becomes a requirement of the importer's doc ([requirements-takeout-import.md](requirements-takeout-import.md), whose D-T2 adds a shared-ID check), and restore is specified in [requirements-backup-restore.md](requirements-backup-restore.md). The wipe's pause is built as the shared maintenance pause (RB-01) that restore and the importer reuse. · Raised in the 0.11.1 session: there's no way to wipe the data or disconnect, and nothing stops a second Google account from syncing into the first one's data._

## The problem today

- Settings → Connection has only **Reconnect**. There's no Disconnect, no Wipe data and no Restore.
- After sign-in, `/auth/callback` calls Google's account check (`/v4/users/me/identity`) only to confirm the account is linked. It **throws the answer away**, so the app never knows *which* account it holds. It also saves the new token **before** the check.
- If a different Google account signs in, the new token replaces the old one with no warning. Every sync write is an upsert (`ON CONFLICT … DO UPDATE`), and the per-type sync markers and History cursor carry on from the first account's position. The result is one timeline that is account one's up to the switch and account two's after it. Any days both accounts have show account two's figures, and account two's older history is never fetched.
- Every long-term feature reads that mixed series: sleep score "against your usual", recovery normal, HRV normal range and Insights, the history charts and the coach. To them it looks like one person whose health suddenly changed.
- Backups don't record whose data they hold either, so **Bring back minute detail** would merge minute rows from another person's backup.

## What we're building

FitBit Port stays **single-user: one Google account per database**. No profiles and no switching between people.

If a different account signs in, the app **refuses** it: it doesn't save the new sign-in and keeps the current data and connection unchanged. It then explains why and points you to **Wipe data**. Wiping is always something you do yourself, from its own card. The reconnect flow never wipes anything.

To switch accounts on purpose: **Wipe data** (backup first) → **Connect** with the new account → the first sync fetches the new account's history from the look-back window, like a fresh install.

## Decisions

- **D-01 — What identifies the account.** _Recommended:_ both IDs that `users.getIdentity` (`GET /v4/users/me/identity`) returns. Checked on the real account on 2026-12-13: the reply has `name`, `legacyUserId` (6 characters) and `healthUserId` (19 digits).
  - `healthUserId` is the account ID per Google's migration guide. It's saved as `account_health_user_id` and used for the sign-in check and for backups.
  - `legacyUserId` is the old Fitbit user ID, and it's the only ID a Takeout export carries (RA-10). It's saved as `account_legacy_user_id` when present. An account created after the move to Google Health may not have one.

  The build confirms both stay the same across reconnects. Nothing else from the reply is stored (no name or email).
- **D-02 — Order of the sign-in steps.** _Recommended:_ exchange the code → account check → compare → **only then** save the token. Today the token is saved first. A refused or failed check must leave the stored token exactly as it was.
- **D-03 — Existing installs (no account saved yet).** _Recommended:_ the first successful sign-in after this ships **adopts** its account as the owner, the same as a fresh install. This assumes the owner does that first reconnect, which is true for a personal app. _Alternative:_ ask "Is this the account this data came from?" once. That adds a dialog for a case that won't come up here.
- **D-04 — A different account signs in.** _Recommended:_
  - The new tokens aren't saved, and the app revokes them at Google straight away, so the stray grant doesn't stay on that account.
  - The current token, data and saved account stay unchanged, so syncing continues for the original account (until its token expires as usual).
  - Back on Settings, an error message: "That's a different Google account from the one this data belongs to. FitBit Port keeps one account's data. To switch, wipe the data first (a backup is made), then connect the new account." It has a **Go to Wipe data** button that scrolls to and highlights that card.
  - The log notes "sign-in refused: different account" without either ID.
- **D-05 — Disconnect.** _Recommended:_ a **Disconnect** button on the Connection card, with a confirm. It revokes the token at Google (best effort: if Google can't be reached, the local token is still deleted and a note says so), deletes the stored token, and stops scheduled syncs. **All data and the saved account stay.** Connecting again later goes through the same check. If a different account tries, it's refused (D-04). Disconnecting is never a way around the check.
- **D-06 — Wipe data: what it clears.** _Recommended:_ everything that belongs to the person, leaving the app as on first install:
  - all health tables (daily summary, sleep, heart rate, HRV samples, steps, distance, energy, AZM, vitals, workouts, baselines, derived and nightly tables);
  - goals, journal (with tags and factors), coach notes, page notes, chat conversations, messages, actions and chat usage;
  - sync state, History cursors and one-off repair flags, so the next account is fetched from scratch;
  - the **health profile** (it describes the person);
  - the token (revoked as in D-05) and the saved account.

  **Kept:** app preferences (theme and its schedule, look-back, backup folder and schedule, coach settings, sync on/off), the backup files and the log files. _Alternative:_ also keep goals, if you'd rather reuse them; but goals are personal, so the recommendation wipes them.
- **D-07 — Wipe data: safety.** _Recommended:_ a **Wipe data** card in Settings (last, after Backups, in a quiet "danger" style). The dialog lists what goes and what stays, and asks you to type `WIPE` to confirm.
  - A **backup always runs first**, named `fitbit-before-wipe-<time>.db.gz`, and is never pruned automatically. If the backup fails, nothing is wiped.
  - Sync, History fetch and the coach's warm session are stopped for the wipe. The wipe runs in one transaction, followed by `VACUUM` so the file actually shrinks.
  - After the wipe, Settings shows the first-run state with **Connect**, and other pages show their empty states.
  - Turned off in demo mode.
- **D-08 — Backups know their account.** _Recommended:_ each new backup carries `account_health_user_id`, since it copies `app_settings`. **Bring back minute detail** refuses a backup whose account differs from the current one. A backup with no account (made before this ships) gets a warning instead of a refusal, because it's almost certainly yours. If no account is saved at all (after a wipe), bring-back is refused: there's nothing to merge into.
- **D-09 — Restore from backup, and which release.** _Recommended:_ **Restore stays in the backlog**, not in this doc. Without profiles, switching back is rare, and restoring by hand works (stop the service, copy the file). This doc only makes sure the wipe backup is kept and labelled. Release: **0.12.0**. 0.11.1 is built and checked, and this needs its own UI check. _Alternative:_ add it to 0.11.1 before release.

## Requirements

- **RA-01 (backend) — Account check on sign-in.** `/auth/callback` follows D-02. It reads `healthUserId` and compares it with `account_health_user_id`: none saved → save it and the token (D-03); same → save the token; different → revoke the new tokens and redirect with `auth_error=different_account` (D-04). An account check that fails, or a reply with no `healthUserId`, saves nothing and keeps today's `identity_check_failed` message.
- **RA-02 (backend) — Revoke helper.** `oauth.revoke_token(token)` calls Google's revoke endpoint. It's used by D-04, D-05 and D-06, and never raises (it returns whether it worked).
- **RA-03 (backend) — Disconnect.** `POST /auth/disconnect` (D-05). `/auth/status` keeps returning `connected: false` afterwards, plus `account_known: true|false` so the card can say whether data is waiting for its account.
- **RA-04 (backend) — Wipe.** `POST /data/wipe` with body `{"confirm": "WIPE"}` (D-06, D-07). The list of tables to clear is **one list in code, checked by a test against the schema**: a new table must be classed as "person" or "app", or the test fails, so no future table is quietly skipped. The response gives the backup file name. 409 in demo mode.
- **RA-05 (backend) — Bring-back check.** `retention.bring_back` compares accounts as in D-08.
- **RA-06 (frontend) — Connection card.** Adds a Disconnect button with a confirm, the `different_account` message with the **Go to Wipe data** button, and a first-run state after a wipe.
- **RA-07 (frontend) — Wipe data card and dialog.** D-07. It uses the shared Modal and lists what goes and what stays. The confirm button stays disabled until `WIPE` is typed. Afterwards it shows the backup's name, and stats and caches refresh so no page shows old data.
- **RA-08 (tests).**
  - Callback: same account, new account, different account (stored token unchanged, revoke called), failed check (nothing saved), missing field.
  - Disconnect keeps the data and the saved account.
  - Wipe: backup first, no wipe if the backup fails, every "person" table empty and every "app" setting kept, the schema-classification test, wrong confirm text refused, demo refused.
  - Bring-back with a matching, different or missing account.
  - Frontend: the message, the button scroll, and the confirm gating.

  Generic fixture IDs only. Tests never touch `backend/data/fitbit.db`.
- **RA-10 (rule for any future importer; no code now).** The Takeout importer was removed in 0.11.1, and the old one never checked whose export it was. Any importer added later (backlog item 1) must check the export's account before writing anything:
  1. **ID check.** The current Google Health export has `Takeout/Google Health/User Profile_GoogleData/user_profile.csv`. Its `encoded_fitbit_id` equals the API's `legacyUserId`; checked on the real export and account on 2026-12-13. The export has no `healthUserId`, and its `fitbit_id` (9 digits) matches neither API ID. If `encoded_fitbit_id` equals `account_legacy_user_id`, import. If it differs, refuse with the same message as D-04, pointing to Wipe data.
  2. **Data check, when there's no ID to compare.** That's when the export has no profile file or the account has no `legacyUserId`. Compare the days both the export and the database hold: daily step totals and main-sleep start times. If most agree, import. If they don't, refuse.
  3. **Nothing to compare.** That's when the database is empty after a wipe, or the export covers only older dates. Ask once: "Is this export from the account connected now?" When the database is empty, a confirmed import adopts nothing: the account is still set by the next sign-in, which then has to match `encoded_fitbit_id` through `legacyUserId`.

  Only the ID is read from `user_profile.csv`. The importer ignores and never stores the name, email, birthday or other profile fields.
- **RA-09 (docs).** README and Settings section, the OAuth guide (account check), backlog entry for Restore, CHANGELOG.

## Checks

- [ ] `make check` passes.
- [ ] On a **copy** of the real database: wipe → backup file exists and restores to an identical row count; every person table is empty; preferences kept.
- [ ] Real sign-in once with the owner's account: `healthUserId` is saved and unchanged on a second reconnect. (Testing a different account needs a second Google account linked in Google Health. If none is available, the refusal is covered by tests only. Say so in the build log.)
- [ ] UI check (`ui-check.js`) on Settings at 375, 1512 and 1920, light and dark: Connection card states, the different-account message, the Wipe dialog.

## Out of scope

- Several accounts or profiles in one install.
- Restore from backup inside the app: in 0.12.0, but specified in its own doc (backlog item 11).
- Exporting data before a wipe in any other form than the usual backup.

## Build log

- **2026-12-13, built on `release-0.12`** (f83a001 backend, dd52f60 frontend, then review fixes). D-01–D-08 and RA-01–RA-08 as recommended. The maintenance pause (RB-01) is `app/maintenance.py`: `async with maintenance.paused(reason)` holds the sync lock, stops the History fetch, waits for the write locks and closes the warm coach. A middleware answers non-GET requests with 503 "Busy" while it runs. The wipe lists are `wipe.PERSON_TABLES` (26 tables), `APP_TABLES` (`app_settings`) and `PERSON_SETTING_KEYS`; a test checks that every schema table is classed.
- **Review change:** D-08 said bring-back is refused when no account is saved. That would have blocked existing installs until their first reconnect. Now it's refused only with no account **and** no data (fresh or wiped). Existing data without a saved account merges with a warning.
- **Checks:** `make check` passes (826 backend, 591 frontend tests, tsc, build). UI check on Settings at 375, 1512 and 1920, light and dark, on demo data: no overflow, no contrast failures; the only flags are two older input labels under 44 px. The real sign-in check (account saved, unchanged on a second reconnect) waits for your next reconnect. No second Google account is available, so the refusal is covered by tests only.
