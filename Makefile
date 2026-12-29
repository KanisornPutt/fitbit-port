.PHONY: dev sync sleep-refetch mcp mcp-remote test eval install check demo demo-stop service-install service-uninstall service-render service-on service-off e2e e2e-docker up down images-multiarch deploy-update phone phone-off copy-now copy-on copy-off dev-copy

install:
	cd backend && uv sync --all-extras
	cd frontend && pnpm install

dev:
	cd backend && uv run uvicorn app.main:app --reload --port 8000

frontend:
	cd frontend && pnpm dev

sync:
	cd backend && uv run python -m app.sync

# R11-01: force the one-off re-fetch of stored sleep records (short awakenings). Calls the real
# Google API (GET only). The first sync after upgrading runs it by itself.
sleep-refetch:
	cd backend && uv run python -m app.sync.sleep_refetch

mcp:
	cd backend && uv run python -m mcp_server.server

# The same tools on your server's data, for Claude Desktop (R14-G02).
mcp-remote:
	cd backend && uv run python -m mcp_server.remote

test:
	cd backend && uv run pytest
	cd frontend && pnpm test

# Coach evaluation set (R4-20): ~10 questions through the real chat engine on the DEMO
# database. Spends a little plan usage, so it is never part of `check` or CI.
# EVAL_MODEL=opus make eval  /  make eval ARGS="--only sleep_last_night"
eval:
	cd backend && DATABASE_URL=sqlite:///$(CURDIR)/backend/data/demo.db COACH_ENABLED=true uv run python -m evals.run $(ARGS)

# Exactly what CI runs. Before publishing the repo or changing its visibility,
# also work through the README's "Before publishing" checklist.
check:
	cd backend && uv run pytest -q
	cd frontend && pnpm exec vitest run
	cd frontend && pnpm exec tsc -b
	cd frontend && pnpm exec vite build

# Demo mode (docs/guides/demo-mode.md): synthetic data, never Google, never the real
# database. Backend on :8001, frontend on :5174; the real stack on :8000/:5173 is left
# alone. Both run in the background; stop them with `make demo-stop`.
DEMO_DATA := $(CURDIR)/backend/data

demo:
	@if [ -f $(DEMO_DATA)/demo-backend.pid ] && kill -0 $$(cat $(DEMO_DATA)/demo-backend.pid) 2>/dev/null; then echo "Demo already running (make demo-stop first)"; exit 1; fi
	cd backend && uv run python scripts/seed_demo.py --out data/demo.db
	cd backend && DATABASE_URL=sqlite:///$(DEMO_DATA)/demo.db SYNC_ENABLED=false COACH_ENABLED=false BACKUP_DIR=$(DEMO_DATA)/demo-backups LOG_DIR=$(DEMO_DATA)/demo-logs \
		setsid uv run uvicorn app.main:app --port 8001 > data/demo-backend.log 2>&1 & echo $$! > $(DEMO_DATA)/demo-backend.pid
	cd frontend && VITE_API_TARGET=http://localhost:8001 \
		setsid pnpm exec vite --port 5174 --strictPort > $(DEMO_DATA)/demo-frontend.log 2>&1 & echo $$! > $(DEMO_DATA)/demo-frontend.pid
	@echo "Demo (synthetic data, sync and chat disabled): http://localhost:5174  (API on :8001)"
	@echo "Stop it with: make demo-stop"

# Stops only the sessions `make demo` started (setsid, found via the pid files); never touches :8000/:5173.
demo-stop:
	@for f in $(DEMO_DATA)/demo-backend.pid $(DEMO_DATA)/demo-frontend.pid; do \
		if [ -f $$f ]; then pkill -s $$(cat $$f) 2>/dev/null || true; fi; \
	done
	@echo "Demo stopped."

# Opt-in background service (systemd user unit). See docs/guides/background-service.md.
SERVICE_NAME := fitbit-port.service
SERVICE_DIR := $(HOME)/.config/systemd/user
SERVICE_RENDERED = sed -e 's|@REPO_DIR@|$(CURDIR)|g' -e 's|@UV_BIN@|$(shell command -v uv)|g' deploy/fitbit-port.service.in

# Print the unit that service-install would write (changes nothing).
service-render:
	@$(SERVICE_RENDERED)

service-install:
	@test -n "$(shell command -v uv)" || { echo "uv not found on PATH"; exit 1; }
	mkdir -p $(SERVICE_DIR)
	$(SERVICE_RENDERED) > $(SERVICE_DIR)/$(SERVICE_NAME)
	systemctl --user daemon-reload
	systemctl --user enable $(SERVICE_NAME)
	systemctl --user start $(SERVICE_NAME)
	@echo "Installed. Logs: journalctl --user -u fitbit-port -f"

# On/off, the same as the Settings switch: on = install if needed, enable at login and start; off = disable and stop.
service-on:
	@test -f $(SERVICE_DIR)/$(SERVICE_NAME) || $(MAKE) --no-print-directory service-install
	systemctl --user enable --now $(SERVICE_NAME)
	@echo "Background service on. Port 8000 must be free (stop make dev)."

service-off:
	systemctl --user disable --now $(SERVICE_NAME)
	@echo "Background service off. Start the app with make dev."

service-uninstall:
	-systemctl --user stop $(SERVICE_NAME)
	-systemctl --user disable $(SERVICE_NAME)
	rm -f $(SERVICE_DIR)/$(SERVICE_NAME)
	systemctl --user daemon-reload

# The built app for your phone (requirements-loading-screen.md): build it, then serve it on
# 127.0.0.1:4174 from a systemd user service; Tailscale serve points there. Run it again after
# code changes. It has its own folder, so `make check` never changes what the phone gets.
PHONE_SERVICE := fitbit-port-phone.service

phone:
	cd frontend && pnpm exec tsc -b && pnpm exec vite build --outDir dist-phone
	mkdir -p $(SERVICE_DIR)
	sed -e 's|@REPO_DIR@|$(CURDIR)|g' -e 's|@NODE_BIN@|$(shell command -v node)|g' deploy/fitbit-port-phone.service.in > $(SERVICE_DIR)/$(PHONE_SERVICE)
	systemctl --user daemon-reload
	systemctl --user enable $(PHONE_SERVICE)
	systemctl --user restart $(PHONE_SERVICE)
	@echo "Built app for the phone: http://127.0.0.1:4174"

phone-off:
	systemctl --user disable --now $(PHONE_SERVICE)
	@echo "Phone app server off."

# Copies of the server's backups on this computer (R14-D02). Set CLOUD_COPY_URL and
# CLOUD_COPY_KEY in backend/.env first. copy-on = fetch now and check every hour.
COPY_UNIT := fitbit-port-copy

copy-now:
	@cd backend && uv run python -m app.cloud_copy

copy-on: copy-now
	mkdir -p $(SERVICE_DIR)
	sed -e 's|@REPO_DIR@|$(CURDIR)|g' deploy/$(COPY_UNIT).service.in > $(SERVICE_DIR)/$(COPY_UNIT).service
	cp deploy/$(COPY_UNIT).timer $(SERVICE_DIR)/$(COPY_UNIT).timer
	systemctl --user daemon-reload
	systemctl --user enable --now $(COPY_UNIT).timer
	@echo "Hourly copy on. Log: journalctl --user -u $(COPY_UNIT)"

copy-off:
	systemctl --user disable --now $(COPY_UNIT).timer
	@echo "Hourly copy off. The copies already made are kept."

# Develop against your real data without touching it (R14-D05): unpacks the newest copy into
# backend/data/dev-copy.db (replaced every time) and runs the app on it, with sync off.
DEV_COPY_ENV := DATABASE_URL=sqlite:///$(CURDIR)/backend/data/dev-copy.db SYNC_ENABLED=false \
	LOG_DIR=$(CURDIR)/backend/data/dev-copy-logs BACKUP_DIR=$(CURDIR)/backend/data/dev-copy-backups

dev-copy:
	cd backend && $(DEV_COPY_ENV) uv run python -m app.dev_copy
	cd backend && $(DEV_COPY_ENV) uv run uvicorn app.main:app --reload --port 8000

# Smoke end-to-end test (R14-A08): Playwright in the installed Google Chrome against `make demo`
# (synthetic data, coach off). Starts the demo if it isn't running, and stops it again after.
e2e:
	@started=0; \
	if ! curl -sf -o /dev/null http://localhost:8001/health; then $(MAKE) --no-print-directory demo && started=1; \
		for i in $$(seq 1 60); do curl -sf -o /dev/null http://localhost:5174/ && curl -sf -o /dev/null http://localhost:8001/health && break; sleep 1; done; fi; \
	cd frontend && E2E_BASE_URL=http://localhost:5174 pnpm exec playwright test; rc=$$?; \
	cd $(CURDIR); if [ $$started = 1 ]; then $(MAKE) --no-print-directory demo-stop; fi; exit $$rc

# The same smoke test against the built containers (D-B7): its own compose project and
# volume (fitbit-port-smoke, nginx on 127.0.0.1:8090), the demo's synthetic database, no
# secrets, sync and coach off. Removes its containers and volume afterwards.
SMOKE := docker compose -p fitbit-port-smoke -f compose.yaml -f deploy/compose.smoke.yaml
SMOKE_SEED_DIR := $(CURDIR)/backend/data/smoke-seed
e2e-docker:
	mkdir -p $(SMOKE_SEED_DIR)
	cd backend && uv run python scripts/seed_demo.py --out $(SMOKE_SEED_DIR)/demo.db
	chmod 777 $(SMOKE_SEED_DIR) && chmod 666 $(SMOKE_SEED_DIR)/demo.db
	SMOKE_SEED_DIR=$(SMOKE_SEED_DIR) $(SMOKE) up -d --build --wait
	@cd frontend && E2E_BASE_URL=http://localhost:8090 pnpm exec playwright test; rc=$$?; \
	cd $(CURDIR) && SMOKE_SEED_DIR=$(SMOKE_SEED_DIR) $(SMOKE) down -v; exit $$rc

# Docker (ways 2 and 3 in docs/guides/self-hosting.md). Secrets come from ./.env (chmod 600).
up:
	@test -f .env || { echo "No .env next to compose.yaml. Run: cp deploy/docker.env.example .env && chmod 600 .env, then fill it in."; exit 1; }
	docker compose up -d --build
	@echo "FitBit Port in Docker: http://localhost:$${WEB_PORT:-8080}  (make down to stop; data stays in the fitbit-data volume)"

down:
	docker compose down

# On the server (R14-C04): backup, check out a release tag, build, restart, health check.
# Keeps the running version if the build or the start fails. See deploy/update.sh.
deploy-update:
	bash deploy/update.sh $(TAG)

# Build both images for amd64 (this PC) and arm64 (the Oracle VM) without running them (D-B8).
# Needs a buildx builder that can do arm64 (QEMU binfmt, or a native arm64 machine).
PLATFORMS ?= linux/amd64,linux/arm64
images-multiarch:
	docker buildx build --platform $(PLATFORMS) -t fitbit-port-backend:multiarch backend
	docker buildx build --platform $(PLATFORMS) -t fitbit-port-web:multiarch frontend
