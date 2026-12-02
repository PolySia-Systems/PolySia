"""Private owner HTTP adapter for the existing finite two-strategy Shadow replay."""

import json
import subprocess
import sys
from threading import BoundedSemaphore
from uuid import UUID

from polysia import joint_shadow
from polysia.discovery_data import DiscoveryError
from polysia.foundation import connect

ROUTES = {"joint-list":"GET", "joint-report":"GET", "joint-start":"POST", "joint-step":"POST",
          "joint-pause":"POST", "joint-resume":"POST", "joint-release":"POST"}


MATCH_SLOTS = BoundedSemaphore(2)


def step(run, version):
    # The pinned native matcher can crash a threaded web interpreter when a later
    # request constructs its next engine on a different thread. Only pending IOCs
    # need the isolated process. Approval and posting retain the same SQL fence.
    current = joint_shadow.report(run)
    joint_shadow.check_view(current["state"], version)
    if not current["state"]["pending"]:
        joint_shadow.advance(run, expected=version)
        return
    if not MATCH_SLOTS.acquire(blocking=False):
        raise ValueError("Both simulation workers are busy. Refresh and retry this step.")
    try:
        result = subprocess.run([sys.executable, "-m", "polysia.joint_workspace", str(run), version],
                                stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                timeout=45, check=False)
        if result.returncode:
            raise ValueError("Simulation did not confirm this step. Refresh the saved reservation and retry.")
    except (OSError, subprocess.TimeoutExpired) as error:
        raise ValueError("Simulation interrupted. Refresh the saved reservation before retrying.") from error
    finally:
        MATCH_SLOTS.release()


def listing(fields):
    if fields:
        raise ValueError("Joint replay listing takes no parameters")
    with connect() as db:
        rows = db.execute("SELECT id::text, config->'members', request->>'start_ms' FROM shadow_joint_replays "
                          "ORDER BY (request->>'start_ms')::bigint DESC,id LIMIT 50")
        return {"replays":[dict(id=key, members=members, start_ms=int(start)) for key, members, start in rows]}


def dispatch(name, fields):
    try:
        if name == "joint-list":
            return listing(fields)
        run = UUID(str(fields["replay"]))
        if name == "joint-start":
            if set(fields) != {"replay","drafts","cash","start_ms","tape"}:
                raise ValueError("Select two saved drafts, a shared budget, a starting time and a replay file")
            tape = fields["tape"]
            if not isinstance(tape, str) or len(tape.encode("utf-8")) > 262144:
                raise ValueError("Replay file exceeds 256 KiB")
            if not isinstance(fields["drafts"], list) or not all(isinstance(d, list) and len(d) == 2
                                                                  for d in fields["drafts"]):
                raise ValueError("Select two saved draft revisions")
            from polysia.discovery_api import _pairs
            joint_shadow.create(run, fields["drafts"], fields["cash"], fields["start_ms"],
                                json.loads(tape, object_pairs_hook=_pairs))
        elif name == "joint-report":
            if set(fields) != {"replay"}:
                raise ValueError("Select one joint replay")
        else:
            member_action = name in ("joint-pause", "joint-resume")
            required = {"replay","version","member"} if member_action else {"replay","version"}
            if name == "joint-step" and fields.get("compact") is True:
                required.add("compact")
            if set(fields) != required or not isinstance(fields["version"], str):
                raise ValueError("Refresh the joint replay before changing its state")
            if name == "joint-step":
                step(run, fields["version"])
            else:
                joint_shadow.control(run, name.removeprefix("joint-"), fields.get("member"),
                                     expected=fields["version"])
        result = joint_shadow.report(run)
        result["version"] = joint_shadow.state_version(result["state"])
        if fields.get("compact") is True:
            return {k:result[k] for k in ("joint_replay","version","finished")}
        return result
    except (ValueError, KeyError, TypeError, RecursionError, ArithmeticError, RuntimeError) as error:
        raise DiscoveryError(409, f"Joint replay could not proceed. {error}") from error


if __name__ == "__main__":
    joint_shadow.advance(UUID(sys.argv[1]), expected=sys.argv[2])
