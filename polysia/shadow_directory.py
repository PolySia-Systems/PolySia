"""Read a stable page of saved Shadow runs for the directory and operator CLI."""

import re
from uuid import UUID

from polysia.foundation import connect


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
        rows = db.execute("SELECT id,config,state FROM shadow_runs " + after +
                          " ORDER BY (config->>'start_ms')::bigint DESC,id ASC LIMIT %s",
                          [*args, RUN_PAGE_SIZE + 1]).fetchall()
    page = rows[:RUN_PAGE_SIZE]
    next_cursor = None
    if len(rows) > RUN_PAGE_SIZE:
        run_id, config, _ = page[-1]
        next_cursor = f"{config['start_ms']}:{run_id}"
    return page, next_cursor
