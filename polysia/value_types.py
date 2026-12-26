"""Strict wire values and normalization shared across resource boundaries."""

from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, TypeAdapter, ValidationError

from polysia.errors import Failure, WorkspaceError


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


def printable(value):
    if not value.isprintable() or not value.strip():
        raise ValueError("Expected printable text")
    return value.strip()


MONEY_PLACES = 2
MIN_MONEY = Decimal("0.01")
MAX_MONEY = Decimal("1000000")


def dollars(value):
    amount = Decimal(value)
    if not MIN_MONEY <= amount <= MAX_MONEY:
        raise ValueError("Amount out of range")
    return f"{amount:.{MONEY_PLACES}f}"


Family = Literal["predictions", "combos", "perps"]
Period = Literal["day", "week", "month", "all"]
Asset = Annotated[str, Field(pattern="^[0-9]{1,78}$")]
Address = Annotated[str, Field(pattern=r"^0x[0-9a-fA-F]{40}$"), AfterValidator(str.lower)]
Identifier = Annotated[
    str, Field(json_schema_extra={"format": "uuid"}), AfterValidator(lambda s: str(UUID(s)))
]
ObservationId = Annotated[str, Field(pattern="^[a-f0-9]{64}$")]
Revision = Annotated[int, Field(ge=0, lt=2147483647)]
ExistingRevision = Annotated[int, Field(gt=0, lt=2147483647)]
SavedRevision = Annotated[int, Field(gt=0, le=2147483647)]
Money = Annotated[str, Field(pattern=rf"^[0-9]{{1,{len(str(MAX_MONEY))}}}(?:\.[0-9]{{1,{MONEY_PLACES}}})?$"), AfterValidator(dollars)]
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
