"""Shared validation for the local workspace HTTP boundary."""


class WorkspaceError(Exception):
    """A safe message and HTTP status for a workspace request that cannot complete."""

    def __init__(self, status, message, reason=None):
        super().__init__(message)
        self.status = status
        self.reason = reason


def unique_pairs(pairs):
    """Reject ambiguous repeated fields in JSON objects or URL queries."""
    result = {}
    for name, value in pairs:
        if name in result:
            raise WorkspaceError(400, "A request field occurs more than once.")
        result[name] = value
    return result
