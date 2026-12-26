"""Control identity for facts observed in one database lifetime."""

from hashlib import sha256
import json


def instance_stamp(instance, scope, target, facts):
    """Bind the observed control state to one resource in one database lifetime."""
    payload = [scope, str(instance), str(target), facts]
    return sha256(json.dumps(payload, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()).hexdigest()
