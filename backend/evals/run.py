"""Run the coach evaluation set (R4-20) against the DEMO database.

    make eval                       # Sonnet
    EVAL_MODEL=opus make eval       # another model
    make eval ARGS="--only sleep_last_night"

Sends each question through the real chat engine (so it spends a little plan
usage), checks the answers and saves everything to backend/evals/results/
(git-ignored). Never run by `make check` or CI. Refuses to run on a database
that isn't a demo one, so real health data never goes into the saved results.
"""

import argparse
import asyncio
import json
import os
import sys
from datetime import datetime
from pathlib import Path

from evals.checks import build_facts, expand, run_check

HERE = Path(__file__).parent
QUESTIONS = HERE / "questions.json"
RESULTS = HERE / "results"
DEFAULT_MODEL = "sonnet"


async def ask(question: str, model: str) -> tuple[str, set[str], str | None]:
    """Run one question through the engine: (answer, tools used, error)."""
    from app.chat.engine import ChatRequest, ConfirmEvent, ErrorEvent, TokenEvent, ToolEvent
    from app.chat.claude_code import ClaudeCodeEngine

    text, tools, error = [], set(), None
    async for event in ClaudeCodeEngine().run(ChatRequest(message=question, model=model)):
        if isinstance(event, TokenEvent):
            text.append(event.text)
        elif isinstance(event, ToolEvent):
            tools.add(event.tool)
        elif isinstance(event, ConfirmEvent):
            tools.add("__confirm__")
        elif isinstance(event, ErrorEvent):
            error = f"{event.code}: {event.message}"
    return "".join(text).strip(), tools, error


def evaluate(item: dict, answer: str, tools: set[str], facts: dict) -> list[dict]:
    out = []
    for check in item["checks"]:
        result = run_check(check, answer, facts, tools)
        out.append({"check": check["type"], "status": result.status, "detail": result.detail})
    return out


async def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--model", default=os.environ.get("EVAL_MODEL", DEFAULT_MODEL))
    parser.add_argument("--only", action="append", help="question id (repeatable)")
    args = parser.parse_args(argv)

    from app.db import session as db_session

    if "demo" not in db_session.DB_PATH.name:
        print(f"Refusing to run on {db_session.DB_PATH}: the eval is for the demo database only (make eval).")
        return 2
    items = json.loads(QUESTIONS.read_text())
    if args.only:
        items = [i for i in items if i["id"] in args.only]
    facts = build_facts()
    print(f"Model: {args.model}   Database: {db_session.DB_PATH.name}   Questions: {len(items)}\n")

    records, failed_checks, errors = [], 0, 0
    for item in items:
        question = expand(item["question"], facts)
        answer, tools, error = await ask(question, args.model)
        checks = [] if error else evaluate(item, answer, tools, facts)
        fails = [c for c in checks if c["status"] == "fail"]
        failed_checks += len(fails)
        errors += bool(error)
        verdict = "ERROR" if error else ("FAIL" if fails else "PASS")
        print(f"[{verdict}] {item['id']}")
        for c in fails:
            print(f"        - {c['check']}: {c['detail']}")
        if error:
            print(f"        - {error}")
        records.append({"id": item["id"], "question": question, "answer": answer, "tools": sorted(tools),
                        "error": error, "checks": checks})

    passed = sum(1 for r in records if not r["error"] and all(c["status"] != "fail" for c in r["checks"]))
    print(f"\n{passed}/{len(records)} questions passed ({failed_checks} failed checks, {errors} errors)")
    RESULTS.mkdir(exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    path = RESULTS / f"{stamp}-{args.model}.json"
    path.write_text(json.dumps({"model": args.model, "when": stamp, "facts": {k: v for k, v in facts.items()},
                                "passed": passed, "total": len(records), "results": records},
                               indent=2, ensure_ascii=False, default=str))
    print(f"Saved {path.relative_to(HERE.parent.parent)}")
    return 0 if passed == len(records) else 1


if __name__ == "__main__":
    sys.exit(asyncio.run(main(sys.argv[1:])))
