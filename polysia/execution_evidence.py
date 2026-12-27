"""The reviewed route and the final dispatch bound the same economic decision."""
from typing import Literal

from polysia.public_http import RESTRICTION_SECONDS
from polysia.value_types import Identifier, Strict


class RouteCheck(Strict):
    subject: Literal["executor_egress"]
    route: Identifier
    observed_ms: int
    blocked: bool


def dispatch_deadline(expected):
    return min(expected["expires_ms"], expected["route_expires_ms"],
               expected["restriction"]["observed_ms"] + 1000 * RESTRICTION_SECONDS)


def valid_dispatch(expected, earliest, at, check):
    return (type(earliest) is int and type(at) is int and expected["earliest_ms"] <= earliest <= at
            and expected["latest_ms"] <= at < dispatch_deadline(expected)
            and check.route == expected["route"] and not check.blocked
            and expected["restriction"]["observed_ms"] <= check.observed_ms <= earliest)
