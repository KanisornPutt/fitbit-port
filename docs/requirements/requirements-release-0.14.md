# FitBit Port — Requirements: release 0.14 "Self-hosted" (your own private copy)

_Status: **APPROVED 2026-12-21** as recommended (all open questions answered 2026-12-21, plus the ways to run on one machine, D-B10). **0.14.0 (Parts A and B) BUILT 2026-12-21** on `release-0.14`; see the build log at the end. Build branch: `release-0.14` (from `release-0.13`). · Backlog: "0.14 — Self-hosted" section, items 15 and 2 (Testing mode), plus the deployment plan (Docker stages 1–4, phone stage 2.5, cloud stage 3.5)._

## Goal

Run the app all the time on a server that isn't your laptop, reach it from your phone and any of your own machines, and keep your Claude and Google credentials out of reach of anyone else.

What you decided before this doc (2026-12-21):

- **Where it runs:** Oracle Cloud Always Free (ARM VM) + Tailscale. No home box, no Cloudflare.
- **Who uses it:** only you. No app login while the only way in is your tailnet.
- **Sync:** option A. The cloud copy is the only live copy; this PC pulls a copy of it. Optional and off by default, so someone who clones the repo can run it locally or in the cloud alone.
- **In scope:** the "backend unreachable" banner, nginx serving the built frontend, a settings cleanup, a smoke end-to-end test and an Add to Home Screen app (PWA).
- **Ways to run (2026-12-21):** today's one-machine setup without Docker stays a supported way to run it (D-B10).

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
- **D-B10 — Three supported ways to run it (you asked, 2026-12-21).** The guide names all three, so someone who clones the repo picks one:

  | Way | For | Coach |
  |---|---|---|
  | **1. One machine, no Docker** (today: `make install`, `make service-on`, optional Tailscale serve for the phone) | Someone who keeps one computer on and already has Claude Code | Uses the Claude Code **installed on that machine and its sign-in**, as today. Unchanged by 0.14. |
  | **2. Docker on one machine** (`make up`, nginx on `127.0.0.1:8080`) | Someone who wants it in containers but on their own computer | The `claude` inside the image, signed in with a token from `claude setup-token` |
  | **3. Docker on a server** (Parts C–E) | You, on Oracle | Same as 2, with the server-only token |

  - A container **can't use the Claude Code installed on the host**. A Mac or Windows `claude` can't run inside a Linux container, and on a Mac the sign-in sits in the Keychain, which a container can't read. Mounting `~/.claude` into the container (Linux only) would also hand the container your whole Claude setup. So Docker always uses `claude setup-token`: one command, and the token can be revoked on its own.
  - The `claude` binary ships inside the `claude-agent-sdk` package, so it's in the image either way. That's a size cost, not a security one: without a token it can't do anything.
  - `COACH_ENABLED=false` runs every way without the coach, for someone with no Claude plan.
  - Way 1 is what you use until the move (D-C6), and what this PC keeps for development afterwards.

### Requirements

- **R14-B01** `frontend/Dockerfile` and `backend/Dockerfile`, multi-stage, non-root, `.dockerignore` so `backend/data/`, `.env` and `design/mockups/` never enter an image.
- **R14-B02** `compose.yaml` with the two services, the `/data` volume, health checks, restart policy, nginx bound to `127.0.0.1`.
- **R14-B03** nginx config: SPA fallback to `index.html`, `/api` and `/auth` proxied, no buffering for the chat stream, security headers, gzip.
- **R14-B04** The coach works in the container with the server token (a real chat, a page note and a digest checked).
- **R14-B05** `buildx` builds both architectures; the arm64 image starts and passes the smoke test (under emulation locally, natively on the VM).
- **R14-B06** A guide, `docs/guides/self-hosting.md`: the three ways to run it (D-B10), Docker locally, then on a server.

---

## Part C — The Oracle VM and Tailscale

### Decisions (recommended)

- **D-C1 — The VM.** One Always Free Ampere A1 VM (2 cores / 12 GB, the whole free ARM allowance), Ubuntu LTS, Docker Engine + Compose plugin. Check Oracle's current Always Free terms when signing up (region capacity, idle reclaim).
- **D-C2 — No inbound ports at all.** Oracle's security list and the VM firewall allow nothing inbound. SSH only through `tailscale ssh`; the public SSH port is closed once Tailscale works.
- **D-C3 — Tailscale serve** on the VM (`https://<vm>.<tailnet>.ts.net` → nginx on 127.0.0.1). Never Funnel. Your devices: the phone and this PC today; others added in the Tailscale admin, removed there to cut them off.
- **D-C4 — Accounts.** Two-step login on Oracle, Tailscale, Google and GitHub before the VM holds anything. These accounts are the real keys: whoever takes one of them gets around everything on the server.
- **D-C5 — Updates.** `unattended-upgrades` for security updates.
- **D-C7 — How a new version gets onto the VM (Q3, answered 2026-12-21): build on the VM from a release tag.** It's still Docker; the question is only where the images are built. The VM keeps a clone of the repo (a read-only deploy key, so it can pull but never push). To update: `git fetch --tags`, `git checkout v0.14.1`, `docker compose up -d --build`. Docker builds the images on the VM (natively for ARM) and restarts them; the data volume stays. A backup runs first (`make deploy-update` does all of it). Every release tag is a deployable version. Not chosen for now: CI building images and pushing them to GitHub's registry, with the VM only pulling them. That's the common pattern elsewhere and a good later learning step, but it needs registry storage (the backend image is large, mostly the `claude` binary) and a registry login on the VM.
- **D-C6 — Moving your data there.** A backup on this PC → copied to the VM over Tailscale → restored there (Restore already checks the account). Then connect Google on the server (Part E) and set the Claude token. After that, **this PC's background service is turned off**, so only one copy syncs and runs the coach. The PC keeps `make dev` for development and the demo.

### Requirements

- **R14-C01** A step-by-step VM setup section in the self-hosting guide (account, VM, firewall, Tailscale, Docker, first start), written as you do it.
- **R14-C02** A check after setup: from outside the tailnet nothing answers on any port (an external port check), from the tailnet the app loads.
- **R14-C03** The move per D-C6, with a backup first and a row-count comparison after the restore.
- **R14-C04** `make deploy-update TAG=vX.Y.Z` on the VM: backup, checkout the tag, build, restart, health check; stops and keeps the running version if the build fails.

---

## Part D — This PC keeps a copy (optional, off by default)

### Decisions (recommended)

- **D-D1 — How the copy is made.** The cloud app makes its usual nightly backup (SQLite online backup, gzip, already built). This PC's app fetches the newest one over Tailscale from a new endpoint, `GET /api/backup/latest`, and saves it into its own backup folder as a normal backup. No new file format, and Restore already knows these files.
- **D-D2 — Off unless you set it up.** On the **cloud** side the endpoint is off unless `COPY_SHARE_KEY` is set. On **this PC** the feature is off unless `CLOUD_COPY_URL` and the same key are set. Someone running only locally or only in the cloud never sees it.
- **D-D3 — Protection.** Only reachable inside the tailnet, and it needs the shared key as a header (a long random string; a wrong key gets 404 and a log line). The copy carries the encrypted Google sign-in but not the key to open it (D-B3), and never the Claude token.
- **D-D4 — When.** Daily, at a set time after the cloud's nightly backup, plus a "Copy now" button in this PC's Settings → Backups → "Cloud copy" card (last copy, its size, next run). Keeps the last 14 daily copies and 6 monthly, the same rules as other backups. A failed copy shows on the card; after 2 days without a copy, a warning like the existing backup warning.
- **D-D5 — Using a copy: restore, or develop against it read-only (Q5, answered 2026-12-21).**
  - **Restore:** onto this PC (the existing Restore) or onto a new server if the VM is lost.
  - **Develop the next version against your real data: `make dev-copy`.** It unpacks the newest cloud copy into a scratch database (`backend/data/dev-copy.db`, git-ignored) and runs the dev backend on it with Google sync off and its own log folder. The next version (0.15) can change tables, write test journal entries and run the coach there. **Nothing is ever written back to the cloud**: the cloud copy is only read, and the scratch database is replaced on the next `make dev-copy`. This PC's own database and the scheduled copies are never touched.
  - Not done: pointing a local frontend at the cloud backend. That would write to your live data while you develop, which breaks "read-only".
  - Not done: a two-way merge (declined, option C).

- **D-D6 — Who fetches the copy, now that this PC's app is off (agreed with the user 2026-12-28).** Since the switch on 2026-12-27 the app no longer runs on this PC, so a job inside it would never run. This replaces D-D1's "this PC's app", and all of D-D4 except the retention rule:
  - **A small command plus a systemd user timer**, every hour. It asks for the newest backup and downloads only a new one, so about once a day. It runs without the app, and never contacts Google. After sleep it catches up by itself. It never uses SSH, which can ask for a browser approval.
  - **Its own folder**, `~/.local/share/fitbit-port/cloud-copies`, so this PC's old backups and the VM's copies never share a retention rule.
  - **A copy counts only after it is checked:** the checksum, then SQLite's own check on the unpacked file.
  - **The status is in the VM's app** (Settings → Backups): when another computer last saved a copy, and a warning after 2 days without the newest one. It is also visible on the phone, and still works when this PC is the broken part.
  - **`make copy-now`** replaces the "Copy now" button, because the VM can't reach into this PC. `make copy-on` and `make copy-off` switch the timer.
  - **Names:** the VM's key is `COPY_SHARE_KEY`. This PC uses `CLOUD_COPY_URL` and `CLOUD_COPY_KEY` (the same value), so setting up the copy here doesn't open the endpoint on this PC too.

### Requirements

- **R14-D01** `GET /api/backup/latest` (cloud), off without `COPY_SHARE_KEY`, streams the newest backup file.
- **R14-D02** The pull command, the hourly timer and the status in the VM's app, per D-D6. Off without `CLOUD_COPY_URL`. (Was: a job on this PC's 30-minute tick and a card in its Settings.)
- **R14-D03** Tests: off by default on both sides, wrong key refused, partial download never replaces a good copy, retention applied.
- **R14-D04** A real round trip: copy from the cloud, restore it on a throwaway copy on this PC, row counts match.
- **R14-D05** `make dev-copy` per D-D5; a test that it refuses to start on the real database path and with sync on.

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

## Part G — The MCP server through the tailnet (Q6, answered 2026-12-21)

### Background

- **The coach doesn't need this.** The backend starts its own private MCP server (stdio) inside its container each time the coach runs, so the coach's tools work the same in the cloud.
- **What does need it:** Claude Code and Claude Desktop on this PC use the `fitbit-port` MCP server (`make mcp`), which reads and writes **this PC's** database. After the move that database stops updating: the tools would show old data, and a journal entry or goal saved through them would land in the wrong copy.
- **Size: small.** The MCP library already in use can serve the same server over HTTP (`streamable_http_app()`), so it mounts inside the backend; no new container. About half a day to a day with tests and the guide.

### Decisions (recommended)

- **D-G1** The cloud backend serves the same MCP server at `/mcp` (streamable HTTP), inside the backend container. Same tools, prompts, resources and confirm-first writes as stdio.
- **D-G2** Off unless `MCP_SHARE_KEY` is set; needs the key as a header; reachable only through the tailnet (nginx passes `/mcp`). A separate key from the copy key, so each can be changed alone.
- **D-G3** Claude Code on this PC connects with `claude mcp add --transport http fitbit-port https://<vm>.<tailnet>.ts.net/mcp --header ...`; the guide covers Claude Desktop through a local bridge. `make mcp` (stdio, local database) stays for way 1 and for development.

### Requirements

- **R14-G01** `/mcp` per D-G1/D-G2; tests: off without the key, wrong key refused, tool list equals the stdio server's.
- **R14-G02** A real check from Claude Code on this PC against the cloud: read a day, save a journal entry, see it in the cloud app.
- **R14-G03** `docs/guides/mcp-server-setup.md` gains a "Cloud" section.

---

## Open questions

Answered 2026-12-21:

- **Q1 — Coach in Docker = Option B.** Not discussed separately; recommended yes (the bundled `claude`, a server-only `claude setup-token` token). The build first checks that the arm64 package bundles an arm64 `claude`. See D-B10.
- **Q3 — New versions onto the VM:** build on the VM from a release tag. See D-C7.
- **Q5 — The copy on this PC:** restore, plus read-only development with `make dev-copy`. Nothing is written back. See D-D5.
- **Q6 — MCP server:** not left out. MCP over HTTP through the tailnet, Part G.
- **Q8 — Release split:** yes, each deployable step is a new tagged version (the VM builds from tags):
  - **0.14.0:** Parts A and B. The app runs in Docker anywhere, checked on this PC.
  - **0.14.1:** Parts C, E and F. Live on Oracle, Google sign-in on the server, CI.
  - **0.14.2:** Parts D and G. This PC's copy, `make dev-copy`, MCP through the tailnet.

Also answered 2026-12-21, as recommended:

- **Q2 — Testing mode:** try Personal mode on a throwaway Google Cloud project during 0.14 (D-E2); move the real setup only if it works for the Health scopes.
- **Q4 — Redirect over `.ts.net`:** test it once and use it if Google accepts it; the SSH tunnel stays the documented fallback.
- **Q7 — PWA icon:** pick from 2–3 mockups (heart, sleep moon, monogram) at build time.

## Build order

1. **0.14.0:** Part A (app changes, checked locally and in the browser at 375/1512/1920, light and dark), then Part B on this PC (`make up`, smoke test, real coach check with a `setup-token` token).
2. **0.14.1:** Part F (CI builds and smoke-tests the containers), Part C (VM, Tailscale, hardening), the move (D-C6) with a backup first, Part E (sign-in on the server, Testing-mode decision).
3. **0.14.2:** Part D (this PC's copy, `make dev-copy`), Part G (MCP through the tailnet), once the cloud copy is the live one.

## Checks

- `make check` and `make e2e` pass; `docker compose up` on this PC passes the smoke test.
- The browser check (`ui-check.js`) for the banner and Settings changes; the PWA tried on your iPhone.
- From outside the tailnet: no port answers on the VM. From the tailnet: every page loads.
- A real coach chat, page note and digest on the VM.
- A real copy pulled to this PC and restored on a throwaway copy; `make dev-copy` runs on it.
- Claude Code on this PC reads and writes the cloud copy through `/mcp`.
- Way 1 (no Docker) still works after every part.
- No real health figures in this doc, the build log, the guide or the CHANGELOG.

## Out of scope

- An app login (only needed if the app is ever opened to other people; backlog 15).
- Cloudflare Tunnel, a domain name, a public address.
- Two-way sync or moving the live copy between hosts (options B and C, declined); writing from this PC's development setup to the cloud.
- Pushing images to a registry (D-C7).
- Push notifications and reminders (backlog 29; the PWA is the first step).
- The desktop app (deployment stage 5).
- Other coach providers or an API-key mode (backlog 3).

## Build log

### 0.14.0, Parts A and B (2026-12-21, branch `release-0.14`)

Commits: Part A `9be1d3f`, Part B `c328087` (local, not pushed, no version bump).

**Part A**
- **R14-A01:** `components/ServerBanner.tsx` + `lib/reachability.ts`. A failed query or mutation that isn't a 4xx starts a `/health` probe, and only a failed probe shows the banner. The probe repeats at 3, 6, 12 and then 30 s, plus on coming back online or visible, and a 60 s heartbeat runs while the tab is visible. Recovery refetches the page's data. The banner is a fixed overlay (`role="status"`) with no layout shift. **Found by the smoke test:** Vite didn't proxy `/health`, so in development the probe got `index.html` and the banner could never clear. Fixed in `vite.config.ts`.
- **R14-A02:** `backend/.env.example` lists every `Settings` field, plus a commented `CLAUDE_CODE_OAUTH_TOKEN`. A test checks that every field is in it.
- **R14-A03:** `PUBLIC_URL` fills the redirect URI and the frontend URL unless those are set explicitly, and is added to the allowed origins. The local defaults are unchanged.
- **R14-A04:** a guard test fails on `localhost` or `127.0.0.1` in `backend/app` or `frontend/src` outside `config.py` and `origins.py`.
- **R14-A05:** `DEPLOY_MODE=server` (`GET /api/app-info` tells the frontend).
  - **404 routes:** the service switch, the folder pick, check, apply and reset routes, every reveal, and the file pickers.
  - **Hidden in the UI:** the matching controls. Settings → Connection shows "Running on a server".
  - **TIMEZONE:** required, and must be a valid zone, or the backend refuses to start.
  - **Settings → History** no longer reads the service 404 as demo mode on a server.
- **R14-A06:** `POST /api/backup/restore/upload` and `POST /api/takeout/upload`.
  - **How they work:** the raw body is streamed to `<data dir>/uploads/` through a temp file. The limit is `UPLOAD_MAX_MB` (413 above it), and there is one file per kind.
  - **Restore and Takeout:** in server mode both upload, then go on into the existing check → confirm flow.
- **R14-A07:** the manifest, 192/512/maskable/Apple-touch icons and an offline-page-only `sw.js`. It handles page loads only, network first, and stores only `offline.html`; a test enforces that. It is registered in production builds only.
  - **Icon (Q7):** first built with **C · monogram as a placeholder**; on 2026-12-21 the user picked **B3 "Two leaves"** (two green leaves forming a heart on a light tile) from 13 options, all kept in `docs/design/icon-options.html`. The source is `frontend/scripts/icons/*.svg`; `make-icons.sh` re-renders the PNGs.
- **R14-A08:** Playwright (`frontend/e2e/smoke.spec.ts`) at phone (Pixel 7) and desktop (1512) widths, in the installed Google Chrome (no browser download).
  - **What it checks:** every page opens with no console error, Today shows its cards, and the banner shows on 502s and clears on Retry.
  - **`make e2e`:** runs against `make demo`.
  - **Allowed console errors:** web-font load failures, and `/api/service`'s intended 404 in demo and server mode.

**Part B**
- **R14-B01:** `backend/Dockerfile` and `frontend/Dockerfile`, with `.dockerignore` files that keep data, `.env`, tests and the venv out.
  - **Backend:** Python 3.12 slim (Debian), uv 0.13.9, non-root `app` (uid 10001), `HOME=/data/home`.
  - **Frontend:** Node 24 build stage, then nginx-unprivileged on 8080.
  - **Size:** the backend image is 1.16 GB, mostly the bundled `claude`; the web image is 83 MB.
- **R14-B02:** `compose.yaml`.
  - **Data and secrets:** one `fitbit-data` volume at `/data`, and a host `.env` (required; template `deploy/docker.env.example`).
  - **Network:** only `web` publishes a port, on `127.0.0.1:8080`.
  - **Running:** health checks on both containers, `restart: unless-stopped`, and `web` waits for a healthy backend.
- **R14-B03:** `frontend/nginx.conf`.
  - **Routing:** SPA fallback, with `/api`, `/auth`, `/sync` and `/health` proxied.
  - **Streaming:** `/api/chat` unbuffered; uploads streamed with a 4 GB nginx cap (the backend checks the real limit).
  - **Headers and caching:** security headers on every location (CSP, nosniff, frame DENY, Referrer-Policy, Permissions-Policy), gzip, immutable `/assets`, no-cache for `index.html`, `sw.js` and the manifest.
- **R14-B05, first part:** the arm64 `claude-agent-sdk` 0.2.190 wheel bundles an **arm64 glibc `claude`** (checked from the wheel), so Option B works on the Oracle VM. That is why the base is Debian, not Alpine. `make images-multiarch` builds both architectures.
- **R14-B06:** `docs/guides/self-hosting.md` covers the three ways to run it (D-B10). The README links it.
- **Smoke test against the containers (D-B7):** `make e2e-docker` runs `compose.yaml` + `deploy/compose.smoke.yaml` under its own project `fitbit-port-smoke`, on port 8090 with its own volume. It uses the demo's synthetic database, no secrets, and sync and the coach off, and removes everything afterwards. **6/6 passed.**
- **Checked by hand in the containers:**
  - **User and port:** it runs as uid 10001, and the port is bound to `127.0.0.1` only.
  - **Server mode:** `/api/app-info` says server, and `/api/service` answers 404.
  - **Coach binary:** the bundled `claude --version` runs (2.1.337).
  - **TIMEZONE:** an image started without it refuses to start.
  - **Banner on a real stop:** stopping the backend container made nginx answer 502, and the banner showed. After `start` it cleared by itself in about 3 s.

- **R14-B04, DONE 2026-12-21:** a real coach check in the container (demo database, the user's `claude setup-token` token in the host `.env`). The chat through nginx used `get_day` and streamed in pieces, not buffered; a Sleep page note and the morning digest were both written. **Found by this check:** the coach refused to start in Docker ("isn't installed"), because `_find_claude()` only looked on PATH and in `~/.local/bin`. It now falls back to the `claude` bundled in `claude-agent-sdk`, last, so an installed Claude Code (way 1) still wins. Test: `test_chat_find_claude.py`.

- **R14-A07, DONE 2026-12-21:** Add to Home Screen checked on the user's iPhone. The Docker test stack was served on the tailnet at port 8443 with `tailscale serve`. The icon works, and the app opens from it.

**Checks**
- **`make check`:** 1120 backend and 866 frontend tests pass, plus tsc and the build. **`make e2e`:** 6/6 pass.
- **ui-check at 375/1512/1920, light and dark:**
  - **Banner (real backend stop):** no contrast, overflow or tap-target problems, and layout shift ≤ 0.001.
  - **Server-mode Settings:** no contrast or overflow problems. The tap-target flags are form labels next to 44 px inputs, the same as the existing local-mode flags (Birth date and others).
  - **Settings layout shift:** about 0.1 on desktop and 0.65 on phone. It is the same in local mode on `release-0.13`, so it isn't new, and it isn't fixed here.

**Not done yet (needs the user)**
- **R14-B05:** the arm64 image built and smoke-tested under emulation needs QEMU binfmt installed on this PC (`tonistiigi/binfmt`, a privileged container that changes a kernel setting). Otherwise it is checked natively on the VM in 0.14.1.
- **Way 1:** `make dev` and the background service still work: the defaults are unchanged and the tests pass. The running service on :8000 has **not** been restarted onto `release-0.14`.

### 0.14.1, Parts C, E and F (2026-12-21 to 2026-12-27, branch `release-0.14`)

Commits: `9764a30` (CI, `make deploy-update`), `580c8d1`, `601c2ea`, `8e7733b` (guide), `4fb8dc4` (old chats). Test tags `v0.14.1-rc.1` and `v0.14.1-rc.2`; no release and no version bump yet.

**Part F**
- **R14-F01, DONE:** the `containers` job (amd64 build, compose up, Playwright smoke, down) and the arm64 build-only job. First runs on GitHub: both tags passed all four jobs.

**Part C**
- **R14-C01, DONE:** the guide's way 3, steps 1–7 and Updating, written while doing it. Steps 5–7 were run by hand with the same commands or their API equivalents, not replayed from the finished text.
- **The VM:** Always Free A1, 2 cores / 12 GB, Ubuntu 24.04, Singapore. Oracle had no capacity for four days; a retry loop got it on try 1205.
- **R14-C02, DONE 2026-12-27:** a connect scan of TCP 1–65535 on the public address, over the internet and not the tailnet: nothing open, nothing even refused. UDP wasn't scanned; Oracle's security list has no UDP ingress. From the tailnet the app loads, on this PC and the phone.
  - **D-C2, one exception:** the VM image's own firewall still allows port 22, as a way back in if Tailscale breaks. Oracle's security list blocks it.
- **R14-C03, DONE:** backup on this PC, uploaded and restored with the app's own Restore. All 28 tables compared by count and content: 27 identical, and `app_settings` differed by one backup setting that Restore leaves out by design.
  - **The switch (2026-12-27):** by then the VM was the copy in use, so nothing was copied again. A comparison found no user entry that existed only on this PC. Both sides were backed up, then this PC's service, phone server and Tailscale serve were turned off with the user's OK.
- **R14-C04, DONE:** `make deploy-update TAG=v0.14.1-rc.2` on the VM: backup, build, restart, healthy. The two failure paths were tested earlier in a scratch clone, not on the VM.
- **R14-B05, DONE:** native arm64 build, both containers healthy, the bundled `claude` runs and answers.
- **D-C5:** `unattended-upgrades` was already on in Oracle's Ubuntu image.

**Found and fixed:** continuing an old chat failed on the VM, because a backup doesn't hold Claude Code's session records. The coach now starts a new session with the chat's earlier messages (the newest 12,000 characters).

**Coach on the VM:** chats, page notes, the daily digest and the weekly review all ran there with no errors (the usage log, 2026-12-25 to 27).

**Part E**
- **Q4, answered 2026-12-23:** Google accepts a `.ts.net` redirect. The VM's sign-in works directly at its address, so R14-E01's tunnel is only the fallback; the tunnel itself wasn't tried.
- **R14-E02 / Q2, OPEN:** Personal mode still has to be tried on a throwaway Google Cloud project. Until then the client is in Testing mode, with a reconnect about every 7 days.

**Not done yet**
- Q2 (above).
- Backups stay on the VM's own disk until Part D; one copy was saved to this PC by hand.
- Claude Code on this PC still reads this PC's old database until Part G (done 2026-12-29).

### 0.14.2, Part D (2026-12-28, branch `release-0.14`)

- **R14-D01, DONE:** `GET /api/backup/latest` (`3deebbe`). `X-Copy-Key` header; the file name is the `ETag`, so a caller that has it gets 304; a SHA-256 header. A wrong, missing or too short key (under 32 characters) gives 404.
- **R14-D02, DONE per D-D6:** `app/cloud_copy.py` (standard library only), `deploy/fitbit-port-copy.{service.in,timer}`, `make copy-now`, `copy-on` and `copy-off`. `POST /api/backup/copied` lets the server's Settings → Backups show the last copy. A restore keeps the server's own copy status.
  - **Safety:** HTTPS only (except to this computer), redirects refused so the key can't leak, one run at a time, and a `.partial` file until the checksum and SQLite's check pass. When the server can't be reached it tries again after 20 and 60 seconds, then at the next hour.
  - **Load, measured on this PC with demo data:** a check with nothing new takes about 0.3 s of CPU and 38 MB of memory for a moment; a 1st download with its checks about 0.4 s. **With the VM's real backup:** 0.3 s of CPU for a check, 0.7 s for a download with its checks (1.3 s in all).
- **R14-D03, DONE:** `tests/test_cloud_copy_endpoint.py` and `tests/test_cloud_copy.py`.
- **R14-D04, on demo data:** a stand-in server → the real command → Restore into an empty app. All 28 tables have the same content, except the two copy-status settings written after the backup. **DONE with the VM's real backup (2026-12-28):** the copy made by this PC, restored into a throwaway app with Google unreachable, matches in all 28 tables. The throwaway app was deleted afterwards.
- **R14-D05, DONE:** `make dev-copy` and `app/dev_copy.py`. It refuses any database but `backend/data/dev-copy.db`, and refuses with sync on. The Google sign-in is removed from the scratch copy.
- **Browser:** the Settings card at 375, 1512 and 1920 wide, with no overflow or contrast failures. The layout shift on desktop (about 0.1) is the one already noted for 0.14.0.
- **Live since 2026-12-28, with the user's OK:** `v0.14.2-rc.1` on the VM, the key on both sides, the hourly timer on this PC. One fix after the tag, needed only on this PC: the check no longer leaves SQLite's empty `-wal` and `-shm` files in the copies folder.

### 0.14.2, Part G (2026-12-29, branch `release-0.14`)

- **R14-G01, DONE:** `app/mcp_http.py` serves the same server object as `make mcp` at `/mcp`, so the two can't drift apart. The key is `Authorization: Bearer <MCP_SHARE_KEY>`; off, too short, wrong or missing all give 404. Each request stands alone, so a server restart doesn't break a running Claude. nginx passes `/mcp`.
  - The MCP library switches on request logging for every library in the process, which would have put Google request addresses in the server's log. The app undoes that (tested).
- **Claude Desktop (D-G3):** `mcp_server/remote.py`, a stdio bridge using the MCP library already installed, instead of a third-party package. HTTPS only; the key stays in `backend/.env`. A lost connection fails one request and the bridge carries on.
- **Shared rules:** `app/share_key.py` (both server keys) and `app/server_link.py` (both commands on this PC).
- **R14-G02, DONE. On demo data:** the real containers and the real Claude Code, directly and through the bridge: read a day, saved a journal entry, and the app's API showed it. **With the VM (2026-12-29):** the real Claude Code, and the bridge started from Claude Desktop's own config, read the same day as the server; no key or a wrong key gives 404. The user then restarted Claude Desktop, logged a real journal entry there and saw it in the app. **DONE.**
- **R14-G03, DONE:** the "Cloud" section in `docs/guides/mcp-server-setup.md`.
- **Found, fixed separately (2026-12-29):** `log_journal` on a day that already has an entry set every habit it wasn't given back to "no" and emptied the note. It did this before Part G too. Omitted now means "keep".
- **Live since 2026-12-29, with the user's OK:** `v0.14.2-rc.3` on the VM (rc.2 was tagged but never deployed; rc.3 adds the journal fix), a separate key on both sides, Claude Code and Claude Desktop's config on this PC pointed at the VM.
