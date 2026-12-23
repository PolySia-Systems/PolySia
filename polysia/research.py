"""Research values shared by validation, persistence and public projections."""

from decimal import Decimal
from typing import Annotated, Literal, get_args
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


def choice(unit, absent=None, *, owner="Builder", timing=None):
    """Describe the same field used for strict input, review and generated editor guidance."""
    shared = owner == "Shared"
    preferences = owner == "Settings"
    metadata = dict(category="preference" if preferences else "financial", owner=owner, unit=unit,
                    scope="workspace" if preferences else "shared simulation" if shared else "strategy revision",
                    operation="apply preference" if preferences else "review and confirm" if shared else "preview and save",
                    timing=timing or ("After save" if preferences else "At shared start" if shared else
                                      "New runs only. Existing runs keep their reviewed terms."),
                    default=absent if absent is not None else "Required")
    return Field(... if absent is None else None, json_schema_extra={"x-setting": metadata})


DiscoveryField = Literal[
    "wallet", "priority", "daily_copy", "realized", "leader_curve", "copy_net", "copy_wins",
    "profit_gap", "profit_factor", "active_days", "recent_net", "recent_wins", "recent_gap",
    "markets", "turnover_return", "average_buy", "opposite_inventory"
]
_DISCOVERY_FIELD_COUNT = len(get_args(DiscoveryField))
DiscoveryWidth = Annotated[int, Field(ge=128,le=480)]


class TableLayout(Strict):
    order: Annotated[list[DiscoveryField], Field(max_length=_DISCOVERY_FIELD_COUNT)] = choice("column sequence", owner="Settings")
    hidden: Annotated[list[DiscoveryField], Field(max_length=_DISCOVERY_FIELD_COUNT)] = choice("hidden columns", owner="Settings")
    widths: Annotated[dict[DiscoveryField,DiscoveryWidth], Field(max_length=_DISCOVERY_FIELD_COUNT)] = choice("CSS pixels per column", owner="Settings")
    pinned: DiscoveryField | None = choice("fixed measure", owner="Settings")
    sort: DiscoveryField | None = choice("sort column", owner="Settings")
    descending: bool = choice("descending order", owner="Settings")

    @model_validator(mode="after")
    def consistent(self):
        keys = set(self.order)
        if (len(keys) != len(self.order) or len(self.hidden) != len(set(self.hidden))
                or not (set(self.hidden)|set(self.widths)) <= keys
                or self.pinned and (self.pinned not in keys or self.pinned in self.hidden or self.pinned=="wallet")
                or self.sort and self.sort not in keys):
            raise ValueError("Check columns, widths and the pinned measure.")
        return self


class DiscoveryLayout(Strict):
    predictions_advanced: TableLayout = choice("predictions columns", "Unchanged", owner="Settings")
    combos_advanced: TableLayout = choice("combos columns", "Unchanged", owner="Settings")
    perps_advanced: TableLayout = choice("perps columns", "Unchanged", owner="Settings")


def stored_layout(raw):
    """Project supported presentation IDs only. Preserve an explicit empty visible set."""
    result = {}
    if not isinstance(raw,dict):
        return result
    fields = get_args(DiscoveryField)
    for key in DiscoveryLayout.model_fields:
        if key not in raw:
            continue
        try:
            saved = raw[key]
            original = saved["order"]
            if not isinstance(original,list) or not isinstance(saved["hidden"],list):
                continue
            order = list(dict.fromkeys(k for k in original if k in fields))
            hidden = [k for k in order if k in saved["hidden"]]
            new = [k for k in fields if k not in order]
            layout = TableLayout(order=order+new, hidden=hidden+new,
                widths={k:v for k,v in saved["widths"].items() if k in order},
                pinned=saved.get("pinned") if saved.get("pinned") in order and saved.get("pinned") not in hidden else None,
                sort=saved.get("sort") if saved.get("sort") in order else None,descending=saved["descending"])
        except (KeyError,AttributeError,TypeError,ValidationError):
            continue
        result[key] = layout.model_dump()
    return result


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
Asset = Annotated[str, Field(pattern="^[0-9]{1,78}$")]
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


class ResearchTrial(Allocation):
    """An explicit ceiling for independent, local recorded runs on this search."""
    policy: Literal[HOLD_TO_RESOLUTION]
    max_runs: Annotated[int, Field(ge=3, le=24)]


class CopySize(Strict):
    mode: Literal["fixed", "minimum", "percentage", "mirror"] = choice("target basis")
    percent: Annotated[str, Field(pattern=r"^[0-9]{1,2}(?:\.[0-9]{1,6})?$")] = choice("percent of executed shares", "Off")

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
Outcome = Annotated[str, Field(pattern="^(0|[1-9][0-9]{0,77})$")]
Tags = Annotated[list[Tag], Field(min_length=1, max_length=32)]
Markets = Annotated[list[Condition], Field(min_length=1, max_length=32)]
Outcomes = Annotated[list[Outcome], Field(min_length=1, max_length=32)]


class EntryRange(Strict):
    lower: DecimalInput = choice("percent inclusive")
    upper: DecimalInput = choice("percent exclusive")


class CopyRules(Strict):
    version: Literal[1]
    scope: Literal["all", "selected"] = choice("market coverage")
    clock: Literal["recorded", "execution"] = choice("source timestamp")
    tags: Tags = choice("provider tag IDs", "Off")
    exclude_tags: Tags = choice("provider tag IDs", "Off")
    conditions: Markets = choice("condition IDs", "Off")
    exclude_conditions: Markets = choice("condition IDs", "Off")
    outcomes: Outcomes = choice("outcome token IDs", "Off")
    exclude_outcomes: Outcomes = choice("outcome token IDs", "Off")
    windows: Annotated[list[EntryRange], Field(min_length=1, max_length=8)] = choice("percent of fixed interval", "Anytime")
    first_seconds: Annotated[int, Field(ge=1, le=31536000)] = choice("seconds", "Off")
    last_seconds: Annotated[int, Field(ge=1, le=31536000)] = choice("seconds", "Off")
    age_seconds: Annotated[int, Field(ge=1, le=30)] = choice("seconds", "30")
    repeat: bool = choice("buys per outcome", "First eligible buy")
    source_min_usd: Money = choice("USD before costs", "Off")
    order_min_usd: Money = choice("USD including costs", "Off")
    price_min: DecimalInput = choice("USD per share", "0")
    price_max: DecimalInput = choice("USD per share", "1")
    adverse_cents: DecimalInput = choice("cents per share", "0")
    slippage_cents: DecimalInput = choice("cents per share", "0")
    max_markets: Annotated[int, Field(ge=1, le=64)] = choice("open conditions", "Off")
    max_entries: Annotated[int, Field(ge=1, le=64)] = choice("admissions", "Off")
    outcome_usd: Money = choice("USD per outcome", "Off")
    condition_usd: Money = choice("USD per condition", "Off")
    account_usd: Money = choice("USD per account", "Off")
    run_usd: Money = choice("USD per run", "Off")
    fraction_sold: bool = choice("sale fraction", "Off")
    stop_loss: DecimalInput = choice("percent below cost", "Off")
    take_profit: DecimalInput = choice("percent above cost", "Off")
    sell_floor: DecimalInput = choice("USD per share", "Off")

    @model_validator(mode="after")
    def consistent(self):
        from polysia.public_identity import token_id
        from polysia.strategy_policy import ranges
        if any(not token_id(v) for v in [*(self.outcomes or []),*(self.exclude_outcomes or [])]):
            raise ValueError("Invalid outcome token ID.")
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


class StrategyAllocation(Allocation):
    budget_usd: Money = choice("USD per strategy")
    entry_usd: Money = choice("USD per entry including costs")
    policy: Policy = choice("base exit")


class EntryExample(StrategyAllocation):
    sizing: CopySize = choice("copy size")
    rules: CopyRules = choice("entry and exit rules", "Off")
    # Optional correlation only. A free-standing example has no draft or wallet.
    id: Identifier = Field(default=None)
    revision: Revision = Field(default=None)
    address: Address = Field(default=None)

    @model_validator(mode="after")
    def check_subject(self):
        identity = {"id", "revision", "address"} & self.model_fields_set
        if identity and len(identity) != 3:
            raise ValueError("An example must identify the draft revision and wallet together.")
        return self


class DraftInput(StrategyAllocation):
    rules: CopyRules = choice("entry and exit rules", "Off")

    @model_validator(mode="after")
    def check_rules(self):
        if self.rules:
            if self.rules.fraction_sold and self.policy != EXIT_ON_LATER_SALE:
                raise ValueError("Choose later sales to follow the fraction sold.")
            if Decimal(self.rules.order_min_usd or "0") > Decimal(self.entry_usd):
                raise ValueError("The order floor exceeds the entry ceiling.")
        return self

    sizing: CopySize = choice("copy size", "Fixed amount")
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
    address: Annotated[str, Field(pattern=r"^0x[0-9a-f]{40}$")]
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
