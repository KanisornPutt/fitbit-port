from app.chat import claude_code as cc


def test_find_claude_prefers_installed_then_bundled(monkeypatch, tmp_path):
    """0.14 (D-B10): an installed Claude Code wins; with none (Docker), the copy bundled in
    claude-agent-sdk is used."""
    from app.config import settings

    monkeypatch.setattr(settings, "coach_claude_path", "")
    monkeypatch.setattr(cc.Path, "home", lambda: tmp_path)  # no ~/.local/bin/claude
    monkeypatch.setattr(cc.shutil, "which", lambda name: "/usr/bin/claude")
    assert cc._find_claude() == "/usr/bin/claude"

    monkeypatch.setattr(cc.shutil, "which", lambda name: None)
    bundled = tmp_path / "claude"
    monkeypatch.setattr(cc, "_bundled_claude", lambda: bundled)
    assert cc._find_claude() == str(bundled)

    monkeypatch.setattr(cc, "_bundled_claude", lambda: None)
    assert cc._find_claude() is None
