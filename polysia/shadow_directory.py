"""Read a stable page of saved Shadow runs for the directory and operator CLI."""

import re
from uuid import UUID

from polysia.foundation import connect
from polysia.errors import Failure, WorkspaceError


RUN_PAGE_SIZE = 50


def parse_cursor(cursor):
    match = re.fullmatch(r"([1-9][0-9]{0,18}):([0-9a-f-]{36})", cursor)
    if not match or int(match[1]) > 2**63 - 1:
        raise ValueError("Invalid run directory cursor.")
    started, key = int(match[1]), UUID(match[2])
    if str(key) != match[2]:
        raise ValueError("Invalid run directory cursor.")
    return started, key


def read_page(cursor=None):
    args = []
    after = ""
    if cursor is not None:
        started, key = parse_cursor(cursor)
        after = "WHERE (config->>'start_ms')::bigint < %s OR ((config->>'start_ms')::bigint = %s AND id > %s)"
        args = [started, started, key]
    with connect() as db:
        db.execute("SET TRANSACTION READ ONLY")
        rows = db.execute("""
            SELECT page.id, to_jsonb(cfg), to_jsonb(status)
            FROM (
                SELECT id, config, state, (config->>'start_ms')::bigint AS started
                FROM (SELECT * FROM shadow_runs WHERE NOT config ? 'research') AS interactive """ + after + """
                ORDER BY started DESC, id LIMIT %s
            ) AS page
            CROSS JOIN LATERAL jsonb_to_record(page.config)
                AS cfg(source text, leader text, policy text, start_ms bigint, draft jsonb)
            CROSS JOIN LATERAL jsonb_to_record(page.state)
                AS status(paused boolean, gap boolean, last_poll_ms bigint, interrupted_ms bigint)
            ORDER BY page.started DESC, page.id
        """, [*args, RUN_PAGE_SIZE + 1]).fetchall()
    page = rows[:RUN_PAGE_SIZE]
    next_cursor = None
    if len(rows) > RUN_PAGE_SIZE:
        run_id, config, _ = page[-1]
        next_cursor = f"{config['start_ms']}:{run_id}"
    return page, next_cursor


def summary(run_id, config, state):
    return {"id":str(run_id), "name":(config.get("draft") or {}).get("name") or "Replay",
            "source":config["source"], "leader":config["leader"], "paused":state["paused"],
            **({"interrupted_ms":state["interrupted_ms"]} if state.get("interrupted_ms") is not None else {}),
            "gap":state["gap"], "started_ms":config["start_ms"], "last_poll_ms":state["last_poll_ms"]}


def run_page(fields):
    if set(fields) - {"cursor"}:
        raise WorkspaceError(Failure.INVALID, "The run directory accepts one continuation cursor.")
    try:
        rows, following = read_page(fields.get("cursor"))
    except ValueError as exc:
        raise WorkspaceError(Failure.INVALID, "Invalid run directory cursor.") from exc
    return {"runs":[summary(*row) for row in rows], "next_cursor":following}
