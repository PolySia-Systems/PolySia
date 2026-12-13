"""Read the host's public release notice and request exactly that staged update."""
import json
import os
from pathlib import Path
import re

from polysia.workspace_http import WorkspaceError


ROOT = Path("/run/polysia-update")


def notice():
    try:
        with (ROOT / "state" / "notice.json").open("rb") as stream:
            data = json.loads(stream.read(4096))
    except FileNotFoundError:
        return {"phase": "unconfigured"}
    except (OSError, ValueError):
        raise WorkspaceError(503, "Release information is unavailable. Try again.")
    if not isinstance(data, dict) or not re.fullmatch(r"[a-f0-9]{32}", str(data.get("id", ""))):
        raise WorkspaceError(503, "Invalid release information. Contact the operator.")
    if data["phase"] == "staged" and (ROOT / "inbox" / data["id"]).is_dir():
        return dict(data, phase="requested")
    return data


def request(fields):
    import fcntl

    try:
        with (ROOT / "state" / "offer.lock").open("rb") as lock:
            fcntl.flock(lock, fcntl.LOCK_SH)
            return accept(fields)
    except FileNotFoundError:
        raise WorkspaceError(409, "No release has been staged.")


def accept(fields):
    data = notice()
    if set(fields) != {"id"} or fields["id"] != data.get("id") or not data.get("id"):
        raise WorkspaceError(409, "The staged release changed. Refresh before updating.")
    if data["phase"] in ("requested", "applying", "verified"):
        return data
    if data["phase"] != "staged":
        raise WorkspaceError(409, "Have the operator resolve the recorded failure first.")
    inbox = ROOT / "inbox"
    try:
        (inbox / data["id"]).mkdir(mode=0o700, exist_ok=True)
        fd = os.open(inbox, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)
    except OSError:
        raise WorkspaceError(503, "The release request could not be saved. Read back the current release status before retrying.")
    return notice()
