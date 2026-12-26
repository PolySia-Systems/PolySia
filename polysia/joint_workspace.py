"""Shared Shadow directory, replay progress and isolated matcher."""

from concurrent.futures import ProcessPoolExecutor
from concurrent.futures.process import BrokenProcessPool
from multiprocessing import get_context
from threading import BoundedSemaphore

from polysia.errors import SharedAccountMissing
from polysia import joint_shadow, shadow_match_worker
from polysia.errors import EngineUnavailable
from polysia.foundation import connect, validate_mode
from polysia.shadow_directory import RUN_PAGE_SIZE, parse_cursor
from polysia.errors import Failure, WorkspaceError

MATCH_SLOT = BoundedSemaphore(1)
match_pool = None


def replay_progress(run):
    """Read the fenced view and completion state without transferring the replay tape."""
    validate_mode()
    with connect() as db:
        row = db.execute("""
            SELECT state, CASE WHEN config->>'mode' = 'joint_shadow_replay'
                               THEN jsonb_array_length(config->'schedule') END, instance_id::text
            FROM shadow_shared_accounts CROSS JOIN public.schema_metadata WHERE id=%s
        """, (run,)).fetchone()
        if row is None:
            raise SharedAccountMissing("Joint replay not found")
        state, steps, instance = row
        version = joint_shadow.instance_version(instance, run, state)
    return state, version, steps is not None and state["cursor"] == steps and not state["pending"]


def shutdown():
    global match_pool
    if match_pool is not None:
        match_pool.kill_workers()
        match_pool = None


def step(run, version, intent_id):
    # The pinned native matcher can crash a threaded web interpreter when a later
    # request constructs its next engine on a different thread. Reuse one spawned
    # process with one main thread. The durable SQL fence still owns each posting.
    global match_pool
    state, current, _ = replay_progress(run)
    if previous := joint_shadow.step_evidence(state, intent_id, version):
        return previous
    joint_shadow.check_view(current, version)
    if not state["pending"]:
        return joint_shadow.advance(run, expected=version, intent_id=intent_id)
    shadow_match_worker.capability()
    if not MATCH_SLOT.acquire(blocking=False):
        raise ValueError("The simulation worker is busy. Refresh and retry this step.")
    try:
        identity = shadow_match_worker.runtime()
        if match_pool is not None and match_pool.identity != identity:
            shutdown()
        if match_pool is None:
            match_pool = ProcessPoolExecutor(max_workers=1, mp_context=get_context("spawn"),
                                             initializer=shadow_match_worker.initialize_child,
                                             initargs=(identity,))
            match_pool.identity = identity
        return match_pool.submit(joint_shadow.advance, run, expected=version, intent_id=intent_id).result(timeout=45)
    except EngineUnavailable:
        shutdown()
        raise
    except (BrokenProcessPool, TimeoutError, OSError) as error:
        if isinstance(error, BrokenProcessPool):
            shadow_match_worker.retire()
        shutdown()
        raise WorkspaceError(Failure.UNCERTAIN, "Simulation interrupted. Check the step ID in the journal.") from error
    finally:
        MATCH_SLOT.release()


def listing(fields):
    if fields.keys() - {"mode", "cursor"}:
        raise ValueError("Unknown shared directory parameter")
    conditions = []
    args = []
    if "mode" in fields:
        if fields["mode"] not in ("joint_shadow_forward", "joint_shadow_replay"):
            raise ValueError("Choose forward accounts or recorded replays")
        conditions.append("config->>'mode'=%s")
        args.append(fields["mode"])
    if "cursor" in fields:
        started, key = parse_cursor(fields["cursor"])
        conditions.append("((request->>'start_ms')::bigint < %s OR ((request->>'start_ms')::bigint = %s AND id > %s))")
        args.extend([started, started, key])
    where = " WHERE " + " AND ".join(conditions) if conditions else ""
    with connect() as db:
        rows = db.execute("SELECT id,config->'members',(request->>'start_ms')::bigint,config->>'mode', "
                          "(SELECT jsonb_object_agg(key, value->'paused') FROM jsonb_each(state->'members')), "
                          "(SELECT jsonb_object_agg(key, value->'interrupted_ms') FROM jsonb_each(state->'members') "
                          " WHERE value ? 'interrupted_ms'), state->'supervised', state->'restore_hold' FROM shadow_shared_accounts" + where + " ORDER BY (request->>'start_ms')::bigint DESC,id ASC LIMIT %s",
                          [*args, RUN_PAGE_SIZE + 1]).fetchall()
    page = [dict(id=str(key), members=members, start_ms=start, mode=mode, paused=paused,
                 supervised=supervised, restore_hold=hold, **({"interrupted":issues} if issues else {}))
            for key, members, start, mode, paused, issues, supervised, hold in rows[:RUN_PAGE_SIZE]]
    return {"accounts":page, "next_cursor":f"{page[-1]['start_ms']}:{page[-1]['id']}" if len(rows) > RUN_PAGE_SIZE else None}
