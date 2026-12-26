"""Identity of frozen shared requests and account configurations."""

from hashlib import sha256
import json


def snapshot_digest(request, config):
    material = [request, {k:v for k, v in config.items() if k != "snapshot_sha256"}]
    wire = json.dumps(material, sort_keys=True, separators=(",", ":"), allow_nan=False).encode("utf-8")
    return sha256(wire).hexdigest()
