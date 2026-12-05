# Backups and restore

## Where backups live

The backend writes a consistent copy of the SQLite database every night at about 03:00 (`TIMEZONE` setting, default Asia/Bangkok). You can also press **Back up now** in Settings, or call `POST /api/backup/now`.

- Folder: `~/.local/share/fitbit-port/backups/` (outside the repo). Change it with `BACKUP_DIR` in `backend/.env`; `BACKUP_HOUR` sets the hour.
- Files: `fitbit-YYYYMMDD-HHMMSS.db.gz` (gzip-compressed, roughly 7x smaller), made with SQLite's online-backup API, so they are safe to take while the app is running.

## Retention

After each backup, older files are deleted automatically: the 14 newest backups are kept, plus the newest backup of each of the 6 most recent months. Change with `BACKUP_KEEP_DAILY` and `BACKUP_KEEP_MONTHLY`. Older uncompressed `.db` backups are pruned by the same rule. Other files are never touched.

## Restore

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
