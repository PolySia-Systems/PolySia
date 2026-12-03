"""Supervise explicitly subscribed public Shadow runs with bounded independent polls."""

from concurrent.futures import ThreadPoolExecutor
import json
from time import monotonic, sleep

import psycopg

from polysia.foundation import MaintenanceActive, connect, validate_mode
from polysia import joint_forward
from polysia.shadow_public import poll
from polysia.shadow_store import ObsoletePoll


CADENCE = 10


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


def subscriptions():
    validate_mode()
    with connect() as db:
        return db.execute("SELECT id,(state->>'generation')::integer,false FROM shadow_runs "
                          "WHERE state->>'supervised'='true' UNION ALL "
                          "SELECT id,(state->>'generation')::integer,true FROM shadow_joint_replays "
                          "WHERE config->>'mode'='joint_shadow_forward' AND state->>'supervised'='true' "
                          "AND state->>'restore_hold'='false' ORDER BY id LIMIT 2").fetchall()


def cycle():
    rows = subscriptions()
    with ThreadPoolExecutor(max_workers=2) as pool:
        return dict(subscriptions=len(rows), polls=list(pool.map(poll_one, rows)))


def run(cycles=1, *, serve=False):
    if not 1 <= cycles <= 24:
        raise ValueError("Choose between one and 24 worker cycles")
    def log(result):
        print(json.dumps(result, sort_keys=True), flush=True)

    active = {}
    with ThreadPoolExecutor(max_workers=2) as pool:
        while serve or cycles > 0:
            started = monotonic()
            completed = [active.pop(key).result() for key in list(active) if active[key].done()]
            try:
                rows = subscriptions()
                for row in rows:
                    if len(active) < 2 and row[0] not in active:
                        active[row[0]] = pool.submit(poll_one, row)
                log(dict(subscriptions=len(rows), in_flight=len(active), polls=completed))
            except MaintenanceActive:
                log(dict(deferred="workspace update in progress", polls=completed))
            cycles -= 1
            if serve or cycles > 0:
                sleep(max(0, CADENCE - (monotonic() - started)))
        if active:
            log(dict(polls=[future.result() for future in active.values()]))
