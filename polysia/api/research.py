"""Public observations and private research operations."""

from functools import partial
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Header, Query

from polysia import (
    discovery_data,
    discovery_detail,
    discovery_search,
    discovery_review,
    discovery_timing,
    discovery_schema as store,
    explore,
    selection_review,
    wallet_positions,
)
from polysia.api import models as m
from polysia.api.boundary import ERRORS, Operation, operation
from polysia.errors import Failure, WorkspaceError
from polysia.preview import illustrate, review_stamp, rules as review_rules, save_reference, with_preview
from polysia.research import DraftCreate, DraftEdit, PersistedDraft, SelectionReceipt

router = APIRouter(prefix="/api", route_class=Operation, responses=ERRORS, tags=["Research", "Browser"])


public = APIRouter(prefix="/api", route_class=Operation, responses=ERRORS, tags=["Research"])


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


@public.get("/leaderboard", **operation("leaderboard", response_model=m.Leaderboard))
def leaderboard(query: Annotated[m.LeaderboardQuery, Query()]):
    return discovery_data.leaderboard(query.period, query.cursor)


@public.get("/trader", **operation("trader", response_model=m.Trader))
def trader(query: Annotated[m.TraderQuery, Query()]):
    return discovery_data.trader(query.address, query.period)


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
    if body.later and not body.source:
        raise WorkspaceError(Failure.INVALID, "Choose the original check before comparing later results.")
    if body.source:
        request = discovery_review.Review.model_validate(
            body.model_dump(include={"source", "addresses", "later"}, exclude_unset=True)
        )
        report, frame = discovery_search.review(request, for_assessment=True)
        advice = partial(discovery_review.suggestion, report.source, frame, report=report)
    return explore.shortlist(body.model_dump(exclude={"source", "later"}),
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
def change_settings(body: m.UpdateSettings):
    return store.update_settings(body.model_dump(exclude_unset=True))


@router.post("/entry-example", **operation("entryExample", "preview", response_model=m.EntryIllustration))
def entry_example(body: m.EntryExample):
    return illustrate(body.model_dump(exclude_unset=True))


@router.post("/preview", **operation("preview", "preview", response_model=m.Preview))
def preview(body: DraftCreate | DraftEdit):
    draft = body.model_dump(exclude_unset=True)
    rendered = with_preview(draft)
    with store.connect() as db:
        db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        instance = store.database_instance(db)
        store.check_edit(db, instance, draft)
        review = review_stamp(instance, "save", draft, rendered["terms_id"])
        proposal = {}
        saved = db.execute("""SELECT evidence, floor(extract(epoch FROM clock_timestamp())*1000)::bigint
            FROM discovery_selections WHERE family='predictions' AND address=%s""", (draft["address"],)).fetchone()
        if saved:
            decision = discovery_review.decision_link(saved[0],draft,rendered["terms_id"],saved[1])
            if decision:
                proposal["decision"] = decision
        timing = discovery_timing.retained(db, draft, rendered["terms_id"], selection=saved)
        if timing is not None:
            proposal["timing"] = timing
        if body.revision:
            from polysia.foundation import validate_mode
            validate_mode()
            receipt = db.execute("SELECT terms_id FROM draft_receipts WHERE draft_id=%s AND revision=%s",
                                 (body.id, body.revision)).fetchone()
            if receipt and receipt[0] == rendered["terms_id"]:
                proposal["live"] = dict(draft=body.id, revision=body.revision, terms_id=receipt[0],
                                        mode="live", decision="disabled", authorized_debit="0", account=None)
        return dict(proposal, base=draft, rules=review_rules(body.policy), preview=rendered["preview"], terms_id=rendered["terms_id"],
                    review=review, save_reference=save_reference(review),
                    activation_review=review_stamp(instance, "activate", draft, rendered["terms_id"]) if body.revision else None)


@router.get("/draft-receipt", **operation("draftReceipt", response_model=m.DraftResult))
def saved_transition(query: Annotated[m.DraftLookup, Query()]):
    if int(query.revision) > 2147483647:
        raise WorkspaceError(Failure.INVALID, "Enter a valid saved revision.")
    return {"receipt": store.draft_receipt(query.draft, int(query.revision))}


@router.post("/draft", **operation("draft", "save", response_model=PersistedDraft))
def save_draft(body: m.CreateReviewedDraft | m.EditReviewedDraft):
    return store.save_draft(body.model_dump(exclude={"review"}, exclude_unset=True), review=body.review)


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
def review(query: Annotated[m.AddressQuery, Query()]):
    return selection_review.review(query.address)
