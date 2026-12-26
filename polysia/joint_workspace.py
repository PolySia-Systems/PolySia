"""Shared Shadow directory, replay progress and isolated matcher."""

from polysia.errors import MatchInterrupted, MatchCapacity
from polysia.errors import SharedAccountMissing
from polysia import joint_shadow, shadow_match_worker
from polysia.foundation import connect, validate_mode
from polysia.shadow_directory import RUN_PAGE_SIZE, parse_cursor
from polysia.errors import Failure, WorkspaceError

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


def step(run, version, intent_id):
    """Receipt retries take priority over worker availability and capacity."""
    state, current, _ = replay_progress(run)
    if previous := joint_shadow.step_evidence(state, intent_id, version):
        return previous
    joint_shadow.check_view(current, version)
    if not state["pending"]:
        return joint_shadow.advance(run, expected=version, intent_id=intent_id)
    shadow_match_worker.capability()
    try:
        with shadow_match_worker.process(shadow_match_worker._replay) as pool:
            return pool.submit(joint_shadow.advance, run, expected=version, intent_id=intent_id).result(timeout=45)
    except MatchCapacity as error:
        raise ValueError("The simulation worker is busy. Refresh and retry this step.") from error
    except MatchInterrupted as error:
        raise WorkspaceError(Failure.UNCERTAIN, "Simulation interrupted. Check the step ID in the journal.") from error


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
