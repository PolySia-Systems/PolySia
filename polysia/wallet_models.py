"""Wallet bookmark identity and revision contracts."""

from typing import Annotated

from pydantic import AfterValidator, Field

from polysia.value_types import Address, ExistingRevision, Identifier, SavedRevision, Strict, printable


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
