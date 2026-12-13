# Background service (optional)

By default the backend only runs while you run `make dev`, so syncs stop when the app is closed and the data has gaps. The opt-in background service runs the backend as a systemd **user** unit that starts at login. The built-in scheduler then syncs every 30 minutes.

## When to use it

The service is **optional**. In normal use you start the app before using the dashboard or the coach, and the backend syncs on startup and every 30 minutes while it runs. Install the service only if you want data kept fresh while the app is closed, for example so Claude Desktop's coach tools always see last night's sleep.

The coach tools don't assume the data is fresh: `get_day` reports `last_synced`, and the coach says so when the data is old.

## On/off switch

Settings → Sync has a **Keep syncing when the dashboard is closed** switch. It reads "On: syncs every 30 minutes, starts at login", "Off", "Not installed" or "Not available on this system" (no systemd, or demo mode, where the switch is hidden). Turning it on installs the unit if needed, enables it at login and starts it. Turning it off disables it at login.

If the dashboard is being served by the service itself, turning it off stops the backend about 2 seconds after the reply, and the page says so: start it again with `make dev`. It only runs fixed `systemctl --user` commands, never sudo.

From the terminal:

```bash
make service-on     # install if needed, enable at login and start
make service-off    # disable at login and stop
```

**Development note (2026-12-06):** the service is installed and on, on the development machine, during Release 0.4, so the coach always has fresh data.

## Install

```bash
make service-render     # optional: print the unit that would be installed
make service-install
```

This renders `deploy/fitbit-port.service.in` (filling in this repo's path and your `uv` path) to `~/.config/systemd/user/fitbit-port.service`, then runs `systemctl --user daemon-reload`, `enable` and `start`. It runs `uv run uvicorn app.main:app --port 8000` from `backend/`.

**Port 8000 must be free.** Stop `make dev` (and anything else on 8000) before installing. While the service runs, don't start `make dev`; use `http://localhost:8000` for the API, and the frontend dev server (`make frontend`) as usual.

If the repo moves, run `make service-install` again.

## Uninstall

```bash
make service-uninstall
```

Stops and disables the unit, removes the file and reloads systemd.

## Status and logs

```bash
systemctl --user status fitbit-port
journalctl --user -u fitbit-port -f
```

The same lines also go to `backend/data/logs/backend.log` (5 MB per file, 3 old files kept). Settings → Logs shows the folder and can delete the files. The journal keeps its own copy.

Settings shows "Last synced" and highlights it when the last sync is over 2 hours old, which usually means the backend wasn't running.

## Pages allowed to change data

The backend refuses saves, syncs and deletes sent from web pages it doesn't know (a guard against other sites in the same browser). By default it allows `localhost` and `127.0.0.1` on ports 5173, 5174, 5175 and 8000. To change the list, set `ALLOWED_ORIGINS` in `backend/.env` (comma separated; it replaces the default, and `FRONTEND_URL` is always allowed), then restart the service. A mistyped entry is skipped and logged as a warning. See `.env.example`.

## Before publishing

`make check` runs everything CI runs (backend pytest, frontend vitest, `tsc -b`, `vite build`). If the repo's visibility ever changes, or before pushing publicly, also work through the README's "Before publishing" checklist.
