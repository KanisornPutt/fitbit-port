# Background service (optional)

By default the backend only runs while you run `make dev`, so syncs stop when the app is closed and the data has gaps. The opt-in background service runs the backend as a systemd **user** unit that starts at login. The built-in scheduler then syncs every 30 minutes.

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

Settings shows "Last synced" and highlights it when the last sync is over 2 hours old, which usually means the backend wasn't running.

## Before publishing

`make check` runs everything CI runs (backend pytest, frontend vitest, `tsc -b`, `vite build`). If the repo's visibility ever changes, or before pushing publicly, also work through the README's "Before publishing" checklist.
