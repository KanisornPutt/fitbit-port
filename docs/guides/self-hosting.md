# Self-hosting: three ways to run FitBit Port

FitBit Port is a personal app for one person. Pick one of three ways to run it (release 0.14, D-B10):

| Way | For | Coach |
|---|---|---|
| **1. One machine, no Docker** | You keep one computer on and already have Claude Code | The Claude Code **installed on that machine**, with its sign-in |
| **2. Docker on one machine** | You want it in containers, on your own computer | The `claude` inside the image, signed in with a `claude setup-token` token |
| **3. Docker on a server** | An always-on server you reach over Tailscale | Same as 2, with a token used only by that server |

In all three, `COACH_ENABLED=false` runs the app without the coach, for someone with no Claude plan.

There is no app login. The only thing that keeps others out is that the app is reachable from your own devices only: `localhost` (ways 1 and 2) or your private Tailscale network (way 3, or ways 1 and 2 opened to your phone). **Never** publish it on a public address or through Tailscale Funnel.

---

## Way 1: one machine, no Docker

This is the setup the README describes, and it works the same after 0.14.

```bash
make install
cp backend/.env.example backend/.env   # then fill in the Google client (docs/guides/google-oauth-setup.md)
make dev                               # backend on :8000
make frontend                          # app on http://localhost:5173
```

- Every setting is listed with a comment in [`backend/.env.example`](../../backend/.env.example). The local defaults need nothing more than the Google client.
- To keep it syncing when the dashboard is closed, use the [background service](background-service.md) (`make service-on`).
- The coach uses the `claude` command installed on the machine and its sign-in, as before.
- **Phone access:** `tailscale serve --bg --https=443 http://127.0.0.1:5173`, then add your `https://<pc>.<tailnet>.ts.net` address to `ALLOWED_ORIGINS` in `backend/.env` (keep the localhost defaults in the list) and restart the backend.

## Way 2: Docker on one machine

Two containers and one data volume:

- **web:** nginx with the built app. It is the only published port, on `127.0.0.1:8080` only.
- **backend:** the API, the sync scheduler and the coach (the `claude` binary that ships in the `claude-agent-sdk` package). It has no published port.
- **fitbit-data volume,** mounted at `/data`: the database, backups, logs and the coach's working files.

### 1. The secrets file

```bash
cp deploy/docker.env.example .env
chmod 600 .env
```

Fill it in:

- `TIMEZONE`: **required.** The backend refuses to start without it, because a container runs in UTC and your days would be cut at the wrong hour. Use an IANA name, such as `Asia/Bangkok`.
- `PUBLIC_URL`: the address you open the app at. On one machine that is `http://localhost:8080`. It sets the Google redirect URI (`PUBLIC_URL/auth/callback`) and the allowed origin.
- `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`: add `http://localhost:8080/auth/callback` as a redirect URI in your Google client.
- `TOKEN_ENCRYPTION_KEY`: a container has no OS keyring, so the Google sign-in is stored encrypted in the database with this key. Generate it once and keep it:
  ```bash
  python3 -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
  ```
- `CLAUDE_CODE_OAUTH_TOKEN`: run `claude setup-token` once on any machine with Claude Code. It prints a long-lived token for your plan. Paste it here.

The `.env` file stays next to `compose.yaml`. It is never committed (it is git-ignored), never copied into an image and never written to the data volume. So a copy of the volume alone can't read your Google sign-in or use your Claude plan.

#### Why Docker can't use your installed Claude Code

- A Mac or Windows `claude` can't run inside a Linux container.
- On a Mac the sign-in lives in the Keychain, which a container can't read.
- Mounting `~/.claude` into the container (Linux only) would hand it your whole Claude setup.

A `setup-token` token is one command, and you can revoke it on its own at claude.ai without signing out anywhere else.

### 2. Start and stop

```bash
make up      # builds both images and starts them; open http://localhost:8080
make down    # stops them; the data stays in the fitbit-data volume
```

`docker compose ps` shows both containers as `healthy` once they are up. Both restart by themselves unless you stop them. Logs: `docker compose logs -f backend`.

### 3. Check it

```bash
make e2e-docker
```

This builds the images and starts them under a **separate** project (`fitbit-port-smoke`, port 8090, its own volume). It runs them on the demo's synthetic data with sync and the coach off, runs the Playwright smoke test, and removes everything again. It never touches your real volume.

### What's different from way 1

- **Settings** shows "Running on a server" under Connection.
- **Hidden:** the background-service switch, choosing the backup folder, and the "Show in folder" buttons. They don't apply inside a container, and their API routes answer 404 (`DEPLOY_MODE=server`).
- **Restore a backup and Takeout import** take a file you upload from the browser instead of a file picker. The limit is `UPLOAD_MAX_MB`, 2048 MB by default.
- **Backups** are written to `/data/backups` on the volume. To keep a copy off the machine, copy the folder out:
  ```bash
  docker compose cp backend:/data/backups ./backups-copy
  ```

### Updating

```bash
git pull               # or check out a release tag
make up                # rebuilds and restarts; the volume is kept
```

Take a backup first (Settings → Backups → Back up now).

## Way 3: Docker on a server

The same containers as way 2, on an always-on server, reached only through Tailscale. The step-by-step server setup (an Oracle Cloud Always Free ARM VM, the firewall, Tailscale, the first start, moving your data) arrives with release 0.14.1. Its shape:

- **Nothing open to the internet.** No inbound ports. SSH only through `tailscale ssh`.
- **Tailscale serve** in front of nginx: `tailscale serve --bg --https=443 http://127.0.0.1:8080`, so the app is at `https://<server>.<tailnet>.ts.net` on your devices only. Never Funnel.
- **In `.env`:** `PUBLIC_URL=https://<server>.<tailnet>.ts.net`, and a `setup-token` token used only by this server.
- **Both CPU types:** the images build for amd64 and arm64. On an ARM server, `make up` builds them natively. To check an arm64 build from this PC (it needs QEMU emulation in Docker), run:
  ```bash
  make images-multiarch
  ```

---

## Reference

- `compose.yaml`: the two services, the volume, health checks, restart policy, nginx on `127.0.0.1`.
- `backend/Dockerfile`: Python 3.12 slim (Debian, because the bundled `claude` needs glibc), `uv`, non-root user `app` (uid 10001), `HOME=/data/home`.
- `frontend/Dockerfile` and `frontend/nginx.conf`: the Vite build served by nginx-unprivileged on 8080. It does SPA fallback to `index.html` and proxies `/api`, `/auth`, `/sync` and `/health`. The chat stream is unbuffered, and uploads are streamed. It also adds security headers and gzip.
- `deploy/docker.env.example`: the host `.env` template. `backend/.env.example` lists every setting.
- The PWA: open the app on your phone, then Share → Add to Home Screen. It opens full screen. The service worker only shows an offline page when the server can't be reached. It never stores API answers, so no health data is kept by the browser on the phone.
