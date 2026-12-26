"""Shapes admitted to the Shadow journal and immutable replay schedule."""

from decimal import Decimal
from typing import Annotated, Literal

from pydantic import AfterValidator, AwareDatetime, BaseModel, Field, TypeAdapter, ValidationError

from polysia.pricing import BOOK_PLACES, SIZE_PLACES, TRADE_PLACES, number
from polysia.public_identity import EVENT_ID_PATTERN
from polysia.strategy_policy import HOLD_TO_RESOLUTION


def price(value, places, *, zero=False):
    number(value, maximum=Decimal(1), places=places, zero=zero)
    return value


def quantity(value, places, *, zero=False):
    number(value, places=places, zero=zero)
    return value


_AWARE = TypeAdapter(AwareDatetime)
MAX_EVENTS = 64
MAX_TAPE_BYTES = 256 * 1024
_NONZERO = {"not": {"type": "string", "pattern": r"^0+(?:\.0+)?$"}}


def instant(value):
    _AWARE.validate_python(value)
    return value


type SourceId = Annotated[str, Field(pattern=r"^[a-zA-Z0-9_.:-]{1,220}$")]
type OutcomeAsset = Annotated[str, Field(pattern=r"^[a-zA-Z0-9_-]{1,85}$")]
type LeaderAddress = Annotated[str, Field(pattern=r"^0x[0-9a-f]{40}$")]
type ReceiptTime = Annotated[int, Field(gt=0, lt=3_900_000_000_000, description="UTC epoch milliseconds")]
type ProviderTime = Annotated[
    str, Field(pattern=r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$",
               json_schema_extra={"format": "date-time"}), AfterValidator(instant)
]
type SourcePrice = Annotated[
    str, Field(description="Leader trade price in USD per share.",
               pattern=r"^(?:0+\.[0-9]{1,8}0*|0*1(?:\.0+)?)$", max_length=80,
               json_schema_extra=_NONZERO),
    AfterValidator(lambda v: price(v, TRADE_PLACES)),
]
type SourceShares = Annotated[
    str, Field(description="Number of shares in the leader trade.",
               pattern=r"^(?:[0-9]{1,9}(?:\.[0-9]{1,8}0*)?|1000000000(?:\.0+)?)$", max_length=80,
               json_schema_extra=_NONZERO),
    AfterValidator(lambda v: quantity(v, TRADE_PLACES)),
]
type Payout = Annotated[
    str, Field(description="Terminal payout in USD per share, including zero.",
               pattern=r"^(?:0+(?:\.[0-9]{1,6}0*)?|0*1(?:\.0+)?)$", max_length=80),
    AfterValidator(lambda v: price(v, 6, zero=True)),
]
type LevelPrice = Annotated[
    str, Field(description="Observed quote or tick in USD per share.",
               pattern=r"^(?:0+\.[0-9]{1,4}0*|0*1(?:\.0+)?)$", max_length=80,
               json_schema_extra=_NONZERO),
    AfterValidator(lambda v: price(v, BOOK_PLACES)),
]
type Depth = Annotated[
    str, Field(description="Shares available at a quoted level or minimum order size.",
               pattern=r"^(?:[0-9]{1,9}(?:\.[0-9]{1,2}0*)?|1000000000(?:\.0+)?)$", max_length=80),
    AfterValidator(lambda v: quantity(v, SIZE_PLACES, zero=True)),
]


class BookSnapshot(BaseModel, strict=True, extra="forbid"):
    """Follower snapshot. Depth and minimum are in shares. Prices and tick are USD per share."""

    source_ms: ReceiptTime
    received_ms: ReceiptTime
    tick: LevelPrice
    minimum: Annotated[
        Depth, AfterValidator(lambda v: quantity(v, SIZE_PLACES)),
        Field(json_schema_extra=_NONZERO),
    ]
    hash: str | None = None


class BidLevel(BookSnapshot):
    bid: LevelPrice
    bid_size: Depth


class AskLevel(BookSnapshot):
    ask: LevelPrice
    ask_size: Depth


class NoBid(BookSnapshot):
    bid: None = None
    bid_size: None = None


class NoAsk(BookSnapshot):
    ask: None = None
    ask_size: None = None


class TwoSidedBook(BidLevel, AskLevel):
    """Snapshot with both observed levels. Zero depth is observable."""


class BidOnlyBook(BidLevel, NoAsk):
    """Snapshot with only a bid."""


class AskOnlyBook(NoBid, AskLevel):
    """Snapshot with only an ask."""


class EmptyBook(NoBid, NoAsk):
    """Snapshot with no quoted levels."""


type ShadowBook = TwoSidedBook | BidOnlyBook | AskOnlyBook | EmptyBook


class MarketInterval(BaseModel, strict=True, extra="forbid"):
    condition: str
    revision: SourceId
    cycle: SourceId
    basis: Literal["fixed","variable"]
    status: Literal["open","suspended","closed","cancel_only","post_only","unknown"]
    start_ms: ReceiptTime
    end_ms: ReceiptTime
    known_ms: ReceiptTime
    verified: bool


class Fragment(BaseModel, strict=True, extra="forbid"):
    id: SourceId
    source_ms: ReceiptTime
    shares: SourceShares
    price: SourcePrice


class Delivery(BaseModel, strict=True, extra="forbid", hide_input_in_errors=True):
    id: SourceId
    asset: OutcomeAsset
    leader: LeaderAddress
    source_ms: ReceiptTime
    received_ms: ReceiptTime
    activity_arrival_ms: ReceiptTime = None
    source_until_ms: ReceiptTime = None
    clock: Literal["recorded","execution"] = None
    tags: Annotated[list[str],Field(max_length=64)] = None
    tags_complete: bool = None
    market: MarketInterval = None
    transaction: str | None = None
    condition: str | None = None
    outcome_index: Annotated[int, Field(ge=0)] | None = None
    slug: str | None = None
    unsupported: Annotated[str, Field(min_length=1)] = None
    reason: Annotated[str, Field(min_length=1)] = None
    detail: str = None
    book_issue: Annotated[str, Field(min_length=1)] = None
    book: ShadowBook | None = None
    price: SourcePrice = None
    shares: SourceShares = None


class SourceTrade(Delivery):
    """Complete leader trade required for a purchase or a later-sale strategy."""

    prior_book: ShadowBook = None
    role: Literal["maker","taker"] = None
    complete: bool = None
    fragments: Annotated[list[Fragment],Field(min_length=1,max_length=64)] = None
    before_shares: SourceShares = None
    contiguous: bool = None
    event_id: Annotated[str, Field(pattern=EVENT_ID_PATTERN)] = None
    side: Literal["BUY", "SELL"]
    price: SourcePrice
    shares: SourceShares


class SaleNotice(Delivery):
    """A strategy holding through resolution can observe a sale with missing terms."""

    side: Literal["SELL"]


class IgnoredSale(SaleNotice):
    """Frozen replay notice for a leader followed only by hold strategies."""

    sale_policy: Literal[HOLD_TO_RESOLUTION]


class UnsupportedActivity(Delivery):
    side: Literal["UNSUPPORTED"]


class SourceClock(Delivery):
    side: Literal["TICK"]
    # Optional recorded feed coverage [covered_from_ms, source_ms) for replay research.
    covered_from_ms: ReceiptTime = None
    payout: Payout = None


class SourceResolution(Delivery):
    side: Literal["RESOLVE"]
    payout: Payout
    lifecycle: str = None
    provider_updated: ProviderTime = None
    resolved_at: ProviderTime | None = None


type SalePolicyEvent = SourceTrade | SourceClock | SourceResolution | UnsupportedActivity
type AccountEvent = SalePolicyEvent | IgnoredSale
type SourceEvent = AccountEvent | SaleNotice


def replay_event(event):
    if event.side == "UNSUPPORTED":
        raise ValueError("Unsupported replay action")
    return event


def replay_schema(schema):
    # Compose the restriction with the source union so SDKs retain the narrower side.
    schema["allOf"] = [
        {"$ref": schema.pop("$ref")},
        {"type": "object", "required": ["side"],
         "properties": {"side": {"enum": ["BUY", "SELL", "TICK", "RESOLVE"]}}},
    ]


type ReplayEvent = Annotated[SourceEvent, AfterValidator(replay_event), Field(json_schema_extra=replay_schema)]
type ReplayTape = Annotated[
    list[ReplayEvent],
    Field(min_length=1, max_length=MAX_EVENTS),
]

_OBSERVATION = TypeAdapter(SourceEvent)
_SALE_POLICY = TypeAdapter(SalePolicyEvent)
_REPLAY = TypeAdapter(ReplayTape)


def validate_observation(event, *, sale_policy=False):
    try:
        (_SALE_POLICY if sale_policy else _OBSERVATION).validate_python(event)
    except ValidationError:
        raise ValueError("Invalid source observation. Check identity, clocks and decimal evidence.") from None


def require_sale_terms(event):
    """Only strategies that can act on a sale require its price and quantity."""
    if event["side"] == "SELL":
        validate_observation(event, sale_policy=True)


def validate_replay(events):
    try:
        return _REPLAY.validate_python(events, strict=True)
    except ValidationError:
        raise ValueError("Invalid replay. Check batch size, identities, clocks and decimal evidence.") from None


def resolution_conflict(details, payouts, outcome_index):
    """Compare affirmative lifecycle and binary payout evidence from all readers."""
    values = set(payouts)
    claims = [claim for detail in details for claim in detail.get("claims", [detail])]
    for claim in claims:
        pair = claim.get("payouts")
        if claim.get("status") == "resolved" and pair and outcome_index in (0, 1):
            values.add(Decimal(pair[outcome_index]))
    if len(values) > 1:
        return "conflicting terminal payouts"
    for claim in claims:
        status = claim.get("status", "unavailable")
        if status in ("challenged", "disputed", "arbitration"):
            return "conflicting provider resolution metadata"
        if values and (status not in ("resolved", "unavailable") or
                       (status == "resolved" and claim.get("payouts_valid", claim.get("payouts_available")) is False)):
            return "conflicting provider resolution metadata"
    return None
