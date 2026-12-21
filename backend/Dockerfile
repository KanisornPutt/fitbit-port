# FitBit Port backend image (release 0.14, R14-B01). FastAPI + the sync scheduler + the MCP
# server + the `claude` CLI that ships inside the claude-agent-sdk wheel (Option B, D-B10).
# Builds for amd64 and arm64 (the arm64 wheel bundles an arm64 `claude`, so the base must be
# glibc: Debian slim, not Alpine). Secrets never enter the image; they come from the host .env.

ARG PYTHON_VERSION=3.12
FROM ghcr.io/astral-sh/uv:0.13.9 AS uv

FROM python:${PYTHON_VERSION}-slim-bookworm AS build
COPY --from=uv /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never UV_PROJECT_ENVIRONMENT=/app/.venv
WORKDIR /app
# Dependencies first, so a code change doesn't reinstall them.
COPY pyproject.toml uv.lock ./
RUN --mount=type=cache,target=/root/.cache/uv uv sync --frozen --no-dev --no-install-project
COPY app ./app
COPY mcp_server ./mcp_server
RUN --mount=type=cache,target=/root/.cache/uv uv sync --frozen --no-dev

FROM python:${PYTHON_VERSION}-slim-bookworm
# A fixed non-root user; /data (the one volume, D-B2) belongs to it.
RUN groupadd --system --gid 10001 app \
 && useradd --system --uid 10001 --gid app --home-dir /data/home --no-create-home app \
 && mkdir -p /data /app/data && chown app:app /data /app/data
WORKDIR /app
COPY --from=build --chown=root:root /app /app
ENV PATH=/app/.venv/bin:$PATH \
    PYTHONUNBUFFERED=1 \
    HOME=/data/home \
    DEPLOY_MODE=server \
    DATABASE_URL=sqlite:////data/fitbit.db \
    BACKUP_DIR=/data/backups \
    LOG_DIR=/data/logs
USER app
VOLUME ["/data"]
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["python", "-c", "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=4).status == 200 else 1)"]
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers", "--forwarded-allow-ips", "*"]
