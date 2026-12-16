"""Research values shared by validation, persistence and public projections."""

from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    Field,
    TypeAdapter,
    ValidationError,
    model_validator,
)

from polysia.errors import Failure, WorkspaceError
from polysia.strategy_policy import EXIT_ON_LATER_SALE, HOLD_TO_RESOLUTION


class Strict(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")


def printable(value):
    if not value.isprintable() or not value.strip():
        raise ValueError("Expected printable text")
    return value.strip()


def dollars(value):
    amount = Decimal(value)
    if not Decimal("0.01") <= amount <= Decimal("1000000"):
        raise ValueError("Amount out of range")
    return f"{amount:.2f}"


Family = Literal["predictions", "combos", "perps"]
Period = Literal["day", "week", "month", "all"]
Policy = Literal[HOLD_TO_RESOLUTION, EXIT_ON_LATER_SALE]
Address = Annotated[str, Field(pattern=r"^0x[0-9a-fA-F]{40}$"), AfterValidator(str.lower)]
Identifier = Annotated[
    str, Field(json_schema_extra={"format": "uuid"}), AfterValidator(lambda s: str(UUID(s)))
]
ObservationId = Annotated[str, Field(pattern="^[a-f0-9]{64}$")]
Revision = Annotated[int, Field(ge=0, lt=2147483647)]
ExistingRevision = Annotated[int, Field(gt=0, lt=2147483647)]
SavedRevision = Annotated[int, Field(gt=0, le=2147483647)]
Money = Annotated[str, Field(pattern=r"^[0-9]{1,7}(?:\.[0-9]{1,2})?$"), AfterValidator(dollars)]
Name = Annotated[str, Field(min_length=1, max_length=80), AfterValidator(printable)]
_ADDRESS = TypeAdapter(Address)
_PERIOD = TypeAdapter(Period)
_MONEY = TypeAdapter(Money)
_REVISION = TypeAdapter(Revision)


def checked(adapter, raw, message):
    try:
        return adapter.validate_python(raw, strict=True)
    except ValidationError:
        raise WorkspaceError(Failure.INVALID, message) from None


def address_value(raw):
    return checked(
        _ADDRESS, raw, "Enter a wallet address beginning with 0x and containing 40 hexadecimal digits."
    )


def period_value(raw):
    return checked(_PERIOD, raw, "Choose day, week, month or all.")


def revision_value(raw):
    return checked(_REVISION, raw, "This revision is invalid. Reload your workspace.")


def money(raw, label):
    return checked(_MONEY, raw, f"Enter {label} as a positive dollar amount with up to two decimal places.")


class Allocation(Strict):
    budget_usd: Money
    entry_usd: Money
    policy: Policy

    @model_validator(mode="after")
    def affordable(self):
        if Decimal(self.entry_usd) > Decimal(self.budget_usd):
            raise ValueError("Entry exceeds budget")
        return self


class CopySize(Strict):
    mode: Literal["fixed", "minimum", "percentage", "mirror"]
    percent: Annotated[str, Field(pattern=r"^[0-9]{1,2}(?:\.[0-9]{1,6})?$")] = None

    @model_validator(mode="after")
    def check_percentage(self):
        if self.mode == "percentage":
            if self.percent is None or not 0 < Decimal(self.percent) < 100:
                raise ValueError("Use a positive percentage below 100 or choose 1:1.")
        elif self.percent is not None:
            raise ValueError("Only percentage sizing accepts a percentage.")
        return self


DecimalInput = Annotated[str, Field(pattern=r"^[0-9]{1,3}(?:\.[0-9]{1,6})?$")]
Tag = Annotated[str, Field(pattern="^[1-9][0-9]{0,30}$")]
Condition = Annotated[str, Field(pattern="^0x[0-9a-f]{64}$")]
Outcome = Annotated[str, Field(pattern="^[0-9]{1,78}$")]
Tags = Annotated[list[Tag], Field(min_length=1, max_length=32)]
Markets = Annotated[list[Condition], Field(min_length=1, max_length=32)]
Outcomes = Annotated[list[Outcome], Field(min_length=1, max_length=32)]


class EntryRange(Strict):
    lower: DecimalInput
    upper: DecimalInput


class CopyRules(Strict):
    version: Literal[1]
    scope: Literal["all", "selected"]
    clock: Literal["recorded", "execution"]
    tags: Tags = None
    exclude_tags: Tags = None
    conditions: Markets = None
    exclude_conditions: Markets = None
    outcomes: Outcomes = None
    exclude_outcomes: Outcomes = None
    windows: Annotated[list[EntryRange], Field(min_length=1, max_length=8)] = None
    first_seconds: Annotated[int, Field(ge=1, le=31536000)] = None
    last_seconds: Annotated[int, Field(ge=1, le=31536000)] = None
    age_seconds: Annotated[int, Field(ge=1, le=30)] = None
    repeat: bool = None
    source_min_usd: Money = None
    order_min_usd: Money = None
    price_min: DecimalInput = None
    price_max: DecimalInput = None
    adverse_cents: DecimalInput = None
    slippage_cents: DecimalInput = None
    max_markets: Annotated[int, Field(ge=1, le=64)] = None
    max_entries: Annotated[int, Field(ge=1, le=64)] = None
    outcome_usd: Money = None
    condition_usd: Money = None
    account_usd: Money = None
    run_usd: Money = None
    fraction_sold: bool = None
    stop_loss: DecimalInput = None
    take_profit: DecimalInput = None
    sell_floor: DecimalInput = None

    @model_validator(mode="after")
    def consistent(self):
        from polysia.strategy_policy import ranges
        if self.windows:
            ranges([v.model_dump() for v in self.windows])
        if (self.scope == "selected") != bool(self.tags or self.conditions or self.outcomes):
            raise ValueError("Choose all markets or include a verified tag, condition or outcome.")
        for group in ("tags","conditions","outcomes"):
            included, excluded = getattr(self,group) or [], getattr(self,"exclude_"+group) or []
            if len(set(included + excluded)) != len(included + excluded):
                raise ValueError("Remove duplicate or conflicting market IDs.")
        if not 0 <= Decimal(self.price_min or "0") <= Decimal(self.price_max or "1") <= 1:
            raise ValueError("Choose an ordered inclusive price interval.")
        if Decimal(self.price_max or "1") == 0 or Decimal(self.price_min or "0") == 1:
            raise ValueError("Entry band contains no tradable price.")
        if any(Decimal(value or "0") > 100 for value in (self.adverse_cents,self.slippage_cents)):
            raise ValueError("Price allowances are cents per share.")
        if any(value is not None and not 0 < Decimal(value) < 100
               for value in (self.stop_loss, self.take_profit)):
            raise ValueError("Choose a positive trigger below 100 percent.")
        if self.stop_loss or self.take_profit:
            if self.sell_floor is None or not 0 < Decimal(self.sell_floor) < 1:
                raise ValueError("Protective exits require a sell floor.")
        elif self.sell_floor is not None:
            raise ValueError("Select a protective trigger before setting its floor.")
        return self


class EntryExample(Allocation):
    sizing: CopySize
    rules: CopyRules = None


class DraftInput(Allocation):
    rules: CopyRules = None

    @model_validator(mode="after")
    def check_rules(self):
        if self.rules:
            if self.rules.fraction_sold and self.policy != EXIT_ON_LATER_SALE:
                raise ValueError("Choose later sales to follow the fraction sold.")
            if Decimal(self.rules.order_min_usd or "0") > Decimal(self.entry_usd):
                raise ValueError("The order floor exceeds the entry ceiling.")
        return self

    sizing: CopySize = None
    id: Identifier
    revision: Revision
    address: Address
    name: Name


class DraftCreate(DraftInput):
    revision: Annotated[int, Field(ge=0, le=0, json_schema_extra={"const": 0})]


class DraftEdit(DraftInput):
    edit_base: ObservationId
    revision: ExistingRevision


class PersistedDraft(DraftInput):
    edit_base: ObservationId
    terms_id: ObservationId
    revision: SavedRevision
    preview: Annotated[str, Field(min_length=1)]


class SelectionReceipt(Strict):
    address: Address
    family: Family
    name: str
    revision: SavedRevision
    visible: bool


class LinkedRun(Strict):
    run_id: Identifier
    draft_id: Identifier
    draft_revision: SavedRevision
    address: Address
    name: str
    source: Literal["public", "replay"]
    start_ms: Annotated[int, Field(ge=0)]


class Bookmark(Strict):
    id: Identifier
    address: Address


class CreateBookmark(Bookmark):
    label: Annotated[str, Field(min_length=1, max_length=60), AfterValidator(printable)]


class RenameBookmark(CreateBookmark):
    revision: ExistingRevision


class RemoveBookmark(Bookmark):
    revision: SavedRevision


class SavedBookmark(CreateBookmark):
    revision: SavedRevision
