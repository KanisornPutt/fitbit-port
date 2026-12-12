# Demo mode

Demo mode runs the whole app on **synthetic data**, with sync switched off. Use it for screenshots, demos and trying the UI without touching your real data. The README and release-note screenshots are taken this way.

## Run it

```bash
make demo        # seed backend/data/demo.db, then start the demo stack in the background
make demo-stop   # stop it
```

- Dashboard: http://localhost:5174. API: http://localhost:8001.
- The normal stack (`make dev` on :8000, `make frontend` on :5173) is untouched and can run at the same time. `make demo-stop` stops only what `make demo` started.
- Logs: the app's own log files go to `backend/data/demo-logs/` (never the real `backend/data/logs/`). The terminal output is in `backend/data/demo-backend.log` and `backend/data/demo-frontend.log`.
- `backend/data/` is git-ignored, so the demo database never gets committed.

## What it generates

`backend/scripts/seed_demo.py` builds about 60 days of data ending today (Asia/Bangkok), from a fixed random seed. Run it by hand with `cd backend && uv run python scripts/seed_demo.py --out data/demo.db`. Add `--today YYYY-MM-DD --now HH:MM` for a reproducible file.

- Daily steps (per-minute intervals), distance, calories and active zone minutes, plus a few workouts.
- Sleep sessions with stages, and the nightly vitals: resting heart rate, HRV, SpO2, breathing rate and skin temperature.
- A Steps goal of 8,000.
- Journal entries on most days, with moods, tags and factors.
- Enough history for the recovery score, baselines and the health monitor to be valid.

Everything is invented. Data goes in through the same store functions the sync uses, so the shapes match a real database. The script refuses to write to `fitbit.db`.

## How it stays offline

`make demo` sets three environment variables for the backend:

| Variable | Value | Effect |
|---|---|---|
| `DATABASE_URL` | `sqlite:///.../backend/data/demo.db` | The app reads and writes the demo file, never `fitbit.db` |
| `SYNC_ENABLED` | `false` | No Google calls (see below) |
| `BACKUP_DIR` | `backend/data/demo-backups` | Backups can never touch your real backup folder |

With `SYNC_ENABLED=false`:
- There is no startup sync, no scheduler, and no nightly backup.
- `POST /sync/now` returns `{"status": "disabled", "message": "sync disabled (demo mode)"}`, and the history import and `/auth/login` refuse.
- The Google client cannot be created, so a token in your OS keyring is never read or used. `/auth/status` returns a fixed "connected" answer without looking.

`SYNC_ENABLED` defaults to `true`, so the normal app is unchanged.

## Vite proxy

The dev server proxies `/api`, `/auth` and `/sync` to `VITE_API_TARGET` (default `http://localhost:8000`). `make demo` sets it to `http://localhost:8001`.

## Retaking the README screenshot

Start the demo, open `/today` at 1440px wide, and capture the full page. The theme is "Auto" (dark from 19:00 to 06:59), so in the evening choose Light in Settings, or set `localStorage['fp-theme'] = 'light'`.
