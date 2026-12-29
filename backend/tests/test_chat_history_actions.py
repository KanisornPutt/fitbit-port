"""Chat history (R4-15) and confirm-first writes (R4-14) through POST /api/chat with a
scripted fake engine. No Claude calls; temp database only."""

import asyncio
import json
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from app.api.chat import get_engine
from app.chat import actions, service
from app.chat.engine import (
    ChatRequest,
    ConfirmEvent,
    DoneEvent,
    ErrorEvent,
    RunStats,
    TokenEvent,
    ToolEvent,
)
from app.config import settings
from app.db import session as db_session
from app.main import app


class FakeEngine:
    def __init__(self, events, block: asyncio.Event | None = None):
        self.events, self.block, self.requests = events, block, []

    async def run(self, request):
        self.requests.append(request)
        for ev in self.events:
            if self.block is not None:
                await self.block.wait()
            yield ev


@pytest.fixture(autouse=True)
def _reset(tmp_db, monkeypatch):
    service._active = 0
    monkeypatch.setattr(settings, "coach_enabled", True)
    yield
    app.dependency_overrides.clear()


def use(engine) -> TestClient:
    app.dependency_overrides[get_engine] = lambda: engine
    return TestClient(app)


def sse(text):
    out = []
    for block in text.strip().split("\n\n"):
        lines = block.split("\n")
        out.append((lines[0][7:], json.loads(lines[1][6:])))
    return out


def done(session="sess-1"):
    return DoneEvent(session, 2, stats=RunStats(num_turns=2))


def rows(sql, *params):
    with db_session.get_connection() as conn:
        return conn.execute(sql, params).fetchall()


def chat(client, events=None, **body):
    resp = client.post("/api/chat", json={"message": "hello", **body})
    assert resp.status_code == 200
    return sse(resp.text)


def propose(kind, details, text="Proposed."):
    return FakeEngine([ToolEvent("get_goals", ""), ConfirmEvent(kind, details), TokenEvent(text), done()])


# --- confirm-first writes --------------------------------------------------------------


def test_write_call_emits_confirm_and_writes_nothing():
    client = use(propose("save_coach_note", {"note": "In bed by 1 AM on weeknights", "kind": "try"}))
    events = chat(client)
    assert [e for e, _ in events] == ["tool", "confirm", "token", "done"]
    c = events[1][1]
    assert c["kind"] == "save_coach_note" and c["before"] is None
    assert c["summary"] == "Save to Coach notes as a try: In bed by 1 AM on weeknights"
    assert c["after"]["note"] == "In bed by 1 AM on weeknights" and c["after"]["kind"] == "try"
    assert c["details"] == {"note": "In bed by 1 AM on weeknights", "kind": "try"}
    assert c["action_id"]
    assert rows("SELECT * FROM coach_notes") == []  # nothing written
    (a,) = rows("SELECT id, status, kind, conversation_id FROM chat_actions")
    assert a[0] == c["action_id"] and a[1] == "pending" and a[2] == "save_coach_note"
    assert a[3] == events[-1][1]["conversation_id"]


def test_confirm_saves_a_note_with_source_chat():
    client = use(propose("save_coach_note", {"note": "Walk after dinner", "kind": "try"}))
    action_id = chat(client)[1][1]["action_id"]
    resp = client.post(f"/api/chat/actions/{action_id}/confirm")
    assert resp.status_code == 200 and resp.json()["status"] == "done"
    result = resp.json()["result"]
    assert result["note"] == "Walk after dinner" and result["source"] == "chat"
    assert result["kind"] == "try" and result["status"] == "open"
    assert rows("SELECT note, source, kind FROM coach_notes") == [("Walk after dinner", "chat", "try")]
    assert rows("SELECT status, decided_at FROM chat_actions")[0][0] == "done"


def test_confirm_changes_a_goal_and_shows_before_after():
    with db_session.get_connection() as conn:
        conn.execute("INSERT INTO goals (metric, target, created_at) VALUES ('steps', 8000, '2026-01-01')")
        conn.commit()
    client = use(propose("set_goal", {"metric": "steps", "target": 10000}))
    c = chat(client)[1][1]
    assert c["before"] == {"metric": "steps", "target": 8000}
    assert c["after"] == {"metric": "steps", "target": 10000}
    assert c["summary"] == "Change your every-day steps goal from 8,000 to 10,000"
    assert rows("SELECT target FROM goals") == [(8000.0,)]
    result = client.post(f"/api/chat/actions/{c['action_id']}/confirm").json()["result"]
    assert result["action"] == "updated" and result["after"]["target"] == 10000
    assert rows("SELECT target FROM goals") == [(10000.0,)]


def test_new_goal_has_no_before():
    c = chat(use(propose("set_goal", {"metric": "steps", "target": 9000})))[1][1]
    assert c["before"] is None and c["summary"] == "Set a steps goal of 9,000"


def test_journal_and_update_note_proposals():
    entry = {"date": "2026-12-06", "felt_rating": 4, "caffeine": True, "mood_tags": ["calm"]}
    client = use(propose("log_journal", entry))
    c = chat(client)[1][1]
    assert c["before"] is None and c["after"]["felt_rating"] == 4 and c["after"]["mood_tags"] == ["calm"]
    assert c["summary"].startswith("Log your journal for 2026-12-06: felt 4/5")
    assert rows("SELECT * FROM journal") == []
    assert client.post(f"/api/chat/actions/{c['action_id']}/confirm").status_code == 200
    assert len(rows("SELECT * FROM journal")) == 1
    # A second proposal for the same day is an update and shows what's there now.
    c2 = chat(use(propose("log_journal", {**entry, "felt_rating": 2})))[1][1]
    assert c2["before"]["felt_rating"] == 4 and c2["summary"].startswith("Update your journal")

    from app.coach_tools import save_coach_note

    note = save_coach_note("Lights out by 12:30", kind="try")
    c3 = chat(use(propose("update_coach_note", {"id": note["id"], "status": "done"})))[1][1]
    assert c3["before"]["status"] == "open" and c3["after"]["status"] == "done"
    client.post(f"/api/chat/actions/{c3['action_id']}/confirm")
    assert rows("SELECT status FROM coach_notes")[0][0] == "done"


@pytest.mark.parametrize("extra", [{}, {"alcohol": None, "note": None, "mood_tags": None}])
def test_journal_update_card_shows_what_will_be_saved(extra):
    """Fields the coach leaves out (or sends as null) are kept, and the card says so."""
    from app.coach_tools import log_journal

    log_journal(
        date="2026-12-06", felt_rating=4, alcohol=True, gym=True, note="long walk", mood_tags=["calm"]
    )
    client = use(propose("log_journal", {"date": "2026-12-06", "felt_rating": 2, "gym": False, **extra}))
    c = chat(client)[1][1]
    assert c["after"] == {**c["before"], "felt_rating": 2, "gym": False}
    assert c["summary"].endswith("felt 2/5 (mildly unpleasant), alcohol")

    saved = client.post(f"/api/chat/actions/{c['action_id']}/confirm").json()["result"]
    assert {k: saved[k] for k in c["after"]} == c["after"]


def test_reject_leaves_everything_alone():
    client = use(propose("save_coach_note", {"note": "Nope"}))
    action_id = chat(client)[1][1]["action_id"]
    resp = client.post(f"/api/chat/actions/{action_id}/reject")
    assert resp.status_code == 200 and resp.json() == {"status": "rejected"}
    assert rows("SELECT * FROM coach_notes") == []
    assert rows("SELECT status FROM chat_actions") == [("rejected",)]
    assert client.post(f"/api/chat/actions/{action_id}/confirm").status_code == 409


def test_double_confirm_is_409_and_writes_once():
    client = use(propose("save_coach_note", {"note": "Once only"}))
    action_id = chat(client)[1][1]["action_id"]
    assert client.post(f"/api/chat/actions/{action_id}/confirm").status_code == 200
    assert client.post(f"/api/chat/actions/{action_id}/confirm").status_code == 409
    assert client.post(f"/api/chat/actions/{action_id}/reject").status_code == 409
    assert len(rows("SELECT * FROM coach_notes")) == 1


def test_unknown_action_is_404():
    client = TestClient(app)
    assert client.post("/api/chat/actions/nope/confirm").status_code == 404
    assert client.post("/api/chat/actions/nope/reject").status_code == 404


def test_pending_actions_expire_after_24h():
    client = use(propose("save_coach_note", {"note": "Too late"}))
    events = chat(client)
    action_id = events[1][1]["action_id"]
    old = (datetime.now(UTC) - timedelta(hours=25)).isoformat()
    with db_session.get_connection() as conn:
        conn.execute("UPDATE chat_actions SET created_at = ?", (old,))
        conn.commit()
    conv = client.get(f"/api/chat/conversations/{events[-1][1]['conversation_id']}").json()
    assert conv["messages"][1]["actions"][0]["status"] == "expired"
    assert client.post(f"/api/chat/actions/{action_id}/confirm").status_code == 409
    assert rows("SELECT * FROM coach_notes") == []


def test_confirm_that_is_no_longer_valid_is_422_and_stays_pending():
    from app.coach_tools import save_coach_note

    note = save_coach_note("Observation only", kind="note")
    action_id = actions.create_pending(
        "c1", "m1", "save_coach_note", {"note": "x"}
    )["action_id"]
    with db_session.get_connection() as conn:  # the note the action pointed at is gone
        conn.execute(
            "UPDATE chat_actions SET kind = 'update_coach_note', details_json = ? WHERE id = ?",
            (json.dumps({"id": note["id"] + 99, "status": "done"}), action_id),
        )
        conn.commit()
    resp = TestClient(app).post(f"/api/chat/actions/{action_id}/confirm")
    assert resp.status_code == 422
    assert rows("SELECT status FROM chat_actions") == [("pending",)]


@pytest.mark.parametrize(
    ("kind", "args"),
    [
        ("save_coach_note", {"note": "  "}),
        ("save_coach_note", {"note": "x" * 601}),
        ("save_coach_note", {"note": "ok", "kind": "plan"}),
        ("save_coach_note", {"note": "ok", "date": "someday"}),
        ("set_goal", {"metric": "nope", "target": 5}),
        ("set_goal", {"metric": "steps", "target": 0}),
        ("update_coach_note", {"id": 999, "status": "done"}),
        ("log_journal", {"date": "2026-12-06", "felt_rating": 9}),
        ("log_journal", {"date": "2026-12-06", "felt_rating": 3, "mood_tags": ["zen"]}),
        ("delete_coach_note", {"id": 1}),
    ],
)
def test_invalid_proposals_are_rejected_before_any_card(kind, args):
    assert actions.validation_message(kind, args)
    with pytest.raises(actions.ActionInvalidError):
        actions.create_pending("c", "m", kind, args)


def test_invalid_proposal_from_engine_is_dropped_not_stored():
    events = chat(use(propose("set_goal", {"metric": "nope", "target": 1})))
    assert [e for e, _ in events] == ["tool", "token", "done"]
    assert rows("SELECT * FROM chat_actions") == []


def test_engine_request_gets_the_write_validator():
    engine = propose("save_coach_note", {"note": "x"})
    chat(use(engine))
    check = engine.requests[0].validate_write
    assert check("set_goal", {"metric": "steps", "target": 5}) is None
    assert "greater than 0" in check("set_goal", {"metric": "steps", "target": -1})


# --- history ---------------------------------------------------------------------------


def test_exchange_is_persisted_with_context_tools_and_action_status():
    ctx = [{"label": "Sleep", "metric": "sleep", "values": {"2026-12-05": "7h"}}]
    client = use(propose("save_coach_note", {"note": "Walk after dinner", "kind": "try"}, "Done?"))
    events = chat(client, message="Save a walk try", context=ctx, model="sonnet")
    conv_id = events[-1][1]["conversation_id"]
    action_id = events[1][1]["action_id"]
    client.post(f"/api/chat/actions/{action_id}/confirm")

    conv = client.get(f"/api/chat/conversations/{conv_id}").json()
    user, reply = conv["messages"]
    assert conv["id"] == conv_id and conv["title"] == "Save a walk try"
    assert user["role"] == "user" and user["text"] == "Save a walk try" and user["context"] == ctx
    assert "tools" not in user and "actions" not in user
    assert reply["role"] == "assistant" and reply["text"] == "Done?"
    assert reply["tools"] == [{"tool": "get_goals", "summary": ""}]
    (act,) = reply["actions"]
    assert act["action_id"] == action_id and act["status"] == "done" and act["kind"] == "save_coach_note"
    assert act["details"]["note"] == "Walk after dinner" and act["before"] is None
    assert "cap_reached" not in reply and "error" not in reply and "aborted" not in reply

    listed = client.get("/api/chat/conversations").json()["conversations"]
    assert listed[0]["id"] == conv_id and listed[0]["message_count"] == 2
    assert listed[0]["model"] == "sonnet" and listed[0]["title"] == "Save a walk try"
    # The conversation can be continued: both exchanges end up in the same history.
    chat(client, message="again", conversation_id=conv_id)
    assert len(client.get(f"/api/chat/conversations/{conv_id}").json()["messages"]) == 4


def test_rejected_action_status_shows_on_reload():
    client = use(propose("save_coach_note", {"note": "x"}))
    events = chat(client)
    client.post(f"/api/chat/actions/{events[1][1]['action_id']}/reject")
    conv = client.get(f"/api/chat/conversations/{events[-1][1]['conversation_id']}").json()
    assert conv["messages"][1]["actions"][0]["status"] == "rejected"


def test_error_and_cap_reached_are_persisted():
    client = use(FakeEngine([TokenEvent("half"), ErrorEvent("rate_limited", "Try later")]))
    events = chat(client)
    # The run gave an error event but no conversation id; find it in the list.
    conv_id = client.get("/api/chat/conversations").json()["conversations"][0]["id"]
    reply = client.get(f"/api/chat/conversations/{conv_id}").json()["messages"][1]
    assert events[-1][0] == "error"
    assert reply["text"] == "half" and reply["error"] == {"code": "rate_limited", "message": "Try later"}
    assert "aborted" not in reply
    client2 = use(FakeEngine([TokenEvent("best effort"), DoneEvent("s", 7, cap_reached=True)]))
    conv2 = chat(client2)[-1][1]["conversation_id"]
    assert client2.get(f"/api/chat/conversations/{conv2}").json()["messages"][1]["cap_reached"] is True


async def test_aborted_run_keeps_the_partial_answer():
    gate = asyncio.Event()
    engine = FakeEngine([TokenEvent("partial "), TokenEvent("answer"), done()], block=gate)
    gen = service.stream_chat(engine, ChatRequest(message="a question"), "conv-ab")
    gate.set()
    await anext(gen)
    await gen.aclose()  # Stop
    msgs = history_messages("conv-ab")
    assert [m["role"] for m in msgs] == ["user", "assistant"]
    assert msgs[1]["text"] == "partial " and msgs[1]["aborted"] is True


def history_messages(conv_id):
    from app.chat import history

    return history.get_conversation(conv_id)["messages"]


def test_list_search_get_delete():
    client = use(FakeEngine([TokenEvent("Your deep sleep was 90 minutes."), done()]))
    a = chat(client, message="How was my sleep?")[-1][1]["conversation_id"]
    client2 = use(FakeEngine([TokenEvent("Steps are up 10%."), done()]))
    b = chat(client2, message="100% of my steps_goal?")[-1][1]["conversation_id"]

    def ids(q=None):
        params = {"q": q} if q is not None else {}
        return [c["id"] for c in client.get("/api/chat/conversations", params=params).json()["conversations"]]

    assert ids() == [b, a]  # newest first
    assert ids("deep sleep") == [a]  # message text
    assert ids("sleep?") == [a]  # title
    assert ids("%") == [b] and ids("steps_goal") == [b]  # LIKE wildcards are literal
    assert ids("nothing like this") == []
    assert client.get("/api/chat/conversations", params={"limit": 1}).json()["conversations"][0]["id"] == b
    assert client.get("/api/chat/conversations/unknown").status_code == 404

    client.post("/api/chat/actions/x/reject")
    assert client.delete(f"/api/chat/conversations/{a}").status_code == 204
    assert ids() == [b]
    assert rows("SELECT * FROM chat_messages WHERE conversation_id = ?", a) == []
    assert rows("SELECT * FROM chat_conversations WHERE conversation_id = ?", a) == []
    assert client.get(f"/api/chat/conversations/{a}").status_code == 404
    assert client.delete(f"/api/chat/conversations/{a}").status_code == 204  # idempotent


def test_delete_removes_pending_actions_and_delete_all_clears_everything():
    client = use(propose("save_coach_note", {"note": "x"}))
    conv = chat(client)[-1][1]["conversation_id"]
    chat(client)
    assert len(rows("SELECT * FROM chat_actions")) == 2
    client.delete(f"/api/chat/conversations/{conv}")
    assert len(rows("SELECT * FROM chat_actions")) == 1
    assert client.delete("/api/chat/conversations").status_code == 204
    for table in ("chat_messages", "chat_actions", "chat_conversations"):
        assert rows(f"SELECT * FROM {table}") == []
    assert client.get("/api/chat/conversations").json() == {"conversations": []}
    # Usage counts are kept (they hold no text).
    assert len(rows("SELECT * FROM chat_usage")) == 2


def test_long_title_is_trimmed():
    client = use(FakeEngine([done()]))
    conv = chat(client, message="word " * 40)[-1][1]["conversation_id"]
    title = client.get(f"/api/chat/conversations/{conv}").json()["title"]
    assert len(title) <= 60 and title.endswith("…")


def test_digest_runs_are_not_conversations():
    async def go():
        engine = FakeEngine([TokenEvent("digest text"), done()])
        return [x async for x in service.run_logged(engine, ChatRequest(message="d"), run_kind="digest")]

    asyncio.run(go())
    assert rows("SELECT * FROM chat_messages") == [] and rows("SELECT * FROM chat_conversations") == []


def test_usage_stays_text_free_with_writes_and_history():
    secret, note = "my very private question", "private note body"
    client = use(propose("save_coach_note", {"note": note}, "private answer"))
    chat(client, message=secret, context=[{"label": "private label", "values": {"a": 1}}])
    with db_session.get_connection() as conn:
        dump = "\n".join(
            str(v) for t in ("chat_usage", "chat_conversations") for r in conn.execute(f"SELECT * FROM {t}") for v in r
        )
    for text in (secret, note, "private answer", "private label"):
        assert text not in dump
    usage_row = rows("SELECT tools, tool_count FROM chat_usage")[0]
    assert json.loads(usage_row[0]) == ["get_goals", "save_coach_note"] and usage_row[1] == 2
    # The report endpoint carries no text either.
    assert note not in json.dumps(client.get("/api/chat/usage").json())


def test_history_endpoints_work_while_the_coach_is_off(monkeypatch):
    monkeypatch.setattr(settings, "coach_enabled", False)
    client = TestClient(app)
    assert client.get("/api/chat/conversations").json() == {"conversations": []}
    assert client.post("/api/chat", json={"message": "hi"}).status_code == 503
    assert rows("SELECT * FROM chat_messages") == []


def test_confirm_saves_an_insight_note():
    client = use(propose("save_coach_note", {"note": "HRV runs higher in weeks with 3+ workouts", "kind": "insight"}))
    ev = chat(client)[1][1]
    assert "insight" in ev["summary"]
    resp = client.post(f"/api/chat/actions/{ev['action_id']}/confirm")
    result = resp.json()["result"]
    assert (result["kind"], result["status"], result["source"]) == ("insight", None, "chat")
    assert rows("SELECT kind FROM coach_notes") == [("insight",)]
