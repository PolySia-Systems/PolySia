"""Resource query shapes without route registration or feature dependencies."""

from typing import Annotated

from pydantic import Field

from polysia.value_types import Address, Identifier, Strict


Cursor = Annotated[str, Field(pattern=r"^[1-9][0-9]{0,18}:[a-f0-9-]{36}$", max_length=60)]
Day = Annotated[str, Field(json_schema_extra={"format": "date"})]


class AddressQuery(Strict):
    address: Address


class Page(Strict):
    cursor: Cursor = None


class Run(Strict):
    run: Identifier
