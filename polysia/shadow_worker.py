"""Supervise explicitly subscribed public Shadow runs with bounded independent polls."""

from concurrent.futures import ThreadPoolExecutor
import json
from time import monotonic, sleep

import psycopg

from polysia.foundation import MaintenanceActive, connect, validate_mode
from polysia import joint_forward
from polysia.shadow_public import poll
from polysia.shadow_store import ObsoletePoll


def poll_one(row):
    run_id, generation, shared = row
    try:
        result = joint_forward.poll(run_id, generation) if shared else poll(run_id, generation=generation)
    except ObsoletePoll:
        result = dict(deferred="subscription or worker ownership changed")
    except (RuntimeError, ValueError, psycopg.Error) as exc:
        # Keep independent runs eligible. A failed operation retains its durable commitments.
        result = dict(error=type(exc).__name__, next_action="inspect run status, gap and pending intent")
    return dict(run=str(run_id), **result)


def cycle():
    validate_mode()
    with connect() as db:
        rows = db.execute("SELECT id,(state->>'generation')::integer,false FROM shadow_runs "
                          "WHERE state->>'supervised'='true' UNION ALL "
                          "SELECT id,(state->>'generation')::integer,true FROM shadow_joint_replays "
                          "WHERE config->>'mode'='joint_shadow_forward' AND state->>'supervised'='true' "
                          "AND state->>'restore_hold'='false' ORDER BY id LIMIT 2").fetchall()
    with ThreadPoolExecutor(max_workers=2) as pool:
        return dict(subscriptions=len(rows), polls=list(pool.map(poll_one, rows)))


def run(cycles=1, *, serve=False):
    if not 1 <= cycles <= 24:
        raise ValueError("Choose between one and 24 worker cycles")
    while serve or cycles > 0:
        started = monotonic()
        try:
            result = cycle()
        except MaintenanceActive:
            result = {"deferred":"workspace update in progress"}
        print(json.dumps(result, sort_keys=True), flush=True)
        cycles -= 1
        if serve or cycles > 0:
            sleep(max(0, 10 - (monotonic() - started)))
