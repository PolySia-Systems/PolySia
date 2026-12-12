"""Private owner HTTP adapter for the two-strategy shared Shadow account."""

import json
from concurrent.futures import ProcessPoolExecutor
from concurrent.futures.process import BrokenProcessPool
from multiprocessing import get_context
from threading import BoundedSemaphore
from uuid import UUID

from polysia import joint_forward, joint_shadow
from polysia.foundation import connect, validate_mode
from polysia.shadow_directory import RUN_PAGE_SIZE, parse_cursor
from polysia.workspace_http import WorkspaceError, unique_pairs

ROUTES = {"joint-source":"GET", "joint-list":"GET", "joint-report":"GET", "joint-period":"GET", "joint-start":"POST", "joint-step":"POST",
          "joint-pause":"POST", "joint-resume":"POST", "joint-release":"POST", "joint-forward-start":"POST",
          "joint-supervise":"POST", "joint-unsupervise":"POST"}


MATCH_SLOT = BoundedSemaphore(1)
match_pool = None


def replay_progress(run):
    """Read the fenced view and completion state without transferring the replay tape."""
    validate_mode()
    with connect() as db:
        row = db.execute("""
            SELECT state, CASE WHEN config->>'mode' = 'joint_shadow_replay'
                               THEN jsonb_array_length(config->'schedule') END
            FROM shadow_shared_accounts WHERE id=%s
        """, (run,)).fetchone()
    if row is None:
        raise joint_shadow.SharedAccountMissing("Joint replay not found")
    state, steps = row
    return state, steps is not None and state["cursor"] == steps and not state["pending"]


def step(run, version):
    # The pinned native matcher can crash a threaded web interpreter when a later
    # request constructs its next engine on a different thread. Reuse one spawned
    # process with one main thread. The durable SQL fence still owns each posting.
    global match_pool
    state, _ = replay_progress(run)
    joint_shadow.check_view(state, version)
    if not state["pending"]:
        joint_shadow.advance(run, expected=version)
        return
    if not MATCH_SLOT.acquire(blocking=False):
        raise ValueError("The simulation worker is busy. Refresh and retry this step.")
    try:
        if match_pool is None:
            match_pool = ProcessPoolExecutor(max_workers=1, mp_context=get_context("spawn"))
        match_pool.submit(joint_shadow.advance, run, expected=version).result(timeout=45)
    except (BrokenProcessPool, TimeoutError, OSError) as error:
        if match_pool is not None:
            match_pool.kill_workers()
            match_pool = None
        raise ValueError("Simulation interrupted. Refresh the saved reservation before retrying.") from error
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
        rows = db.execute("SELECT id,config->'members',(request->>'start_ms')::bigint,config->>'mode' "
                          "FROM shadow_shared_accounts" + where + " ORDER BY (request->>'start_ms')::bigint DESC,id ASC LIMIT %s",
                          [*args, RUN_PAGE_SIZE + 1]).fetchall()
    page = [dict(id=str(key), members=members, start_ms=start, mode=mode) for key, members, start, mode in rows[:RUN_PAGE_SIZE]]
    return {"accounts":page, "next_cursor":f"{page[-1]['start_ms']}:{page[-1]['id']}" if len(rows) > RUN_PAGE_SIZE else None}


def dispatch(name, fields):
    try:
        if name == "joint-list":
            return listing(fields)
        if name == "joint-source":
            if set(fields) != {"run"}:
                raise ValueError("Choose one recorded source run")
            from polysia.joint_source import preview
            return preview(UUID(str(fields["run"])))
        run = UUID(str(fields["shared_account_id"]))
        if name == "joint-period":
            if set(fields) != {"shared_account_id","from","through"}:
                raise WorkspaceError(400, "Choose one shared account and both UTC dates.")
            from polysia.joint_period import report
            from polysia.shadow_period import bounds
            try:
                bounds(fields["from"], fields["through"])
            except ValueError as exc:
                raise WorkspaceError(400, str(exc)) from exc
            return report(run, fields["from"], fields["through"])
        if name == "joint-forward-start":
            if set(fields) != {"shared_account_id", "drafts", "cash", "asset_cap_usd"}:
                raise ValueError("Supply the saved revisions, shared cash and per-outcome limit.")
            joint_forward.create(run, fields["drafts"], fields["cash"], fields["asset_cap_usd"])
        elif name == "joint-start":
            if not isinstance(fields.get("drafts"), list) or not all(isinstance(d, list) and len(d) == 2
                                                                      for d in fields["drafts"]):
                raise ValueError("Select two saved draft revisions")
            common = {"shared_account_id","drafts","cash"}
            if set(fields) == common | {"source","window"}:
                joint_shadow.create(run, fields["drafts"], fields["cash"], None, None,
                                    recorded=(UUID(str(fields["source"])), fields["window"]))
            elif set(fields) == common | {"start_ms","tape"}:
                tape = fields["tape"]
                if not isinstance(tape, str) or len(tape.encode("utf-8")) > 262144:
                    raise ValueError("Replay file exceeds 256 KiB")
                joint_shadow.create(run, fields["drafts"], fields["cash"], fields["start_ms"],
                                    json.loads(tape, object_pairs_hook=unique_pairs))
            else:
                raise ValueError("Choose one observation source and two saved drafts")
        elif name == "joint-report":
            if set(fields) != {"shared_account_id"}:
                raise ValueError("Select one shared account")
        else:
            member_action = name in ("joint-pause", "joint-resume")
            required = {"shared_account_id","version","member"} if member_action else {"shared_account_id","version"}
            if name == "joint-step" and fields.get("compact") is True:
                required.add("compact")
            if set(fields) != required or not isinstance(fields["version"], str):
                raise ValueError("Refresh the shared account before changing its state")
            if name in ("joint-supervise", "joint-unsupervise"):
                joint_forward.subscribe(run, name == "joint-supervise", expected=fields["version"])
            elif name == "joint-step":
                step(run, fields["version"])
            else:
                joint_shadow.control(run, name.removeprefix("joint-"), fields.get("member"),
                                     expected=fields["version"])
        if fields.get("compact") is True:
            state, finished = replay_progress(run)
            return dict(shared_account_id=str(run), version=joint_shadow.state_version(state), finished=finished)
        result = joint_shadow.report(run)
        result["version"] = joint_shadow.state_version(result["state"])
        return result
    except joint_shadow.SharedAccountMissing as error:
        raise WorkspaceError(404, "The selected shared account was not found.") from error
    except (ValueError, KeyError, TypeError, RecursionError, ArithmeticError, RuntimeError) as error:
        raise WorkspaceError(409, f"Shared account could not proceed. {error}") from error
