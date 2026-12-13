# FitBit Port — Requirements: restore a backup from Settings

_Status: **APPROVED 2026-12-13** as recommended (D-B1–D-B9, RB-01–RB-08). Building on `release-0.12`. Ships in **0.12.0** with the account switch ([requirements-account-switch.md](requirements-account-switch.md)) and the new Takeout importer ([requirements-takeout-import.md](requirements-takeout-import.md)). Backlog item 11._

## The problem today

- A restore can only be done by hand ([backup-restore.md](../guides/backup-restore.md)): stop the service, gunzip the backup over `backend/data/fitbit.db`, delete the `-wal`/`-shm` files, and start again. That's easy to get wrong, and nothing checks first that the file is a sound FitBit Port backup.
- 0.12.0 makes this more pressing. **Wipe data** always makes a `fitbit-before-wipe-…` backup, and the only way back from a wipe is a restore.
- Most of the pieces already exist:
  - `app.backup` makes backups (`run_backup`) and lists them (`list_backups`, `list_kept_backups`).
  - `api/backup.py` already builds a list of backups you can choose from (`_restorable_backups`, used by **Bring back minute detail**), and has a native file picker (`pick-file`).
  - `retention.bring_back` already unpacks a backup to a temp file and checks it: `_unpack` and `_check_backup_file` (integrity check, core tables).
  - Database connections are opened per request (`db_session.get_connection`), so nothing holds the file open for long. Schema changes only add columns or tables (`init_db` → `_migrate`), so an older backup is upgraded the first time it's opened.

## What we're building

A **Restore…** button on the Backups card. You pick a backup from the list (or choose a file), the app checks it and shows what will change, and one click swaps it in. A safety backup of the current database is always made first, so a restore can itself be undone by restoring that safety backup.

A restore **replaces the whole database**, as the manual steps do. Merging a backup into the current data is not part of this (D-B9).

## Decisions

- **D-B1 — What can be restored.** _Recommended:_ any FitBit Port backup, `.db.gz` or an old uncompressed `.db`:
  - every file in the backup folder, newest first: nightly backups and the kept-forever ones (`before-freeing`, `before-wipe`, `before-restore`, `before-import`), each with its kind, date and size;
  - or any file chosen with **Choose file…**, through the existing native picker (a backup copied to a USB stick, for example).

  If the file is a Takeout export (a `.zip`, or a folder with `Takeout/`), say so and point to **Import from Google Takeout** on the History card instead of showing "not a backup".
- **D-B2 — Two steps: check, then restore.** _Recommended:_
  - **Check** unpacks the backup to a temp file in the backup folder (disk space checked first, as bring-back does) and runs the checks in D-B3 and D-B4. Nothing is changed.
  - The dialog then shows a summary: when the backup was taken, the range of days it holds, and **what you'd lose**, meaning rows in the current database newer than the backup. That's counted for journal entries, goals, coach notes, page notes and chat conversations, plus "health data after <date> (the next sync fetches it again where Google still has it)".
  - **Restore** is a plain confirm button. Typing a word, as Wipe does, isn't needed, because the safety backup makes this reversible.

  _Alternative:_ one step with a generic warning. Simpler, but you wouldn't see what a restore costs before you do it.
- **D-B3 — Checks on the file.** _Recommended:_ refuse, and change nothing, when:
  - the file can't be unpacked;
  - `PRAGMA integrity_check` isn't `ok`;
  - the core tables (`daily_summary`, `app_settings`) are missing;
  - the backup has tables this version doesn't know. That means a newer FitBit Port made it. The test counts only tables that are neither in `SCHEMA` nor on the list of dropped tables (for example the three Takeout tables dropped in 0.11.1).

  A backup made by an older version is fine: after the swap, `init_db()` adds what's missing, exactly as at start-up.
- **D-B4 — Account check.** This extends D-08 of the account-switch doc, using `account_health_user_id` in each database's `app_settings`. _Recommended:_

  | Current database | Backup | Result |
  |---|---|---|
  | has an account | same account | restore |
  | has an account | different account | **refuse**: "This backup belongs to a different Google account. FitBit Port keeps one account's data. Wipe data first (a backup is made), then restore." Has a **Go to Wipe data** button. |
  | has an account | no account (made before 0.12.0) | **warn**: "This backup was made before FitBit Port recorded whose data it is." Restore on confirm. |
  | no account (fresh install or after a wipe) | any | restore |

  So switching back to account A while account B is connected goes **Wipe data → Restore A's backup**, the same "wipe first" rule as signing in.
- **D-B5 — Who stays connected.** _Recommended:_ a restore never changes who is connected.
  - **An account is saved now:** the current `tokens` row and `account_*` settings are copied into the restored database, replacing the backup's. The current sign-in is the freshest one and known to work. The backup's may be months old or revoked.
  - **No account is saved now** (after a wipe): the backup's token and account come with it. If that token can't be decrypted (the backup came from another machine with a different `TOKEN_ENCRYPTION_KEY`) or can't be refreshed, the Connection card shows **Reconnect**. That sign-in must match the restored account (RA-01).
- **D-B6 — Which settings come from the backup.** _Recommended:_ everything in the backup comes back (data, goals, journal, coach notes, chats, preferences, sync markers, minute-detail cutoff), **except settings that describe this machine**. Those are kept from the current database:
  - the backup folder and backup schedule, so later backups don't silently go to a folder from another time or machine;
  - sync on/off;
  - the token and account (D-B5).

  The list is **one list in code**, next to the wipe's "app" list (RA-04 of the account-switch doc), so both are kept in step.
- **D-B7 — Safety during the swap.** _Recommended:_
  - The **safety backup** `fitbit-before-restore-<time>.db.gz` is always made first and is never pruned (it's added to the kept-forever pattern). If it fails, nothing is restored.
  - Uses the **shared maintenance pause** (RB-01): scheduled sync, History fetch and the coach's warm session are stopped, running writes are waited for, and new writes are held off with "Busy: restoring a backup".
  - **The swap itself:**
    1. Prepare the restored copy next to the live file (same folder, so the final rename is atomic), with D-B5 and D-B6 already applied to it.
    2. Checkpoint the live database's WAL.
    3. `os.replace` the copy over `fitbit.db`, and remove any stale `-wal`/`-shm` files.
    4. Run `init_db()` and an integrity check on the live file.

    If any step after the rename fails, the safety backup is put back the same way, and the error is shown.
  - The pause ends, and one normal sync starts if a token works. It fetches from the backup's sync markers to now, the same as after a manual restore.
  - Turned off in demo mode.
- **D-B8 — After the restore.** _Recommended:_ a done message: "Restored the backup from <date>. Safety backup: <name>", with **Show in folder**. The frontend then reloads the page, so every page and cache reads the restored data rather than patching caches one by one. The log notes "restored backup <file name>" and the safety backup's name, with no IDs.
- **D-B9 — Merge (add a backup's journal, goals and coach notes without replacing anything).** _Recommended:_ **not in 0.12.0**; it stays in the backlog as item 11's "possible extra". A merge needs per-table rules for clashes (two goals for the same metric, edited journal entries), and the whole-database restore covers the real cases: undoing a wipe, or going back after a mistake. _Alternative:_ add it now. It would roughly double the size of this feature.

## Requirements

- **RB-01 (backend) — Shared maintenance pause.** `app/maintenance.py`: one context manager used by Wipe (RA-04), Restore and the Takeout import (RT-05).
  - It stops the scheduler's sync and History fetch, waits for `worker._WRITE_LOCK` and `retention._LOCK`, and closes the warm coach session.
  - It sets a flag that write endpoints check, so they return 503 with a "busy" message.
  - On exit, everything resumes, even after an error.
  - Built once with the account switch and reused here.
- **RB-02 (backend) — `app/restore.py`.**
  - `inspect(path) -> dict` does D-B2's check step. It returns `ok`, the reason it's refused or the warning, `taken_at`, the day range, and the "would lose" counts. It reuses `retention._unpack` and `_check_backup_file`, moved to a small shared module both can import.
  - `restore(path, accept_warning: bool) -> dict` does D-B4 to D-B7 and returns the safety backup's path.
  - Both raise one error type with a message for the user. Any failure leaves the live database byte-for-byte as it was, or put back from the safety backup.
- **RB-03 (backend) — API.**
  - `GET /api/backup/restorable` lists the backups for D-B1. It extends `_restorable_backups` with the kind.
  - `POST /api/backup/restore/check {path}` → `inspect`.
  - `POST /api/backup/restore {path, accept_warning}` → `restore`.
  - `POST /api/backup/restore/pick-file` reuses the existing picker.
  - All three POSTs return 409 in demo mode and fall under the cross-site guard.
- **RB-04 (backend) — Kept-forever names.** `_KEPT_RE` and the kept list cover `before-freeing`, `before-wipe`, `before-restore` and `before-import`. Pruning still never matches any of them (test).
- **RB-05 (frontend) — Restore dialog.** On the Backups card, a **Restore…** button opens the shared Modal:
  1. pick a backup (list, or Choose file);
  2. Check, with a progress state;
  3. the summary from D-B2, or the refusal or warning from D-B4 (with **Go to Wipe data** where it applies);
  4. **Restore**, with a progress state;
  5. done message, then a page reload (D-B8).

  The Restore button stays disabled until the check passes, and until the warning is ticked when there is one.
- **RB-06 (tests).**
  - Restore round trip on a temp database: every table's rows equal the backup's, and D-B6's machine settings and D-B5's token are kept from before.
  - Refusals: damaged file, not a backup, a newer version's backup, different account. Each leaves the live file unchanged (compare hashes).
  - Warning path: backup with no account, needs `accept_warning`.
  - After-wipe path: the backup's token and account come along.
  - Safety backup fails → nothing restored. Failure after the rename → safety backup put back.
  - An older-version backup (missing a column) gets upgraded by `init_db`.
  - Writes during the pause get 503.
  - Demo refused.
  - Frontend: button gating, refusal message, warning tick-box.

  All tests use temp databases and invented IDs. They never touch `backend/data/fitbit.db`.
- **RB-07 (docs).**
  - [backup-restore.md](../guides/backup-restore.md) leads with the Settings restore and keeps the manual steps as the fallback (when the app won't start).
  - README Settings section.
  - CHANGELOG.
  - Mark backlog item 11 done, leaving the merge as open.
- **RB-08 (logging).** Restore start, refusal reason (no IDs), success, and roll-back go to the app log through the existing logger.

## Checks

- [x] `make check` passes.
- [x] On a **copy** of the real database (`DB_PATH` pointed at the copy, service off):
  - [x] restore last night's backup: row counts equal the backup's, and the backup folder setting and token are unchanged;
  - [x] restore the safety backup: back to the starting row counts;
  - [x] after a wipe on the copy, restore the `before-wipe` backup: everything back (the Connection part waits for a saved account, see the build log).
- [ ] UI check (`ui-check.js`) on Settings at 375, 1512 and 1920, light and dark: restore dialog in each state (list, summary, refusal, warning, done).

## Out of scope

- Merging a backup into the current data (D-B9; stays in the backlog).
- Restoring part of a backup (one table or a date range). **Bring back minute detail** stays the one partial restore.
- Backups or restores to cloud storage.

## Build log

- **2026-12-13, built on `release-0.12`** (6d9d412 backend, f55fac2 frontend). D-B1–D-B8 and RB-02–RB-06, RB-08 as recommended. The machine settings are `restore.MACHINE_SETTING_KEYS`: backup folder (and the previous one), backup time, automatic backups, catch-up and the stale-backup warning. Sync on/off is an environment switch, not a stored setting. `_unpack`/`_check_backup_file` moved to `app/backup_check.py`.
- **Changes from the spec:**
  - `/auth/status` treats a token it can't decrypt as not connected (it used to crash), so Reconnect shows (D-B5).
  - The safety backup never reuses an existing file name, so restoring a safety backup within the same second can't overwrite it.
  - The done message stays until you close it or press **Reload the page**.
  - Wipe and restore also forget the last Takeout import's summary.
- **Checks:** `make check` passes. UI check as in the account-switch log; the dialog was checked in its list state. - **Round trips on a copy of the real database (2026-12-13):** the app was pointed at a scratch copy, with backups going to a scratch folder. Google token revoke and the keyring delete were stubbed, because the copy shares the real install's sign-in. Results, true/false only:
  - Restoring the newest nightly backup: all 26 person tables' counts equal the backup's, machine settings kept, integrity ok.
  - Restoring the safety backup: back to the starting counts, integrity ok.
  - Wipe: every person table empty, machine settings kept, `before-wipe` backup written.
  - Restoring the `before-wipe` backup: back to the starting counts, integrity ok.
  - The copy holds no token row (the sign-in lives in the system keyring), and no account is saved yet. So token-kept and the restored-account Connection state were not exercised on real data; the tests cover them.
