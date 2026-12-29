"""Rules for the commands on this computer that call your FitBit Port server with a key."""

import ipaddress
from urllib.parse import urlsplit


class LinkError(Exception):
    """A setting is missing or unsafe. Plain words, never the key."""


def _this_computer(host: str | None) -> bool:
    try:
        return ipaddress.ip_address(host or "").is_loopback
    except ValueError:
        return False


def checked_url(url: str, key: str, url_name: str, key_name: str) -> str:
    """The server's address without a trailing slash; the key only ever travels over HTTPS."""
    url = url.strip().rstrip("/")
    parts = urlsplit(url)
    if parts.scheme != "https" and not (parts.scheme == "http" and _this_computer(parts.hostname)):
        raise LinkError(f"{url_name} must start with https://")
    if not key.strip():
        raise LinkError(f"{key_name} is empty")
    return url
