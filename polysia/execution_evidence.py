"""The reviewed route and the final dispatch bound the same economic decision."""
from collections import defaultdict
from typing import Annotated, Literal

from pydantic import Field, TypeAdapter

from polysia.public_http import RESTRICTION_SECONDS
from polysia.value_types import Identifier, Strict


class Withheld(ValueError):
    """No new dispatch is permitted."""


def require(value, reason):
    if not value:
        raise Withheld(reason)


VenueHash = Annotated[str, Field(pattern="^0x[0-9a-f]{64}$")]


TradeId = Annotated[str, Field(pattern=r"^[a-zA-Z0-9._:-]{1,120}$")]
_trade = TypeAdapter(TradeId)
_identifier = TypeAdapter(Identifier)


def canonical_id(value):
    try:
        return _identifier.validate_python(value) == value
    except ValueError:
        return False


def posting_reference(row, *, provider=False):
    # Trade IDs may contain colons. Reconstruct the whole key without splitting it.
    venue = row["venue_order"]
    if provider:
        TypeAdapter(VenueHash).validate_python(venue)
    else:
        require(canonical_id(venue), "Invalid venue order")
    try:
        trade = _trade.validate_python(row["trade"])
    except ValueError as exc:
        raise Withheld("Invalid posting reference") from exc
    if "correction" in row:
        require(provider and row["kind"] == "settled" and canonical_id(row["correction"]),
                "Invalid settlement correction")
        return f"adjusted:{row['correction']}:{venue}:{trade}"
    return f"{row['kind']}:{venue}:{trade}"


def postings(db, wallet, intent=None):
    """Last posting wins within the original intent and trade, in journal order."""
    query = """SELECT intent::text,reference,evidence,
                    (SELECT i.approved->>'environment' FROM execution_intents i WHERE i.id=e.intent)
               FROM execution_events e
               WHERE wallet=%s AND intent IS NOT NULL AND evidence->>'kind' IN ('fill','settled','void')"""
    params = (wallet,)
    if intent is not None:
        query += " AND intent=%s"
        params = (wallet, intent)
    fills = defaultdict(dict)
    for key, reference, event, environment in db.execute(query + " ORDER BY seq", params):
        require(reference == posting_reference(event,provider=environment=="provider"), "Invalid posting reference")
        fills[key][event["trade"]] = event
    return fills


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
