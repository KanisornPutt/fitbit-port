# FitBit Port — Requirements: release 0.14 "Self-hosted" (your own private copy)

_Status: **DRAFT 2026-12-21**, awaiting your answers to the open questions and your approval. Nothing is built. Build branch: `release-0.14` (from `release-0.13`). · Backlog: "0.14 — Self-hosted" section, items 15 and 2 (Testing mode), plus the deployment plan (Docker stages 1–4, phone stage 2.5, cloud stage 3.5)._

## Goal

Run the app all the time on a server that isn't your laptop, reach it from your phone and any of your own machines, and keep your Claude and Google credentials out of reach of anyone else.

What you decided before this doc (2026-12-21):

- **Where it runs:** Oracle Cloud Always Free (ARM VM) + Tailscale. No home box, no Cloudflare.
- **Who uses it:** only you. No app login while the only way in is your tailnet.
- **Sync:** option A. The cloud copy is the only live copy; this PC pulls a copy of it. Optional and off by default, so someone who clones the repo can run it locally or in the cloud alone.
- **In scope:** the "backend unreachable" banner, nginx serving the built frontend, a settings cleanup, a smoke end-to-end test and an Add to Home Screen app (PWA).

## The picture

**Overview.** Your devices reach the server only through your tailnet; the server has no open ports and makes only outbound calls, to Google and Anthropic. The dashed line is this PC pulling its copy.

![0.14 overview: devices in the tailnet, the Oracle VM, outside services](../images/requirements/0.14/overview.svg)

**Inside the VM.** Tailscale serve hands requests to nginx, which serves the built frontend and passes `/api` and `/auth` to the backend. The backend syncs from Google, runs the coach through the Claude CLI, and keeps everything on one data volume.

![0.14 inside the VM: Tailscale, nginx, backend, data volume, Claude CLI](../images/requirements/0.14/docker-stack.svg)

## What exists today (checked in the code, 2026-12-21)

- **Running:** a systemd user service on this PC (`make service-on`), Vite's dev server on :5173, Tailscale serve in front of Vite for the phone. No Dockerfile, no compose file. The backend doesn't serve `frontend/dist`.
- **Health check:** `GET /health` exists.
- **Settings:** `backend/app/config.py` reads `backend/.env`. Defaults that assume this PC: `TIMEZONE` (Asia/Bangkok), `GOOGLE_OAUTH_REDIRECT_URI` (`http://localhost:8000/auth/callback`), `FRONTEND_URL` (`http://localhost:5173`), `BACKUP_DIR` (`~/.local/share/fitbit-port/backups`), the default allowed origins (`app/origins.py`), Vite's proxy target. `DATA_DIR` holds the database and logs.
- **Google sign-in storage:** the OS keyring first, else a Fernet-encrypted row in SQLite keyed by `TOKEN_ENCRYPTION_KEY` (`app/auth/token_store.py`). A container has no OS keyring, so the server uses the encrypted row.
- **Coach:** already locked down. `tools=[]` (no shell, file or web tools), only its own MCP tools, read tools allowed, write tools ask you first, `setting_sources=[]` (no user or project settings), runs in a scratch folder, `ANTHROPIC_API_KEY` stripped so it can't switch to API billing. It finds `claude` via `COACH_CLAUDE_PATH` or the copy bundled in `claude-agent-sdk`.
- **Desktop-only features** that make no sense on a server: the background-service switch (`service_control.py`, runs `systemctl --user`), the file and folder pickers and "Show in folder" (`backup_folder.py`; Backups, Restore, Takeout import, Logs).
- **Errors:** each page handles its own failed queries; nothing app-wide says the server can't be reached.
- **Tests:** about 71 backend and 98 frontend test files, no end-to-end test.

---

## Part A — App ready for a server (works locally too)

Changes to the app itself. Each is useful on this PC as well, so Part A can be built and checked before any container exists.

### Decisions (recommended)

- **D-A1 — "Can't reach the server" banner.** One banner in the app shell, shown when `/health` or two queries in a row fail with a network error (not a 4xx). Text: "Can't reach FitBit Port. Retrying…" with a Retry button; it clears itself when a check succeeds. Pages keep their own error states. It follows the 0.10 motion rules (no layout shift: it overlays the top, doesn't push the page).
- **D-A2 — Settings cleanup.** A committed `backend/.env.example` listing every setting with a comment and a safe example. No personal value stays as a code default:
  - `TIMEZONE` has no default in a server setup (see D-B5); the local default stays so `make dev` still works.
  - Redirect URI, frontend URL and allowed origins come from one `PUBLIC_URL` setting when it is set (e.g. `https://<server>.<tailnet>.ts.net`); the localhost values stay as the local defaults.
  - A test fails if `backend/app` or `frontend/src` gains a hard-coded `localhost` outside the defaults file.
- **D-A3 — Server mode.** A `DEPLOY_MODE=server` setting (default `local`). In server mode the app hides what only works on a desktop: the background-service switch, file and folder pickers, "Show in folder", choosing the backup folder. Restore and Takeout import take an upload instead of a picked path. Settings shows a small "Running on a server" line in Connection.
- **D-A4 — PWA.** A web app manifest (name "FitBit Port", short name "FitBit", standalone display, theme colours for light and dark, icons 192/512 px plus an Apple touch icon), so Add to Home Screen gives a real app icon that opens full screen. A small service worker that only shows an offline page when the server can't be reached. **It never caches API responses**, so no health data is stored on the phone by the browser. Icon: picked from 2–3 mockups.
- **D-A5 — Smoke end-to-end test.** Playwright against `make demo` (synthetic data, coach off): the app loads, each tab opens without a console error, Today shows its cards, the "can't reach" banner appears when the backend is stopped. Runs with `make e2e`, in CI, and against the built containers (D-B7). Phone width and desktop width.

### Requirements

- **R14-A01** One app-wide unreachable banner per D-A1; tests for show, retry and clear.
- **R14-A02** `backend/.env.example` covering every setting in `config.py`; a test that every `Settings` field appears in it.
- **R14-A03** `PUBLIC_URL` derives the redirect URI, frontend URL and the extra allowed origin; local defaults unchanged.
- **R14-A04** A guard test against new hard-coded `localhost` addresses.
- **R14-A05** `DEPLOY_MODE=server` hides the desktop-only controls listed above and their API routes answer 404 in server mode.
- **R14-A06** Restore and Takeout import accept an uploaded file in server mode (size limit, same checks as today).
- **R14-A07** Manifest, icons and an offline-page-only service worker; Add to Home Screen checked on your iPhone over Tailscale.
- **R14-A08** Playwright smoke test per D-A5, `make e2e`.

---

## Part B — Containers (Docker Compose)

### Decisions (recommended)

- **D-B1 — Two images.**
  - **frontend:** a build stage (`pnpm build`) and a small nginx stage that serves `dist` and proxies `/api` and `/auth` to the backend (streaming chat needs proxy buffering off on `/api/chat`).
  - **backend:** Python with `uv`, the app, the MCP server and the `claude` binary that ships in `claude-agent-sdk` (Option B from the deployment plan). Runs as a non-root user.
  - The sync scheduler stays inside the backend process, as today. No separate sync-worker container (two writers to one SQLite file is a risk with no benefit for one user).
- **D-B2 — One data volume**, mounted at `/data`: the database, backups (`BACKUP_DIR=/data/backups`), logs and the Claude sign-in. Nothing else is written.
- **D-B3 — Secrets live outside the volume.** `TOKEN_ENCRYPTION_KEY`, `GOOGLE_CLIENT_SECRET` and the Claude token (D-B4) come from a `.env` file on the host with `chmod 600`, owned by the deploy user, never in the image or git. So a copy of the volume alone (for example the copy pulled to this PC) can't decrypt the Google sign-in.
- **D-B4 — Claude sign-in: a server-only token.** You run `claude setup-token` once (on this PC or the VM), which gives a long-lived token for your plan. It goes into the host `.env` as `CLAUDE_CODE_OAUTH_TOKEN` and reaches only the coach's child process. It's separate from this PC's sign-in, so you can revoke just the server's at claude.ai. The coach keeps every limit listed under "What exists today".
- **D-B5 — Time zone.** Required in server mode (`TIMEZONE` must be set; the backend refuses to start without it), because a cloud VM runs in UTC and your days would be cut at the wrong hour.
- **D-B6 — Only nginx publishes a port**, and only on `127.0.0.1` of the host; Tailscale serve points at it. The backend has no published port.
- **D-B7 — Health checks and restarts.** Compose health checks (`/health`, nginx answering), `restart: unless-stopped`. The smoke test (R14-A08) runs against `docker compose up` on this PC before anything goes to the cloud.
- **D-B8 — Both CPU types.** Images build for amd64 (this PC) and arm64 (the Oracle VM) with `docker buildx`.
- **D-B9 — Local development is unchanged.** `make dev`, `make frontend`, `make demo` and the tests keep working without Docker. `make up` / `make down` run the containers locally.

### Requirements

- **R14-B01** `frontend/Dockerfile` and `backend/Dockerfile`, multi-stage, non-root, `.dockerignore` so `backend/data/`, `.env` and `design/mockups/` never enter an image.
- **R14-B02** `compose.yaml` with the two services, the `/data` volume, health checks, restart policy, nginx bound to `127.0.0.1`.
- **R14-B03** nginx config: SPA fallback to `index.html`, `/api` and `/auth` proxied, no buffering for the chat stream, security headers, gzip.
- **R14-B04** The coach works in the container with the server token (a real chat, a page note and a digest checked).
- **R14-B05** `buildx` builds both architectures; the arm64 image starts and passes the smoke test (under emulation locally, natively on the VM).
- **R14-B06** A guide, `docs/guides/self-hosting.md`: run it locally in Docker, then on a server.

---

## Part C — The Oracle VM and Tailscale

### Decisions (recommended)

- **D-C1 — The VM.** One Always Free Ampere A1 VM (start with 2 cores / 12 GB, half the free allowance), Ubuntu LTS, Docker Engine + Compose plugin. Check Oracle's current Always Free terms when signing up (region capacity, idle reclaim).
- **D-C2 — No inbound ports at all.** Oracle's security list and the VM firewall allow nothing inbound. SSH only through `tailscale ssh`; the public SSH port is closed once Tailscale works.
- **D-C3 — Tailscale serve** on the VM (`https://<vm>.<tailnet>.ts.net` → nginx on 127.0.0.1). Never Funnel. Your devices: the phone and this PC today; others added in the Tailscale admin, removed there to cut them off.
- **D-C4 — Accounts.** Two-step login on Oracle, Tailscale, Google and GitHub before the VM holds anything. These accounts are the real keys: whoever takes one of them gets around everything on the server.
- **D-C5 — Updates.** `unattended-upgrades` for security updates; app updates by `git pull` of a release tag and `docker compose up -d --build` on the VM (see Q3).
- **D-C6 — Moving your data there.** A backup on this PC → copied to the VM over Tailscale → restored there (Restore already checks the account). Then connect Google on the server (Part E) and set the Claude token. After that, **this PC's background service is turned off**, so only one copy syncs and runs the coach. The PC keeps `make dev` for development and the demo.

### Requirements

- **R14-C01** A step-by-step VM setup section in the self-hosting guide (account, VM, firewall, Tailscale, Docker, first start), written as you do it.
- **R14-C02** A check after setup: from outside the tailnet nothing answers on any port (an external port check), from the tailnet the app loads.
- **R14-C03** The move per D-C6, with a backup first and a row-count comparison after the restore.

---

## Part D — This PC keeps a copy (optional, off by default)

### Decisions (recommended)

- **D-D1 — How the copy is made.** The cloud app makes its usual nightly backup (SQLite online backup, gzip, already built). This PC's app fetches the newest one over Tailscale from a new endpoint, `GET /api/backup/latest`, and saves it into its own backup folder as a normal backup. No new file format, and Restore already knows these files.
- **D-D2 — Off unless you set it up.** On the **cloud** side the endpoint is off unless `COPY_SHARE_KEY` is set. On **this PC** the feature is off unless `CLOUD_COPY_URL` and the same key are set. Someone running only locally or only in the cloud never sees it.
- **D-D3 — Protection.** Only reachable inside the tailnet, and it needs the shared key as a header (a long random string; a wrong key gets 404 and a log line). The copy carries the encrypted Google sign-in but not the key to open it (D-B3), and never the Claude token.
- **D-D4 — When.** Daily, at a set time after the cloud's nightly backup, plus a "Copy now" button in this PC's Settings → Backups → "Cloud copy" card (last copy, its size, next run). Keeps the last 14 daily copies and 6 monthly, the same rules as other backups. A failed copy shows on the card; after 2 days without a copy, a warning like the existing backup warning.
- **D-D5 — Using a copy.** Restoring it on this PC (the existing Restore) or onto a new server is how you use it. A read-only "browse the copy in the local app" view is **out of scope** for 0.14 (it would need a read-only mode across the whole app); see Q5.

### Requirements

- **R14-D01** `GET /api/backup/latest` (cloud), off without `COPY_SHARE_KEY`, streams the newest backup file.
- **R14-D02** Pull job + "Cloud copy" card on this PC, off without `CLOUD_COPY_URL`; the schedule rides on the existing 30-min tick like the backup catch-up.
- **R14-D03** Tests: off by default on both sides, wrong key refused, partial download never replaces a good copy, retention applied.
- **R14-D04** A real round trip: copy from the cloud, restore it on a throwaway copy on this PC, row counts match.

---

## Part E — Google sign-in on a server

Today Google sends you back to `http://localhost:8000/auth/callback` after you sign in. In Testing mode that happens about every 7 days.

### Decisions (recommended)

- **D-E1 — Reconnecting on the server.** Sign in from this PC through an SSH tunnel: `tailscale ssh -L 8000:127.0.0.1:8000 <vm>`, then open Connect in the cloud app; the redirect lands on the tunnel. Documented in the guide. Whether Google accepts the `.ts.net` address as a redirect URI is tested once; if it does, the tunnel isn't needed (Q4).
- **D-E2 — Testing mode.** With the app on a server the weekly reconnect costs more. Recommended: **try Personal mode on a throwaway Google Cloud project first**, as the OAuth guide already says (it can't be undone); if it works for the Health scopes, move the real setup to a Personal-mode client (a new client ID and one re-consent). Fallback: "In production" unverified, click through the warning. Stay in Testing mode only if neither works (Q2).

### Requirements

- **R14-E01** The tunnel sign-in works against the cloud app and is in the guide.
- **R14-E02** Whatever Q2 decides, written into `oauth-testing-mode.md` with the date.

---

## Part F — CI (GitHub Actions)

- **D-F1** CI (today: tests on `main`) also builds both images and runs the smoke test against `docker compose up`, on pull requests and on `main`. Recommended: **no image registry** for 0.14; the VM builds from the tagged source (Q3).
- **R14-F01** CI job: build amd64 images, compose up, Playwright smoke, compose down. arm64 build only (no run) to catch breakage.

---

## Open questions (answer before the build)

1. **Coach in Docker = Option B** (the `claude` binary bundled in `claude-agent-sdk`, a server-only token from `claude setup-token`)? The deployment plan leaned this way. _Recommended: yes._ The build first checks that the arm64 wheel bundles an arm64 `claude`.
2. **Testing mode:** try Personal mode on a throwaway project during 0.14 (D-E2)? _Recommended: yes._
3. **How the VM gets new versions:** build on the VM from a git tag (no registry; needs a read-only deploy key on the VM) or CI pushes images to GitHub's private registry (the images are large, and private storage on a free account is limited)? _Recommended: build on the VM._
4. **Redirect over `.ts.net`:** test it once and use it if Google accepts it? _Recommended: yes, the tunnel stays the documented fallback._
5. **The copy on this PC:** restore-only (D-D5), or do you want a read-only view of it in the local app? _Recommended: restore-only for 0.14._
6. **MCP server:** leave it out of the cloud for now (Claude Desktop on this PC keeps its local MCP setup for development), and look at MCP over HTTP through the tailnet later? _Recommended: leave it out._
7. **PWA icon:** pick from 2–3 mockups (heart, sleep moon, monogram)? _Recommended: yes, at build time._
8. **Release split:** one 0.14.0 at the end, or 0.14.0 = Part A (app ready, useful locally) and later 0.14.x for B–F as each works? _Recommended: Part A first as 0.14.0, the rest as 0.14.x._

## Build order

1. Part A (app changes, checked locally and in the browser at 375/1512/1920, light and dark).
2. Part B on this PC (`make up`, smoke test, real coach check with the server token).
3. Part F (CI builds and smoke-tests the containers).
4. Part C (VM, Tailscale, hardening), then the move (D-C6) with a backup first.
5. Part E (sign-in on the server, Testing-mode decision).
6. Part D (this PC's copy), last, once the cloud copy is the live one.

## Checks

- `make check` and `make e2e` pass; `docker compose up` on this PC passes the smoke test.
- The browser check (`ui-check.js`) for the banner and Settings changes; the PWA tried on your iPhone.
- From outside the tailnet: no port answers on the VM. From the tailnet: every page loads.
- A real coach chat, page note and digest on the VM.
- A real copy pulled to this PC and restored on a throwaway copy.
- No real health figures in this doc, the build log, the guide or the CHANGELOG.

## Out of scope

- An app login (only needed if the app is ever opened to other people; backlog 15).
- Cloudflare Tunnel, a domain name, a public address.
- Two-way sync or moving the live copy between hosts (options B and C, declined).
- Push notifications and reminders (backlog 29; the PWA is the first step).
- The desktop app (deployment stage 5).
- Other coach providers or an API-key mode (backlog 3).
