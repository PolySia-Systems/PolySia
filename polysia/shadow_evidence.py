"""Shapes admitted to the Shadow journal and immutable replay schedule."""

from decimal import Decimal
from typing import Annotated, Literal

from pydantic import AfterValidator, AwareDatetime, BaseModel, BeforeValidator, Field, TypeAdapter, ValidationError

from polysia.public_identity import EVENT_ID_PATTERN
from polysia.strategy_policy import HOLD_TO_RESOLUTION


def book_facts(book):
    """Numeric equality only. Missing levels are distinct from zero depth."""
    return tuple(Decimal(book[k]) if book.get(k) is not None else None
                 for k in ("bid", "ask", "bid_size", "ask_size", "minimum", "tick"))


def same_quote(original, current, side):
    field = "ask" if side == "BUY" else "bid"
    return (bool(original.get("hash")) and original["hash"] == current.get("hash")
            and original.get("source_ms") is not None and original["source_ms"] == current.get("source_ms")
            and all(current.get(k) is not None and original.get(k) is not None
                    and Decimal(current[k]) == Decimal(original[k])
                    for k in (field, field + "_size", "minimum", "tick")))


def nonzero(value):
    # The wire patterns bound unsigned decimal syntax, precision and range.
    # Preserve the original spelling, including leading and trailing zeros.
    if not value.strip("0."):
        raise ValueError("Number outside supported range or precision")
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
    AfterValidator(nonzero),
]
type SourceShares = Annotated[
    str, Field(description="Number of shares in the leader trade.",
               pattern=r"^(?:[0-9]{1,9}(?:\.[0-9]{1,8}0*)?|1000000000(?:\.0+)?)$", max_length=80,
               json_schema_extra=_NONZERO),
    AfterValidator(nonzero),
]
type Payout = Annotated[
    str, Field(description="Terminal payout in USD per share, including zero.",
               pattern=r"^(?:0+(?:\.[0-9]{1,6}0*)?|0*1(?:\.0+)?)$", max_length=80),
]
type LevelPrice = Annotated[
    str, Field(description="Observed quote or tick in USD per share.",
               pattern=r"^(?:0+\.[0-9]{1,4}0*|0*1(?:\.0+)?)$", max_length=80,
               json_schema_extra=_NONZERO),
    AfterValidator(nonzero),
]
type Depth = Annotated[
    str, Field(description="Shares available at a quoted level or minimum order size.",
               pattern=r"^(?:[0-9]{1,9}(?:\.[0-9]{1,2}0*)?|1000000000(?:\.0+)?)$", max_length=80),
]


class BookSnapshot(BaseModel, strict=True, extra="forbid"):
    """Follower snapshot. Depth and minimum are in shares. Prices and tick are USD per share."""

    source_ms: ReceiptTime
    received_ms: ReceiptTime
    tick: LevelPrice
    minimum: Annotated[
        Depth, AfterValidator(nonzero),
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


def book_shape(value):
    if not isinstance(value, dict):
        raise ValueError("Expected a book object")
    # A non-null component requires the whole level. The selected model still
    # checks both fields, extra keys, clocks and the opposite side.
    bid = value.get("bid") is not None or value.get("bid_size") is not None
    ask = value.get("ask") is not None or value.get("ask_size") is not None
    if bid:
        return (TwoSidedBook if ask else BidOnlyBook).model_validate(value)
    return (AskOnlyBook if ask else EmptyBook).model_validate(value)


type ShadowBook = Annotated[TwoSidedBook | BidOnlyBook | AskOnlyBook | EmptyBook, BeforeValidator(book_shape)]


class MarketInterval(BaseModel, strict=True, extra="forbid", revalidate_instances="always"):
    condition: str
    revision: SourceId
    cycle: SourceId
    basis: Literal["fixed","variable"]
    status: Literal["open","suspended","closed","cancel_only","post_only","unknown"]
    start_ms: ReceiptTime
    end_ms: ReceiptTime
    known_ms: ReceiptTime
    verified: bool


class Fragment(BaseModel, strict=True, extra="forbid", revalidate_instances="always"):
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


def event_shape(value):
    if not isinstance(value, dict):
        raise ValueError("Expected an observation object")
    match value.get("side"):
        case "BUY":
            model = SourceTrade
        case "SELL":
            if "sale_policy" in value:
                model = IgnoredSale
            elif "price" in value and "shares" in value:
                model = SourceTrade
            else:
                model = SaleNotice
        case "TICK":
            model = SourceClock
        case "RESOLVE":
            model = SourceResolution
        case _:
            model = UnsupportedActivity
    return model.model_validate(value)


type SourceEvent = Annotated[AccountEvent | SaleNotice, BeforeValidator(event_shape)]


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

_RECEIPT_TIME = TypeAdapter(ReceiptTime)
_OBSERVATION = TypeAdapter(SourceEvent)
_REPLAY = TypeAdapter(ReplayTape)


class Observation(frozendict):
    """Private, immutable journal input. Never trust a mutable caller-owned model."""

    __slots__ = ()

    def __new__(cls, event):
        return validate_observation(event)

    def wire(self):
        # JSON arrays become lists on a database read. Compare like with like.
        row = dict(self)
        for key in ("book", "prior_book", "market"):
            if row.get(key) is not None:
                row[key] = dict(row[key])
        if "tags" in row:
            row["tags"] = list(row["tags"])
        if "fragments" in row:
            row["fragments"] = list(map(dict, row["fragments"]))
        return row


class SaleNoticeObservation(Observation):
    """Preserve the validated kind independently of apparent trade terms."""

    __slots__ = ()


def _snapshot(delivery):
    row = delivery.model_dump(exclude_unset=True)
    for key in ("book", "prior_book", "market"):
        if row.get(key) is not None:
            row[key] = frozendict(row[key])
    if "tags" in row:
        row["tags"] = tuple(row["tags"])
    if "fragments" in row:
        row["fragments"] = tuple(map(frozendict, row["fragments"]))
    return frozendict.__new__(SaleNoticeObservation if isinstance(delivery, SaleNotice) else Observation, row)


_INVALID = "Invalid source observation. Check identity, clocks and decimal evidence."


def validate_observation(event, *, sale_policy=False):
    if type(event) in (Observation, SaleNoticeObservation):
        observation = event
    else:
        try:
            observation = _snapshot(_OBSERVATION.validate_python(event))
        except ValidationError:
            raise ValueError(_INVALID) from None
    if sale_policy:
        require_sale_terms(observation)
    return observation


def require_sale_terms(observation):
    """Only strategies that can act on a sale require its price and quantity."""
    if isinstance(observation, SaleNoticeObservation) or "sale_policy" in observation:
        raise ValueError(_INVALID)


def received_page(rows, done):
    """Only the batch completion clock changes after the activity page was checked."""
    try:
        _RECEIPT_TIME.validate_python(done, strict=True)
    except ValidationError:
        raise ValueError(_INVALID) from None
    if any(type(row) not in (Observation, SaleNoticeObservation) for row in rows):
        raise ValueError(_INVALID)
    return [frozendict.__new__(type(row), row, received_ms=done) for row in rows]


def public_page(rows, *, sale_policy):
    """A fresh terminal or raw provider row still requires structural admission."""
    return [validate_observation(row, sale_policy=sale_policy) for row in rows]


def validate_replay(events):
    try:
        return _REPLAY.validate_python(events, strict=True)
    except ValidationError:
        raise ValueError("Invalid replay. Check batch size, identities, clocks and decimal evidence.") from None


class RecordedTape(tuple):
    """A whole strict ReplayTape, detached from JSON, the recorder and other legs."""

    __slots__ = ()

    def __new__(cls, raw):
        return cls._from_deliveries(validate_replay(raw))

    @classmethod
    def _from_deliveries(cls, deliveries):
        return super().__new__(cls, map(_snapshot, deliveries))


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
