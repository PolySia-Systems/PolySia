"""Safe, transport-independent capability failures."""

import json
from enum import Enum, auto


class Failure(Enum):
    INVALID = auto()
    ABSENT = auto()
    CONFLICT = auto()
    INCOMPATIBLE = auto()
    UNAVAILABLE = auto()
    UNCERTAIN = auto()


class WorkspaceError(Exception):
    def __init__(self, kind: Failure, message: str, reason=None):
        super().__init__(message)
        self.kind = kind
        self.reason = reason


def unique_pairs(pairs):
    result = {}
    for name, value in pairs:
        if name in result:
            raise WorkspaceError(Failure.INVALID, "A request field occurs more than once.")
        result[name] = value
    return result


def reject_number(_):
    raise ValueError("Invalid JSON number")


def decode(text):
    try:
        return json.loads(text, object_pairs_hook=unique_pairs, parse_constant=reject_number)
    except (ValueError, RecursionError) as exc:
        raise WorkspaceError(Failure.INVALID, "Invalid JSON input.") from exc


class RunMissing(ValueError):
    pass


class SharedAccountMissing(ValueError):
    """The requested simulated account has no committed row."""
