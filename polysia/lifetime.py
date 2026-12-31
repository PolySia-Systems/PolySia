"""Control identity for facts observed in one database lifetime."""

from hashlib import sha256
import json
import re
import stat


OWNER_FILE = "owner-installation.json"


def fixture_environment(environment):
    return ("CI" in environment or bool(environment.get("POLYSIA_FIXTURE"))
            or any(key.startswith("POLYSIA_TEST_") for key in environment))


def owner_binding(record, revision, environment):
    """The host and both services must agree on one protected installation."""
    digest = r"sha256:[0-9a-f]{64}"
    if (not isinstance(record, dict)
            or record.keys() != {"role", "instance", "revision", "image", "receipt", "installation"}
            or not all(isinstance(value, str) for value in record.values())
            or record["role"] != "owner" or fixture_environment(environment)
            or not re.fullmatch(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}", record["instance"])
            or not re.fullmatch(r"[a-f0-9]{32}", record["installation"])
            or not re.fullmatch(r"[a-f0-9]{40}", record["revision"]) or revision != record["revision"]
            or not all(re.fullmatch(digest, record[key]) for key in ("image", "receipt"))):
        raise ValueError("Check the verified installation and its current release.")
    return record["instance"] + "@" + instance_stamp(record["instance"], "owner-installation", revision, record)


def installation_record(state):
    """Read only host-owned state outside the application database and its archives."""
    path = state / OWNER_FILE
    try:
        parent, info = state.lstat(), path.lstat()
        if (not stat.S_ISDIR(parent.st_mode) or not stat.S_ISREG(info.st_mode)
                or parent.st_uid or info.st_uid or (parent.st_mode | info.st_mode) & 0o022
                or info.st_nlink != 1 or info.st_size > 1024):
            raise ValueError("Check the protected installation record.")
        record = json.loads(path.read_bytes())
        if not isinstance(record,dict):
            raise ValueError("Invalid installation record.")
        return record
    except (OSError, ValueError, RecursionError) as error:
        raise ValueError("Reopen verified setup to check installation ownership.") from error


def installation_binding(state, revision, environment):
    return owner_binding(installation_record(state), revision, environment)


def instance_stamp(instance, scope, target, facts):
    """Bind the observed control state to one resource in one database lifetime."""
    payload = [scope, str(instance), str(target), facts]
    return sha256(json.dumps(payload, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()).hexdigest()
