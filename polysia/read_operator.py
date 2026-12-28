"""Short local operator handoff. Only a public tab fingerprint crosses the terminal."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import re
import sys
import tempfile
from time import monotonic
from uuid import uuid4

import psycopg
from pydantic import ValidationError

from polysia import read_limits as limits
from polysia.errors import WorkspaceError
from polysia.foundation import require_nontrading

MARKER = Path("/tmp/polysia-read-operator")
DURATION = 300


def authorized(proof, lifetime):
    if not proof:
        return False
    try:
        scope = json.loads(MARKER.read_bytes())
        if (scope["lifetime"] == lifetime and 0 <= monotonic()-scope["issued"] < DURATION
                and scope["fingerprint"] == sha256(proof.encode("ascii")).hexdigest()):
            return scope["delegation"]
        return False
    except (OSError, KeyError, TypeError, ValueError):
        return False


def authorize(fingerprint, lifetime):
    if not re.fullmatch("[a-f0-9]{64}", fingerprint):
        raise ValueError
    with tempfile.NamedTemporaryFile(mode="w", dir=MARKER.parent, delete=False) as marker:
        json.dump(dict(lifetime=lifetime, fingerprint=fingerprint, issued=monotonic(), delegation=str(uuid4())), marker)
    Path(marker.name).replace(MARKER)


def host(_lifetime):
    # This entry point requires host-side preflight and local container execution.
    return "host"


def main():
    parser = argparse.ArgumentParser(description="Manage discretionary public reads. No trading rights.")
    parser.add_argument("action", choices=["inspect", "authorize", "close", "preview", "apply", "reset"])
    parser.add_argument("--fingerprint", help="Public fingerprint from this tab in Operations.")
    parser.add_argument("--concurrency", help="Positive number of outstanding requests or auto.")
    parser.add_argument("--budget", help="Positive units per rolling window or auto.")
    parser.add_argument("--lifetime")
    parser.add_argument("--revision", type=int)
    parser.add_argument("--reference", help="Operation UUID from preview.")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    require_nontrading()
    state = limits.inspect(host)
    action = args.action
    if action == "authorize":
        with limits.locked(write=True) as (_, lifetime, *_):
            authorize(args.fingerprint or "", lifetime)
        output = {"expires_in_seconds": DURATION, "scope": "public read limits"}
    elif action == "close":
        with limits.locked(write=True):
            MARKER.unlink(missing_ok=True)
        output = {"access": "closed"}
    elif action == "inspect":
        output = state.model_dump()
    else:
        def cap(v):
            if v == "auto":
                return None
            if not re.fullmatch("[1-9][0-9]{0,8}", v):
                raise ValueError
            return int(v)
        patch = {key: cap(value) for key in ("concurrency", "budget")
                 if (value := getattr(args, key)) is not None}
        preview = action == "preview"
        if action == "reset":
            if any(value is not None for value in patch.values()):
                raise ValueError
            patch = patch or dict(concurrency=None, budget=None)
        request = limits.ReadChange(lifetime=state.lifetime if preview else args.lifetime,
            reference=str(uuid4()) if preview else args.reference,
            revision=state.revision if preview else args.revision, change=limits.ReadPatch(**patch))
        output = limits.change(request, host, commit=not preview).model_dump(exclude_unset=True)
    if args.json:
        print(json.dumps(output, sort_keys=True))
    else:
        print("Discretionary public reads | Shadow only")
        print(json.dumps(output, indent=2))
        print("Auto is shown as null. Changes apply at the next admission. Inspect to check adoption.")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, ValidationError, OSError, psycopg.Error, WorkspaceError):
        sys.exit("Read control unavailable or invalid. Inspect the installation, revision and limits before retrying.")
