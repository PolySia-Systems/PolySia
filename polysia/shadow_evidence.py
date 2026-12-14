"""Shapes admitted to the Shadow journal and immutable replay schedule."""

from decimal import Decimal
from typing import Annotated, Literal

from pydantic import AfterValidator, AwareDatetime, BaseModel, Field, TypeAdapter, ValidationError, model_validator

from polysia.pricing import BOOK_PLACES, SIZE_PLACES, TRADE_PLACES, number


def price(value, places, *, zero=False):
    number(value, maximum=Decimal(1), places=places, zero=zero)
    return value


def quantity(value, places, *, zero=False):
    number(value, places=places, zero=zero)
    return value


_AWARE = TypeAdapter(AwareDatetime)
MAX_EVENTS = 64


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
    str, Field(pattern=r"^(?:0+\.[0-9]{1,8}0*|0*1(?:\.0+)?)$", max_length=80,
               json_schema_extra={"not": {"type": "string", "pattern": r"^0+(?:\.0+)?$"}}),
    AfterValidator(lambda v: price(v, TRADE_PLACES)),
]
type SourceShares = Annotated[
    str, Field(pattern=r"^(?:[0-9]{1,9}(?:\.[0-9]{1,8}0*)?|1000000000(?:\.0+)?)$", max_length=80,
               json_schema_extra={"not": {"type": "string", "pattern": r"^0+(?:\.0+)?$"}}),
    AfterValidator(lambda v: quantity(v, TRADE_PLACES)),
]
type Payout = Annotated[
    str, Field(pattern=r"^(?:0+(?:\.[0-9]{1,6}0*)?|0*1(?:\.0+)?)$", max_length=80),
    AfterValidator(lambda v: price(v, 6, zero=True)),
]
type LevelPrice = Annotated[
    str, Field(pattern=r"^(?:0+\.[0-9]{1,4}0*|0*1(?:\.0+)?)$", max_length=80,
               json_schema_extra={"not": {"type": "string", "pattern": r"^0+(?:\.0+)?$"}}),
    AfterValidator(lambda v: price(v, BOOK_PLACES)),
]
type Depth = Annotated[
    str, Field(pattern=r"^(?:[0-9]{1,9}(?:\.[0-9]{1,2}0*)?|1000000000(?:\.0+)?)$", max_length=80),
    AfterValidator(lambda v: quantity(v, SIZE_PLACES, zero=True)),
]


class ShadowBook(BaseModel, strict=True, extra="forbid"):
    """Follower snapshot. Depth and minimum are in shares. Prices and tick are USD per share."""

    source_ms: ReceiptTime
    received_ms: ReceiptTime
    tick: LevelPrice
    minimum: Annotated[
        Depth, AfterValidator(lambda v: quantity(v, SIZE_PLACES)),
        Field(json_schema_extra={"not": {"type": "string", "pattern": r"^0+(?:\.0+)?$"}}),
    ]
    hash: str | None = None
    bid: LevelPrice | None = None
    ask: LevelPrice | None = None
    bid_size: Depth | None = None
    ask_size: Depth | None = None

    @model_validator(mode="after")
    def paired(self):
        if (self.bid is None) != (self.bid_size is None) or (self.ask is None) != (self.ask_size is None):
            raise ValueError("Incomplete price and size in book snapshot")
        return self


class Delivery(BaseModel, strict=True, extra="forbid", hide_input_in_errors=True):
    id: SourceId
    asset: OutcomeAsset
    leader: LeaderAddress
    source_ms: ReceiptTime
    received_ms: ReceiptTime
    activity_arrival_ms: ReceiptTime = None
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


class SourceBuy(Delivery):
    side: Literal["BUY"]
    price: SourcePrice
    shares: SourceShares


class SourceSignal(Delivery):
    side: Literal["SELL", "UNSUPPORTED"]


class SourceClock(Delivery):
    side: Literal["TICK"]
    payout: Payout = None


class SourceResolution(Delivery):
    side: Literal["RESOLVE"]
    payout: Payout
    lifecycle: str = None
    provider_updated: ProviderTime = None
    resolved_at: ProviderTime | None = None


type SourceEvent = SourceBuy | SourceSignal | SourceClock | SourceResolution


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
_REPLAY = TypeAdapter(ReplayTape)


def validate_observation(event):
    try:
        _OBSERVATION.validate_python(event)
    except ValidationError:
        raise ValueError("Invalid source observation. Check identity, clocks and decimal evidence.") from None


def validate_replay(events):
    try:
        _REPLAY.validate_python(events, strict=True)
    except ValidationError:
        raise ValueError("Invalid replay. Check batch size, identities, clocks and decimal evidence.") from None
