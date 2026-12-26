"""Typed strategy proposals, revisions and persisted readback."""

from decimal import Decimal
from typing import Annotated, Literal

from pydantic import Field, model_validator

from polysia.strategy_policy import EXIT_ON_LATER_SALE, HOLD_TO_RESOLUTION, affordable
from polysia.value_types import (
    Address, ExistingRevision, Identifier, Money, Name, ObservationId, Revision, SavedRevision, Strict, choice,
)


Policy = Literal[HOLD_TO_RESOLUTION, EXIT_ON_LATER_SALE]


class Allocation(Strict):
    budget_usd: Money
    entry_usd: Money
    policy: Policy

    @model_validator(mode="after")
    def affordable(self):
        if not affordable(self.entry_usd, self.budget_usd):
            raise ValueError("Entry exceeds budget")
        return self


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


class CreateReviewedDraft(DraftCreate):
    review: ObservationId


class EditReviewedDraft(DraftEdit):
    review: ObservationId
