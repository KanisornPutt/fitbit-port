# Backups and restore

## Where backups live

The backend writes a consistent copy of the SQLite database every night at about 03:00 (`TIMEZONE` setting, default Asia/Bangkok). You can also press **Back up now** in Settings, or call `POST /api/backup/now`.

- Folder: `~/.local/share/fitbit-port/backups/` (outside the repo). Change it with `BACKUP_DIR` in `backend/.env`; `BACKUP_HOUR` sets the hour.
- Files: `fitbit-YYYYMMDD-HHMMSS.db.gz` (gzip-compressed, roughly 7x smaller), made with SQLite's online-backup API, so they are safe to take while the app is running.

## Retention

After each backup, older files are deleted automatically: the 14 newest backups are kept, plus the newest backup of each of the 6 most recent months. Change with `BACKUP_KEEP_DAILY` and `BACKUP_KEEP_MONTHLY`. Older uncompressed `.db` backups are pruned by the same rule. Other files are never touched.

## Kept-forever backups (before freeing space)

Nothing is removed automatically. If you choose **Settings → Backups → Minute-level detail → Free up…**, the app first makes a full copy of the whole database named `fitbit-before-freeing-YYYYMMDD-HHMMSS.db.gz` in the same backups folder, then removes the old per-minute rows.

- The nightly clean-up never deletes these files and does not count them in "backups kept".
- If the backup fails, nothing is removed.
- The Done message and the section's footer show the full path; **Show in folder** opens the folder (not available in demo mode) and **Copy path** copies the path.
- To be extra safe, copy the file to another drive such as a USB stick. Do not put it in cloud storage: it contains your encrypted Google sign-in.
- Delete one yourself only when you no longer want the old minute detail to be recoverable.

## Restore

**A restore replaces the whole database.** Anything you added after the backup was taken (journal entries, goals, coach notes, settings) is lost; the next sync re-fetches only recent Fitbit data. If you are unsure, restore into a scratch copy first (step 3 with a different output path, for example `/tmp/fitbit-scratch.db`) and inspect it, for example with `sqlite3 /tmp/fitbit-scratch.db`, before touching the live file.

1. Stop the backend.
2. Optionally keep the current DB: `cp backend/data/fitbit.db backend/data/fitbit.db.before-restore`.
3. Copy the chosen backup over the live DB:
   `gunzip -c ~/.local/share/fitbit-port/backups/fitbit-YYYYMMDD-HHMMSS.db.gz > backend/data/fitbit.db`
   (a legacy uncompressed `.db` backup is just copied with `cp`).
4. Delete any leftover `backend/data/fitbit.db-wal` and `fitbit.db-shm` files if present.
5. Start the backend again. The next sync fills in anything newer than the backup.

The restore was tested on a scratch copy: a backup was gunzipped to a new path and `PRAGMA integrity_check` returned ok.

## Security

Backups contain the **encrypted token table** (your Google sign-in) along with all health data. That is acceptable only because they stay on this machine. Do not upload them to cloud storage or share them, and keep your `TOKEN_ENCRYPTION_KEY` / OS keyring private: it is what protects the tokens inside.
