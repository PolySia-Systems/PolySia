"""Discovery research grants, table layout, selections and linked workspace runs."""

import hashlib
import json
from typing import Annotated, Literal, get_args

from pydantic import Field, ValidationError, model_validator

from polysia.errors import Failure, WorkspaceError
from polysia.search_contract import MAX_RUNS, MIN_RUNS
from polysia.strategy_models import Allocation
from polysia.strategy_policy import HOLD_TO_RESOLUTION
from polysia.value_types import Address, Family, Identifier, SavedRevision, Strict, choice


def conflict():
    return WorkspaceError(Failure.CONFLICT, "The search changed. Check its current state before continuing.")


def require_distinct(addresses, message):
    if len(set(addresses)) != len(addresses):
        raise WorkspaceError(Failure.INVALID, message)
    return addresses


class Comparison(Allocation):
    addresses: Annotated[
        list[Address], Field(min_length=1, max_length=3, json_schema_extra={"uniqueItems": True})
    ]

    @model_validator(mode="after")
    def distinct(self):
        require_distinct(self.addresses, "A wallet occurs more than once in this comparison.")
        return self


class ResearchTrial(Allocation):
    """An explicit ceiling for independent, local recorded runs on this search."""
    policy: Literal[HOLD_TO_RESOLUTION]
    max_runs: Annotated[int, Field(ge=MIN_RUNS, le=MAX_RUNS)]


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


# Export these exclusions to the browser. New fields participate in identity by default.
OBSERVATION_TEXT = {
    "observation": ["source", "reason", "primary_reason"],
    "sample": ["source", "reason"],
    "metric": ["meaning"],
}


def observation_identity(evidence, kind):
    def immutable(record, scope):
        return {key: value for key, value in record.items() if key not in OBSERVATION_TEXT[scope]}

    facts = immutable(evidence, "observation")
    facts.pop("observation_id", None)
    if "definitions" in facts:
        facts["definitions"] = {metric: immutable(value, "metric")
                                for metric, value in facts["definitions"].items()}
    if "sample" in facts:
        facts["sample"] = immutable(facts["sample"], "sample")
    encoded = json.dumps([kind, facts], sort_keys=True, separators=(",", ":"), allow_nan=False)
    return hashlib.sha256(encoded.encode()).hexdigest()
