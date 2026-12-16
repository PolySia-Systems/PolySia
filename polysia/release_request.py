"""Read the host's public release notice and request exactly that staged update."""
import os
from pathlib import Path
import re

from polysia.errors import Failure, WorkspaceError, decode


ROOT = Path("/run/polysia-update")
HOST_PHASES = ("staged", "applying", "verified", "failed", "rolling_back", "rolled_back",
               "rollback_failed", "withdrawn")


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
    # The host publishes only these four fields; requested is derived from its marker.
    if (not isinstance(data, dict) or data.keys() != {"id", "target", "phase", "detail"}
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
        EXISTS(SELECT FROM execution_accounts WHERE NOT stopped)
        OR EXISTS(SELECT FROM execution_intents WHERE status NOT IN ('closed','withheld'))""").fetchone()
    return [reason for reason,held in (("shadow",shadow),("execution",orders)) if held]


def request(fields, *, check):
    import fcntl

    try:
        with (ROOT / "state" / "offer.lock").open("rb") as lock:
            fcntl.flock(lock, fcntl.LOCK_SH)
            return accept(fields,check)
    except FileNotFoundError:
        raise WorkspaceError(Failure.CONFLICT, "No release has been staged.")


def accept(fields,check):
    data = notice()
    if set(fields) != {"id"} or fields["id"] != data.get("id") or not data.get("id"):
        raise WorkspaceError(Failure.CONFLICT, "The staged release changed. Refresh before updating.")
    if data["phase"] in ("requested", "applying", "verified"):
        return data
    if data["phase"] != "staged":
        raise WorkspaceError(Failure.CONFLICT, "Have the operator resolve the recorded failure first.")
    if check():
        raise WorkspaceError(Failure.CONFLICT, "Resolve outstanding work before requesting maintenance.")
    inbox = ROOT / "inbox"
    try:
        (inbox / data["id"]).mkdir(mode=0o700, exist_ok=True)
        fd = os.open(inbox, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)
    except OSError:
        raise WorkspaceError(Failure.UNCERTAIN, "The release request could not be confirmed. Read back the current release status before retrying.")
    return dict(data, phase="requested")
