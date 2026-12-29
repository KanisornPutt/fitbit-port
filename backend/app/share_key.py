"""Keys that let another computer in (`COPY_SHARE_KEY`, `MCP_SHARE_KEY`): one rule for both."""

import logging
import secrets

logger = logging.getLogger(__name__)

MIN_CHARS = 32


def enabled(key: str) -> bool:
    return len(key.strip()) >= MIN_CHARS


def matches(sent: str, key: str, what: str) -> bool:
    """Is `sent` the configured key? Logs a refusal under the name `what`, never the key."""
    if not enabled(key):
        if key.strip():
            logger.warning("%s: the key is shorter than %s characters, so this is off", what, MIN_CHARS)
        return False
    if secrets.compare_digest(sent.encode(), key.strip().encode()):
        return True
    logger.warning("%s refused: wrong or missing key", what)
    return False
