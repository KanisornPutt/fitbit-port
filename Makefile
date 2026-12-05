.PHONY: dev sync mcp test install check service-install service-uninstall service-render

install:
	cd backend && uv sync --all-extras
	cd frontend && pnpm install

dev:
	cd backend && uv run uvicorn app.main:app --reload --port 8000

frontend:
	cd frontend && pnpm dev

sync:
	cd backend && uv run python -m app.sync

mcp:
	cd backend && uv run python -m mcp_server.server

test:
	cd backend && uv run pytest
	cd frontend && pnpm test

# Exactly what CI runs. Before publishing the repo or changing its visibility,
# also work through the README's "Before publishing" checklist.
check:
	cd backend && uv run pytest -q
	cd frontend && pnpm exec vitest run
	cd frontend && pnpm exec tsc -b
	cd frontend && pnpm exec vite build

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

service-uninstall:
	-systemctl --user stop $(SERVICE_NAME)
	-systemctl --user disable $(SERVICE_NAME)
	rm -f $(SERVICE_DIR)/$(SERVICE_NAME)
	systemctl --user daemon-reload
