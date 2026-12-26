"""Local public bookmarks and view-only provider observations."""

from typing import Annotated, Literal

from fastapi import APIRouter, Query
from pydantic import Field, model_validator

from polysia import wallet_bookmarks as bookmarks, watch_accounts as watch
from polysia.api.boundary import ERRORS, Operation, external, operation
from polysia.api.query_types import AddressQuery
from polysia.value_types import Identifier, Strict
from polysia.wallet_models import CreateBookmark, RemoveBookmark, RenameBookmark, SavedBookmark

router = APIRouter(prefix="/api", route_class=Operation, responses=ERRORS, tags=["Wallets","Browser"])
WALLETS = "wallet-workspace-v1.schema.json#/$defs/"


class Directory(Strict):
    overview: Literal["1"] = None
    page: Annotated[str, Field(pattern="^[1-9][0-9]{0,7}$")] = None

    @model_validator(mode="after")
    def pagination(self):
        if self.page and not self.overview:
            raise ValueError("Choose the overview to page wallet values.")
        return self


class Wallet(Strict):
    id: Identifier


class Positions(Wallet):
    cursor: Annotated[str, Field(pattern="^[!-~]{1,4096}$")] = None


class Removal(Strict):
    removed: bool


@router.get(
    "/resolve-wallet", **operation("resolveWallet", responses=external("wallet-lookup-v1.schema.json"))
)
def resolve(query: Annotated[AddressQuery, Query()]):
    return watch.resolve_wallet(query.model_dump())


@router.get(
    "/watched",
    **operation("watched", responses=external(WALLETS + "WalletDirectory", WALLETS + "WalletOverview")),
)
def directory(query: Annotated[Directory, Query()]):
    if query.overview:
        return watch.overview(int(query.page or "1"))
    return {"wallets": bookmarks.list_wallets()}


@router.get("/watch-view", **operation("watchView", responses=external(WALLETS + "View")))
def view(query: Annotated[Wallet, Query()]):
    return watch.report(query.model_dump())


@router.get(
    "/watch-positions",
    **operation("watchPositions", responses=external("wallet-position-page-v1.schema.json")),
)
def positions(query: Annotated[Positions, Query()]):
    return watch.positions({"id": query.id}, query.cursor)


@router.post("/watch", **operation("watch", "save", response_model=SavedBookmark))
def save(body: CreateBookmark | RenameBookmark):
    if isinstance(body, RenameBookmark):
        return bookmarks.rename_wallet(body)
    return bookmarks.create_wallet(body)


@router.post("/unwatch", **operation("unwatch", "remove", response_model=Removal))
def remove(body: RemoveBookmark):
    return bookmarks.remove_wallet(body)
