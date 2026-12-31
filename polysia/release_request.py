"""Read the host's public release notice and request exactly that staged update."""
from contextlib import nullcontext
import os
from pathlib import Path
import re

from polysia import STABLE_VERSION
from polysia.errors import Failure, WorkspaceError, decode


ROOT = Path("/run/polysia-update")
HOST_PHASES = ("staged", "applying", "verified", "failed", "rolling_back", "rolled_back",
               "rollback_failed", "withdrawn")


def channel():
    """Return bounded public metadata only. Never read the private updater record here."""
    import time
    try:
        with (ROOT / "state" / "channel.json").open("rb") as stream:
            data = decode(stream.read(513).decode("ascii"))
        if (not isinstance(data, dict) or set(data) != {"checked", "status"}
                or type(data["checked"]) is not int or data["checked"] <= 0
                or data["status"] not in ("available", "unavailable", "current", "incompatible",
                                          "withdrawn", "rolled_back")):
            raise ValueError
        if not 0 <= time.time()-data["checked"] <= 7*3600:
            return {"status": "stale"}
        return data
    except FileNotFoundError:
        return None
    except (OSError, ValueError, RecursionError, WorkspaceError):
        return {"status": "unavailable"}


def check_stable(authorize):
    import time
    status = channel()
    if not status:
        raise WorkspaceError(Failure.CONFLICT, "Enable the stable channel on this installation first.")
    if notice()["phase"] not in ("unconfigured","verified","withdrawn","rolled_back","staged"):
        raise WorkspaceError(Failure.CONFLICT, "Finish the current maintenance operation first.")
    checked = status.get("checked")
    if checked and 0 <= time.time()-checked < 60:
        return "recent"
    with authorize():
        commit("check-stable")
    return "requested"


def notice():
    try:
        with (ROOT / "state" / "notice.json").open("rb") as stream:
            raw = stream.read(4097)
    except FileNotFoundError:
        return {"phase": "unconfigured"}
    except OSError:
        raise WorkspaceError(Failure.UNAVAILABLE, "Release information is unavailable. Try again.")
    try:
        if len(raw) > 4096:
            raise ValueError("Oversized notice")
        data = decode(raw.decode("utf-8"))
    except (ValueError, RecursionError, WorkspaceError):
        raise WorkspaceError(Failure.UNAVAILABLE, "Invalid release information. Contact the operator.")
    # Staged legacy offers have no version. The host owns the reviewed target.
    required = {"id", "target", "phase", "detail"}
    if (not isinstance(data, dict) or data.keys() not in (required, required | {"version"})
            or ("version" in data and (not isinstance(data["version"], str)
                or not re.fullmatch(STABLE_VERSION, data["version"])))
            or not isinstance(data["id"], str) or not re.fullmatch(r"[a-f0-9]{32}", data["id"])
            or not isinstance(data["target"], str) or not re.fullmatch(r"[a-f0-9]{40}", data["target"])
            or data["phase"] not in HOST_PHASES or not isinstance(data["detail"], str)):
        raise WorkspaceError(Failure.UNAVAILABLE, "Invalid release information. Contact the operator.")
    try:
        if data["phase"] == "staged" and (ROOT / "inbox" / data["id"]).is_dir():
            return dict(data, phase="requested")
    except OSError:
        raise WorkspaceError(Failure.UNAVAILABLE, "Release information is unavailable. Try again.")
    return data


def maintenance_holds(db):
    """Only non-sensitive intervention categories. The host checks both sides of shutdown."""
    shadow,orders = db.execute("""SELECT
        EXISTS(SELECT FROM shadow_runs WHERE state->>'supervised'='true'
            OR state->>'pending' IS NOT NULL OR state->>'poll_token' IS NOT NULL)
        OR EXISTS(SELECT FROM shadow_shared_accounts WHERE state->>'supervised'='true'
            OR state->>'pending' IS NOT NULL OR state->>'poll_token' IS NOT NULL),
        EXISTS(SELECT FROM execution_accounts WHERE NOT stopped OR NOT paused)
        OR EXISTS(SELECT FROM execution_accounts a WHERE a.policy->>'environment'='provider'
            AND NOT EXISTS(SELECT FROM execution_events e WHERE e.wallet=a.wallet
                AND e.intent IS NULL AND e.evidence->>'kind'='flat'
                AND e.evidence->>'mandate'=a.policy->>'reference'
                AND e.evidence->>'revision'=a.revision::text
                AND e.reference='flat:'||(e.evidence->>'after')
                AND e.seq=(SELECT max(seq) FROM execution_events WHERE wallet=a.wallet)))
        OR EXISTS(SELECT FROM account_access WHERE NOT archived AND (evidence->>'status') IS DISTINCT FROM 'revoked')
        OR EXISTS(SELECT FROM execution_intents WHERE status NOT IN ('closed','withheld') OR reserve<>0)""").fetchone()
    return [reason for reason,held in (("shadow",shadow),("execution",orders)) if held]


def request(fields, *, check, authorize=nullcontext):
    import fcntl

    try:
        with (ROOT / "state" / "offer.lock").open("rb") as lock:
            fcntl.flock(lock, fcntl.LOCK_SH)
            return accept(fields, check, authorize)
    except FileNotFoundError:
        raise WorkspaceError(Failure.CONFLICT, "No release has been staged.")


def accept(fields, check, authorize):
    data = notice()
    if set(fields) != {"id"} or fields["id"] != data.get("id") or not data.get("id"):
        raise WorkspaceError(Failure.CONFLICT, "The staged release changed. Refresh before updating.")
    if data["phase"] in ("requested", "applying", "verified"):
        return data
    if "version" in data and (channel() or {}).get("status") != "available":
        raise WorkspaceError(Failure.CONFLICT, "The stable offer needs a current host check.")
    if data["phase"] != "staged":
        raise WorkspaceError(Failure.CONFLICT, "Have the operator resolve the recorded failure first.")
    if check():
        raise WorkspaceError(Failure.CONFLICT, "Resolve outstanding work before requesting maintenance.")
    # Serialize the first host-visible effect with owner reset, after all slow checks.
    with authorize():
        commit(data["id"])
    return dict(data, phase="requested")


def commit(identifier):
    inbox = ROOT / "inbox"
    try:
        (inbox / identifier).mkdir(mode=0o700, exist_ok=True)
        fd = os.open(inbox, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)
    except OSError:
        raise WorkspaceError(Failure.UNCERTAIN, "The release request could not be confirmed. Read back the current release status before retrying.")
