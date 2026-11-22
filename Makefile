.PHONY: dev sync mcp test install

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
