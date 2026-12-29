"""Public observations and private research operations."""

from functools import partial
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Header, Query, Request

from polysia import (
    discovery_detail,
    discovery_search,
    discovery_review,
    drafts,
    discovery_workspace as store,
    explore,
    selection_review,
    wallet_positions,
)
from polysia.api.query_types import AddressQuery
from polysia.api import models as m
from polysia.api.boundary import ERRORS, Operation, operation, owner_commit
from polysia.errors import Failure, WorkspaceError
from polysia.preview import illustrate
from polysia.discovery_models import SelectionReceipt
from polysia.strategy_models import CreateReviewedDraft, DraftCreate, DraftEdit, EditReviewedDraft, PersistedDraft

router = APIRouter(prefix="/api", route_class=Operation, responses=ERRORS, tags=["Research", "Browser"])


def rankings():
    return explore.board


def snapshot():
    return store.workspace


@router.get("/explore-board", **operation("exploreBoard", response_model=m.ResearchBoard))
def board(query: Annotated[m.BoardQuery, Query()], load=Depends(rankings)):
    return load(**query.model_dump(exclude_none=True))


@router.get("/explore-sample", **operation("searchHistory", response_model=m.SearchHistory))
def history(query: Annotated[m.SearchLookup, Query()]):
    return discovery_search.inspect(query.reference, cursor=query.cursor, cycle=query.cycle)


@router.post("/explore-sample", **operation("exploreSample", "save", response_model=m.SearchHistory))
def sample(body: m.StartSearch | m.ChangeSearch | m.LimitSearch):
    search, dispatch = discovery_search.submit(body)
    if dispatch:
        discovery_search.execute(search)
    return discovery_search.inspect(body.reference)


@router.get("/explore-wallet", **operation("exploreWallet", "capture", response_model=m.Standing))
def standing(query: Annotated[m.StandingQuery, Query()]):
    return explore.wallet(**query.model_dump(exclude_none=True), resolve=discovery_search.origin)


@router.get("/explore-detail", **operation("exploreDetail", response_model=m.Detail))
def detail(
    query: Annotated[m.DetailQuery, Query()],
    identity: Annotated[Literal["1"], Header(alias="X-PolySia-Position-Identity")] = None,
):
    return discovery_detail.public_detail(
        query.family, query.address, query.panel, query.cursor, position_identity=identity == "1"
    )


@router.get("/explore-search", **operation("exploreSearch", response_model=m.Search))
def search(query: Annotated[m.SearchQuery, Query()]):
    if not query.term.isprintable():
        raise WorkspaceError(Failure.INVALID, "Enter a printable profile name.")
    return explore.profile_search(query.term, query.cursor)


@router.post("/research-review", **operation("researchReview", "preview", response_model=discovery_review.Report))
def buyer_review(body: discovery_review.Review):
    return discovery_search.review(body)[0]


@router.post(
    "/research-shortlist", **operation("researchShortlist", "assessment", response_model=m.Shortlist)
)
def assess(
    body: m.Compare,
    illustrations: Annotated[Literal["1"], Header(alias="X-PolySia-Entry-Illustrations")] = None,
):
    advice = None
    if body.later:
        body.later.require_after(body.source)
    if body.source:
        report, frame = discovery_search.review(body, for_assessment=True)
        advice = partial(discovery_review.suggestion, report.source, frame, report=report)
    return explore.shortlist(body,
                             illustrations=illustrations == "1", advice=advice)


@router.get("/workspace", **operation("workspace", response_model=m.Workspace))
def workspace(load=Depends(snapshot)):
    return load()


@router.post("/selection", **operation("selection", "save", response_model=SelectionReceipt))
def select(body: m.SaveSelection):
    return store.save_observation(body.model_dump(exclude_unset=True))


@router.post("/selection-edit", **operation("selectionEdit", "save", response_model=SelectionReceipt))
def edit_selection(body: m.EditSelection):
    return store.edit_selection(body.model_dump())


@router.post("/selection-budget", **operation("selectionBudget", "save", response_model=SelectionReceipt))
def save_decision(body: m.SaveDecision):
    return store.save_budget_review(body.model_dump())


@router.post("/settings", **operation("settings", "save", response_model=m.Settings))
def change_settings(body: m.UpdateSettings, request: Request):
    fields = body.model_dump(exclude_unset=True)
    if request.app.state.installed:
        return store.update_settings(fields, authorize=partial(owner_commit, request))
    return store.update_settings(fields)


@router.get("/settings", **operation("readPreferences", response_model=m.SettingsRead))
def read_preferences():
    return store.read_settings()


@router.post("/entry-example", **operation("entryExample", "preview", response_model=m.EntryIllustration))
def entry_example(body: m.EntryExample):
    return illustrate(body.model_dump(exclude_unset=True))


@router.post("/preview", **operation("preview", "preview", response_model=m.Preview))
def preview(request: Request, body: DraftCreate | DraftEdit):
    result = drafts.preview(body)
    venue = getattr(request.app.state, "order_host", None)
    if venue and (review := result.get("live")):
        from polysia.api.accounts import eligible_wallet
        account = eligible_wallet(request.app.state.account_peer, venue, body.id, review["terms_id"])
        if account:
            review.update(account=account,decision="review_existing")
    return result


@router.get("/draft-receipt", **operation("draftReceipt", response_model=m.DraftResult))
def saved_transition(query: Annotated[m.DraftLookup, Query()]):
    if int(query.revision) > 2147483647:
        raise WorkspaceError(Failure.INVALID, "Enter a valid saved revision.")
    return {"receipt": drafts.draft_receipt(query.draft, int(query.revision))}


@router.post("/draft", **operation("draft", "save", response_model=PersistedDraft))
def save_draft(body: CreateReviewedDraft | EditReviewedDraft):
    return drafts.save_draft(body)


@router.get(
    "/market-rules",
    **operation(
        "marketRules",
        responses={
            200: {"content": {"application/json": {"schema": {"$ref": "market-rules-v1.schema.json"}}}}
        },
    ),
)
def rules(query: Annotated[m.Market, Query()]):
    return wallet_positions.market_rules(query.model_dump())


@router.get(
    "/selection-review",
    **operation(
        "selectionReview",
        responses={
            200: {
                "content": {
                    "application/json": {"schema": {"$ref": "selection-review-v1.schema.json"}}
                }
            }
        },
    ),
)
def review(query: Annotated[AddressQuery, Query()]):
    return selection_review.review(query.address)
