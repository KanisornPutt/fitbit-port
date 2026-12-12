"""RL-03: nothing personal in the logs. Scans every logger call in app/ and mcp_server/ and
fails on arguments that look like secrets, health values or free text (chat, journal, notes).

A log line may carry data types, dates, counts, error codes, IDs, file paths and exception
text. If this test flags a call that is really safe, rename the variable rather than
widening the allow-list."""

import ast
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SOURCES = [ROOT / "app", ROOT / "mcp_server"]
LOG_METHODS = {"debug", "info", "warning", "error", "exception", "critical", "log"}

# Any part of an argument (a name, an attribute or a subscript key) matching one of these fails.
RISKY_EXACT = {
    "content", "message", "messages", "payload", "text", "body", "answer", "reply", "prompt",
    "note", "notes", "journal", "entry", "value", "values", "record", "records", "row", "rows",
    "headers", "params", "data",
}
RISKY_SUBSTRINGS = ("token", "secret", "password", "credential", "api_key", "cookie", "authorization")


def _risky(name: str) -> bool:
    low = name.lower()
    return low in RISKY_EXACT or any(s in low for s in RISKY_SUBSTRINGS)


def _subscript_parents(node: ast.AST) -> set[int]:
    """ids of Name nodes that are only the object of a safe subscript, like note["id"]."""
    safe = set()
    for n in ast.walk(node):
        key = _key(n)
        if key and not _risky(key) and isinstance(n.value, ast.Name):
            safe.add(id(n.value))
    return safe


def _log_calls(tree: ast.AST):
    for n in ast.walk(tree):
        if (
            isinstance(n, ast.Call)
            and isinstance(n.func, ast.Attribute)
            and n.func.attr in LOG_METHODS
            and isinstance(n.func.value, ast.Name)
            and n.func.value.id in {"logger", "log", "logging"}
        ):
            yield n


def _key(n: ast.AST) -> str | None:
    if isinstance(n, ast.Subscript) and isinstance(n.slice, ast.Constant) and isinstance(n.slice.value, str):
        return n.slice.value
    return None


def find_risky_log_calls(source: str, filename: str = "<src>") -> list[str]:
    problems = set()
    for call in _log_calls(ast.parse(source)):
        args = call.args[1:] + [kw.value for kw in call.keywords if kw.arg not in {"exc_info", "stack_info", "stacklevel"}]
        for arg in args:
            safe = _subscript_parents(arg)
            for n in ast.walk(arg):
                if isinstance(n, ast.Name):
                    part = None if id(n) in safe else n.id
                elif isinstance(n, ast.Attribute):
                    part = n.attr
                else:
                    part = _key(n)
                if part and _risky(part):
                    problems.add(f"{filename}:{call.lineno} logs {part!r}")
    return sorted(problems)


def test_no_log_call_passes_personal_data_or_secrets():
    problems = []
    count = 0
    for folder in SOURCES:
        for path in folder.rglob("*.py"):
            src = path.read_text()
            count += sum(1 for _ in _log_calls(ast.parse(src)))
            problems += find_risky_log_calls(src, str(path.relative_to(ROOT)))
    assert count >= 30, "the scan found almost no logger calls; is it still looking in the right place?"
    assert problems == []


def test_the_scan_catches_a_planted_token():
    assert find_risky_log_calls('logger.info("refreshed %s", token)')
    assert find_risky_log_calls('logger.warning("x %s", creds.access_token)')
    assert find_risky_log_calls('logger.info("saved %s", note["text"])')
    assert find_risky_log_calls('logger.info("reply %s", reply)')


def test_the_scan_allows_ids_paths_and_codes():
    assert not find_risky_log_calls('logger.info("morning digest saved (note %s)", note["id"])')
    assert not find_risky_log_calls('logger.warning("sync failed for %s: %s", job.data_type, exc)')
    assert not find_risky_log_calls('logger.info("database backup written: %s", path)')
