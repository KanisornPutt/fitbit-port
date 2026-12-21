"""Which web origins may send data-changing requests (the cross-site write guard in
`app.main`). Set with `ALLOWED_ORIGINS` in `.env` (RA-01, release 0.12.1)."""

import logging
import re

logger = logging.getLogger(__name__)

# Used when ALLOWED_ORIGINS is unset or blank (D-A1): the dev frontend (:5173), `make demo`
# (:5174), the demo-check launch config (:5175, D-A3) and the backend's own pages (:8000).
DEFAULT_ALLOWED_ORIGINS = tuple(
    f"http://{host}:{port}"
    for port in (5173, 5174, 5175, 8000)
    for host in ("localhost", "127.0.0.1")
)

# scheme://host[:port] with nothing after it. Hosts: names, IPv4 or a bracketed IPv6.
_ORIGIN_RE = re.compile(r"^https?://(\[[0-9A-Fa-f:.]+\]|[A-Za-z0-9.-]+)(:\d{1,5})?$")


def parse_allowed_origins(raw: str, frontend_url: str, extra: str = "") -> frozenset[str]:
    """The allowed set: the `raw` comma-separated list (or the default list when blank),
    always plus `frontend_url` (D-A2) and `extra` (`PUBLIC_URL`, when set). Malformed items are skipped with a warning (RA-02)."""
    items = [item.strip().rstrip("/") for item in raw.split(",")]
    items = [item for item in items if item]
    if not items:
        items = list(DEFAULT_ALLOWED_ORIGINS)
    allowed = set()
    for item in items:
        if _ORIGIN_RE.match(item):
            allowed.add(item)
        else:
            logger.warning("ALLOWED_ORIGINS: skipped %r (expected http(s)://host[:port])", item)
    allowed.add(frontend_url.strip().rstrip("/"))
    if extra.strip():
        allowed.add(extra.strip().rstrip("/"))
    return frozenset(allowed)
