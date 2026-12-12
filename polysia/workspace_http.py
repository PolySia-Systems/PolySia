"""Shared validation for the local workspace HTTP boundary."""


import re


def local_host(headers):
    hosts = headers.get_all("Host", [])
    if len(hosts) == 1 and re.fullmatch(r"(?:localhost|127\.0\.0\.1|\[::1\])(?::[0-9]{1,5})?", hosts[0], re.I):
        return hosts[0].lower()
    return None


def same_workspace_origin(headers, host):
    origins = headers.get_all("Origin", [])
    return host is not None and len(origins) == 1 and origins[0].lower() == "http://" + host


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
