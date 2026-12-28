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
- **Phone access:** `make phone` builds the app and serves it on `127.0.0.1:4174` (a systemd user service that starts at login). Then run `tailscale serve --bg --https=443 http://127.0.0.1:4174` and add your `https://<pc>.<tailnet>.ts.net` address to `ALLOWED_ORIGINS` in `backend/.env` (keep the localhost defaults in the list) and restart the backend. Run `make phone` again after updating the code; `make phone-off` stops it.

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

The same containers as way 2, on an always-on server, reached only through your Tailscale network. This guide uses an **Oracle Cloud Always Free** ARM VM; any Linux server with Docker works the same way from step 3 on. Written as it was done, for release 0.14.1.

The shape:

- **Nothing open to the internet.** No inbound ports at all; SSH only through `tailscale ssh`.
- **Tailscale serve** in front of nginx, so the app is at `https://<server>.<tailnet>.ts.net` on your own devices only. **Never Funnel.**
- **Updates** come from release tags: the server keeps a clone of the repo and builds the images itself (`make deploy-update TAG=vX.Y.Z`).
- **Both CPU types:** the images build for amd64 and arm64. On an ARM server they build natively. To check an arm64 build from an x86 PC (it needs QEMU emulation in Docker), run `make images-multiarch`.

### Step 1. Accounts first, with two-step login

These accounts are the real keys to the server: whoever gets into one of them gets around everything else. Before the server holds anything, turn on two-step login on each:

- **Google** (your Google account: myaccount.google.com → Security → 2-Step Verification). This also protects Tailscale if you sign in to Tailscale with Google.
- **GitHub** (Settings → Password and authentication → Two-factor authentication). Same for Tailscale if you sign in with GitHub.
- **Tailscale:** it uses the sign-in of the account you log in with (Google, GitHub, …), so the two above cover it.
- **Oracle Cloud:** set up while signing up (below); Oracle asks for an authenticator app.

Then sign up at **cloud.oracle.com** → *Sign up* (Free Tier):

- **Home region:** chosen once and can't be changed, and **Always Free compute only exists in the home region** (a VM in any other region you subscribe to later is billed). Pick one near you (for Thailand: *Singapore*, `ap-singapore-1`; it has a single availability domain). Always Free ARM capacity is per region and often runs out; see step 2.
- **Card:** Oracle asks for a card to check you're a person. Always Free resources aren't charged.
- **Two-step login:** install an authenticator app (Oracle Mobile Authenticator, or any TOTP app) and finish the MFA setup Oracle asks for.
- **The card stays.** Oracle won't let an account remove its only card. To be warned of any charge, add a budget once Billing is open (it can take a while after sign-up: "account provisioning is in progress"): *Billing & Cost Management → Budgets → Create budget*, amount 1 (in your billing currency), alert at 1%. It emails you if anything ever costs money.
- **Free Tier or Pay As You Go.** You can see you're on Free Tier because the shape picker offers *Upgrade*. Upgrading (*Billing & Cost Management → Upgrade and manage payment*) keeps everything Always Free free, but anything beyond the free allowance is then charged. It's worth it here for two reasons: PAYG accounts get A1 capacity much more easily, and Oracle can reclaim an *idle* Always Free VM on a Free Tier account (this app is idle most of the day) but not on PAYG. The upgrade puts a temporary hold of about US$100 on the card, released by the bank after a few days. It asks for tax details: as a private person who isn't VAT-registered, choose *Individual* and tax status *Not registered*. Set the budget alert first.

### Step 2. Create the VM

First make an SSH key on your own computer. It's only used once, to log in before Tailscale is set up; after step 3 public SSH is closed and the key can be deleted.

```bash
ssh-keygen -t ed25519 -f ~/.ssh/oracle_fitbit -N "" -C "fitbit-vm-bootstrap"
```

**Make the network first.** The network that the create-instance form makes on the fly can come out without a public subnet (the public IP toggle then stays greyed out with "You must select a public subnet"). Oracle's wizard makes it properly: **☰ → Networking → Virtual cloud networks → Actions → Start VCN Wizard → Create VCN with Internet Connectivity**, name `fitbit-vcn`, keep the defaults, *Create*. That gives a public subnet, an internet gateway and routes. Its default security list lets in SSH (port 22) only; step 3 removes that too.

Then: **☰ → Compute → Instances → Create instance.**

- **Name:** `fitbit-port`.
- **Image:** *Change image* → **Canonical Ubuntu 24.04** (the plain one, not "Minimal"). Oracle picks the aarch64 build to match the shape.
- **Shape:** *Change shape* → *Ampere* → **VM.Standard.A1.Flex**, **2 OCPUs, 12 GB memory**. It should say *Always Free-eligible*. (That is the whole free ARM allowance: 1,500 OCPU-hours and 9,000 GB-hours a month, which is 2 OCPUs / 12 GB running nonstop. On Pay As You Go, a bigger VM or a second ARM one is billed. Limits checked December 2026 in [Oracle's Always Free docs](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm).)
- **Security:** leave *Shielded instance* (Secure Boot, Measured Boot, TPM) off.
- **Networking:** *Select existing virtual cloud network* → `fitbit-vcn`, *Select existing subnet* → the **public** subnet, and turn **Automatically assign public IPv4 address** on. The VM needs it to reach the internet (Tailscale, Docker Hub, GitHub, Google, Anthropic). Nothing will listen on it once step 3 is done. IPv6 off.
- **SSH keys:** *Paste public keys* and paste the one line from `cat ~/.ssh/oracle_fitbit.pub` (or *Upload public key files*; on Linux the file dialog hides `.ssh`, press Ctrl+H). Don't let Oracle generate a key pair.
- **Boot volume:** the default (about 47 GB) is fine; up to 200 GB in total is free. Leave in-transit encryption on.
- **Review:** check the shape (2 OCPU, 12 GB), the image, **Public IPv4 address: Yes** and one SSH key. Then *Save as stack* (so a retry doesn't mean filling in the form again) and **Create**. It takes a minute or two to reach *Running*. Note the *Public IP address*.

**"Out of capacity for shape VM.Standard.A1.Flex"** is the usual answer, sometimes for days: the region has no free ARM hosts right now. Failed tries cost nothing. What helps:

- In a region with more than one availability domain, try another one. (Singapore has only AD-1.)
- Try again at quiet times (early morning, weekends). A smaller shape (1 OCPU / 6 GB) fits gaps more often and can be resized later.
- Upgrade to Pay As You Go (step 1).
- Let a script retry. With the OCI CLI (`uvx --from oci-cli oci`, no install needed) and an API key (*Profile → My profile → API keys → Add API key*; keep the private key in `~/.oci` with `chmod 600`, never share it), launch the instance every couple of minutes until it works:

  ```bash
  oci compute instance launch --compartment-id <tenancy-ocid> --availability-domain <ad-name> \
    --display-name fitbit-port --shape VM.Standard.A1.Flex --shape-config '{"ocpus":2,"memoryInGBs":12}' \
    --image-id <ubuntu-24.04-aarch64-image-ocid> --subnet-id <public-subnet-ocid> --assign-public-ip true \
    --ssh-authorized-keys-file ~/.ssh/oracle_fitbit.pub
  ```

  The values are in the saved stack (*Resource Manager → Stacks → your stack → View Terraform configuration*). Every two minutes is far below Oracle's limits; re-applying the *stack* in a loop instead runs into "Too many requests" (429) quickly. Check that no instance with that name exists before each try, so you never get two. Delete the API key once the VM exists.

Check you can log in (Ubuntu images use the user `ubuntu`):

```bash
ssh -i ~/.ssh/oracle_fitbit ubuntu@<public-ip>
```

### Step 3. Tailscale, then close public SSH

After this step nothing on the server is reachable from the internet, only from your own Tailscale devices.

1. On the VM, install Tailscale and join your network. `--ssh` lets Tailscale handle the logins, so no SSH key is needed later:

   ```bash
   curl -fsSL https://tailscale.com/install.sh | sh
   sudo tailscale up --ssh --hostname=fitbit-vm
   ```

2. Open the link it prints and sign in with the account your other devices use. In the [admin page](https://login.tailscale.com/admin/machines), open the VM's **⋯** menu and choose **Disable key expiry**. Otherwise it drops off your network after about six months.
3. From your PC, log in over Tailscale:

   ```bash
   ssh ubuntu@fitbit-vm
   ```

   The first time, it prints a link to confirm in the browser. Tailscale asks again now and then (every 12 hours by default). If the command seems to hang, look for that link.
4. **Only when that login works**, close port 22. In the Oracle console: *Networking → Virtual cloud networks → your VCN → Security → Default Security List*, then delete the ingress rule with source `0.0.0.0/0`, TCP, port 22. Leave the two ICMP rules; they open no service.
5. Check from your PC. The first command must time out, the second must still log in:

   ```bash
   ssh -o ConnectTimeout=5 -i ~/.ssh/oracle_fitbit ubuntu@<public-ip>
   ssh ubuntu@fitbit-vm
   ```

6. Delete the Oracle API key if you made one for the retry loop (*your profile → API keys*).

**Locked out?** Add the port 22 rule back in the Oracle console, log in with the SSH key from step 2, and fix Tailscale. Keep that key for this.

### Step 4. Docker, and read access to the repo

All of this runs on the VM (`ssh ubuntu@fitbit-vm`).

1. Install Docker Engine and the Compose plugin from Docker's own source (Ubuntu's version is older):

   ```bash
   sudo install -m 0755 -d /etc/apt/keyrings
   sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
   echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo $VERSION_CODENAME) stable" | sudo tee /etc/apt/sources.list.d/docker.list
   sudo apt-get update
   sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin make git
   sudo usermod -aG docker ubuntu
   ```

   Log out and in again, so the last line takes effect.

2. Cap the container logs, which otherwise grow until the disk is full:

   ```bash
   echo '{ "log-driver": "json-file", "log-opts": { "max-size": "10m", "max-file": "3" } }' | sudo tee /etc/docker/daemon.json
   sudo systemctl restart docker
   docker run --rm hello-world
   ```

3. Make a key that can only read the repo:

   ```bash
   ssh-keygen -t ed25519 -N '' -C fitbit-vm-deploy -f ~/.ssh/fitbit_deploy
   cat ~/.ssh/fitbit_deploy.pub
   ```

   On GitHub, open the repo's *Settings → Deploy keys → Add deploy key*, paste the line, and leave **Allow write access** off. The VM can then download releases but never change the repo.

Security updates need nothing: Ubuntu's Oracle image has `unattended-upgrades` on (`systemctl is-enabled unattended-upgrades`). The image's own firewall also refuses everything except port 22, which step 3 closed at Oracle's side.

### Step 5. Settings and first start

1. Tell Git on the VM to use the key, then download the app. Pick the newest tag from the repo's tag list:

   ```bash
   printf 'Host github.com\n  IdentityFile ~/.ssh/fitbit_deploy\n  IdentitiesOnly yes\n' >> ~/.ssh/config
   git clone git@github.com:<you>/fitbit-port.git ~/fitbit-port
   cd ~/fitbit-port && git checkout <tag>
   cp deploy/docker.env.example .env && chmod 600 .env
   ```

2. Fill in `.env` (`nano .env`):
   - `TIMEZONE`: yours, for example `Asia/Bangkok`.
   - `PUBLIC_URL`: `https://<vm>.<tailnet>.ts.net`, with no slash at the end.
   - `TOKEN_ENCRYPTION_KEY`: `python3 -c 'import os,base64;print(base64.urlsafe_b64encode(os.urandom(32)).decode())'`
   - `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`: the same values as on your PC.
   - `CLAUDE_CODE_OAUTH_TOKEN`: run `claude setup-token` on your PC and paste the result. Make a new one for the server, so you can revoke it on its own.
3. Start it:

   ```bash
   docker compose up -d --build --wait
   curl http://127.0.0.1:8080/health
   ```

4. Give it its private address. Use `serve`, never `funnel`, which would make it public:

   ```bash
   sudo tailscale serve --bg --https=443 http://127.0.0.1:8080
   ```

   `https://<vm>.<tailnet>.ts.net` now opens on your Tailscale devices only.

### Step 6. Move your data

1. On your PC, make a backup: *Settings → Backups → Back up now*.
2. Open the server's address, then *Settings → Backups → Restore a backup*, and upload that file. Do this **before** signing in to Google there. Backup settings (folder, time, warnings) aren't carried over, so check them.
3. In the Google Cloud Console, add `https://<vm>.<tailnet>.ts.net/auth/callback` to your web client's redirect URIs. Then press **Connect** on the server and use the same Google account.
4. Ask the coach something. Old chats carry on too: Claude's own session records stay on the old machine, so the coach starts a new one from the chat's messages.
5. Turn off the copy on your PC, so that only one syncs:

   ```bash
   make service-off
   ```

From now on, write journal entries, goals and chats on the server only. A later restore replaces everything there.

If the server's own address ever stops working for sign-in, use a tunnel (not tried yet): `ssh -L 8080:127.0.0.1:8080 ubuntu@<vm>`, with `PUBLIC_URL=http://localhost:8080` in `.env` for as long as it takes and `http://localhost:8080/auth/callback` in the Google client.

### Step 7. Check it from outside

From a computer that reaches the server's **public** address over the internet:

```bash
nmap -Pn -p- <public-ip>
```

No port may be open. The app must load at its `.ts.net` address on a Tailscale device, and not on one with Tailscale off.

### Updating

On the VM:

```bash
cd ~/fitbit-port && make deploy-update TAG=<tag>
```

It backs up the database, builds the tag and restarts. If the build or the health check fails, it goes back to the version that was running. Once the new version works, clear the old one to save space (about 3 GB):

```bash
docker rmi fitbit-port-backend:previous fitbit-port-web:previous
docker builder prune -f
```

### Keep a copy on your own computer

The nightly backups are on the same disk as the database, so if the server is lost, they are too. Your computer can fetch each new one by itself. It checks once an hour while it is on, and downloads only when there is a new backup.

1. Make a key: `python3 -c "import secrets; print(secrets.token_urlsafe(32))"`
2. On the server, put it in `.env` as `COPY_SHARE_KEY=...`, then `docker compose up -d`.
3. On your computer (Linux with systemd, repo cloned and `make install` done), put these in `backend/.env`:

   ```
   CLOUD_COPY_URL=https://<vm>.<tailnet>.ts.net
   CLOUD_COPY_KEY=<the same key>
   ```

4. Fetch the first copy and turn the hourly check on:

   ```bash
   make copy-on
   ```

- **Where they are:** `~/.local/share/fitbit-port/cloud-copies`. The newest 14 are kept, plus one a month for 6 months. Each download is checked before it counts.
- **Is it working?** The server's *Settings → Backups* shows when the last copy was saved, and warns after 2 days without a new one. The log is `journalctl --user -u fitbit-port-copy`.
- **By hand:** `make copy-now`. **Off:** `make copy-off`, which keeps the copies.
- **If the server is lost:** set up a new one (steps 2 to 5) and restore the newest copy there (step 6). The copy holds the Google sign-in in encrypted form, but not its key. Keep `TOKEN_ENCRYPTION_KEY` somewhere safe, or simply connect to Google again.

**Develop against your real data:** `make dev-copy` unpacks the newest copy into a scratch database and runs the app on it at port 8000, with Google sync off. Nothing you do there reaches the server or the copies, and the next `make dev-copy` starts afresh.

---

## Reference

- `compose.yaml`: the two services, the volume, health checks, restart policy, nginx on `127.0.0.1`.
- `backend/Dockerfile`: Python 3.12 slim (Debian, because the bundled `claude` needs glibc), `uv`, non-root user `app` (uid 10001), `HOME=/data/home`.
- `frontend/Dockerfile` and `frontend/nginx.conf`: the Vite build served by nginx-unprivileged on 8080. It does SPA fallback to `index.html` and proxies `/api`, `/auth`, `/sync` and `/health`. The chat stream is unbuffered, and uploads are streamed. It also adds security headers and gzip.
- `deploy/docker.env.example`: the host `.env` template. `backend/.env.example` lists every setting.
- The PWA: open the app on your phone, then Share → Add to Home Screen. It opens full screen. The service worker only shows an offline page when the server can't be reached. It never stores API answers, so no health data is kept by the browser on the phone.
