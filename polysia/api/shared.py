"""Shared account commands carry their own receipts across optional report reads."""

from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Query
from pydantic import AfterValidator, BeforeValidator, Field, Json, WithJsonSchema, model_validator

from polysia.errors import SharedAccountMissing
from polysia import joint_forward, joint_period, joint_shadow, joint_source, joint_workspace
from polysia.api.boundary import ERRORS, Operation, external, operation
from polysia.api.query_types import Cursor, Day, Page, Run
from polysia.errors import Failure, WorkspaceError, decode
from polysia.strategy_models import CopySize, CopyRules, Policy
from polysia.value_types import choice, Address, Identifier, Money, ObservationId, SavedRevision, Strict
from polysia.shadow_evidence import MAX_TAPE_BYTES, RecordedTape, ReplayTape
from polysia.clock import bounds
from polysia.shadow_store import ReaderLimit

router = APIRouter(prefix="/api", route_class=Operation, responses=ERRORS, tags=["Shared","Browser"])
REPORTS = ("joint-forward-v1.schema.json", "joint-replay.schema.json")
Mode = Literal["joint_shadow_replay", "joint_shadow_forward"]


class Directory(Page):
    mode: Mode = None


class Member(Strict):
    weight: Annotated[str, Field(pattern=r"^[0-9]{1,2}(?:\.[0-9]{1,6})?$")] = None
    allocation_usd: Money = None
    sizing: CopySize = None
    rules: CopyRules = None
    revision: SavedRevision
    leader: Address
    name: Annotated[str, Field(min_length=1, max_length=80)]
    budget_usd: Money
    entry_usd: Money
    policy: Policy


class Summary(Strict):
    id: Identifier
    mode: Mode
    members: dict[Identifier, Member]
    start_ms: int
    paused: dict[Identifier, bool]
    interrupted: dict[Identifier, int] = None
    supervised: bool | None
    restore_hold: bool


class Accounts(Strict):
    accounts: list[Summary]
    next_cursor: Cursor | None


class Account(Strict):
    shared_account_id: Identifier


class Period(Account):
    first: Annotated[Day, Field(alias="from")]
    through: Day

    @model_validator(mode="after")
    def dates(self):
        bounds(self.first, self.through)
        return self


Draft = Annotated[
    tuple[Identifier, SavedRevision], BeforeValidator(lambda v: tuple(v) if isinstance(v, list) else v)
]


class Start(Account):
    drafts: Annotated[list[Draft], Field(min_length=2, max_length=2)] = choice("reviewed strategy pair", owner="Shared")
    cash: Money = choice("simulated USD", owner="Shared")


class Allocated(Start):
    weights: dict[Identifier, Annotated[str, Field(pattern=r"^[0-9]{1,2}(?:\.[0-9]{1,6})?$")]] = choice("percent of shared cash", "Shared pool", owner="Shared")


class Forward(Allocated):
    asset_cap_usd: Money = choice("simulated USD per outcome", owner="Shared")


class Recording(Start):
    source: Identifier
    window: ObservationId


def read_tape(value):
    if not isinstance(value, str) or not 1 <= len(value.encode()) <= MAX_TAPE_BYTES:
        raise WorkspaceError(Failure.INVALID, f"Provide replay JSON up to {MAX_TAPE_BYTES // 1024} KiB.")
    return decode(value)


class Replay(Allocated):
    start_ms: Annotated[int, Field(gt=0, lt=3_900_000_000_000)] = choice("Unix milliseconds", owner="Shared")
    tape: Annotated[
        ReplayTape,
        BeforeValidator(read_tape, json_schema_input_type=Json[ReplayTape]),
        AfterValidator(RecordedTape._from_deliveries),
        Field(description=f"Replay observations encoded as JSON. UTF-8 limit {MAX_TAPE_BYTES // 1024} KiB."),
    ]


class Observed(Account):
    version: ObservationId


class MemberControl(Observed):
    member: Identifier


class Step(Observed):
    step_id: Identifier
    compact: bool = False


class Progress(Observed):
    finished: bool


ForwardReport = Annotated[dict, WithJsonSchema({"$ref": REPORTS[0]})]
ReplayReport = Annotated[dict, WithJsonSchema({"$ref": REPORTS[1]})]


class Receipt(Account):
    outcome: Literal["committed", "unchanged"]
    current: ForwardReport | ReplayReport | None


class ControlReceipt(Receipt):
    action: Literal["pause", "resume", "release", "supervise", "unsupervise"]
    member: Identifier | None
    reviewed_version: ObservationId
    version: ObservationId
    paused: Annotated[dict[Identifier, bool], Field(min_length=2, max_length=2)]
    supervised: bool | None
    restore_hold: bool


class SubscriptionReceipt(ControlReceipt):
    action: Literal["supervise", "unsupervise"]
    member: None
    supervised: bool
    current: ForwardReport | None


class ForwardReceipt(Receipt):
    current: ForwardReport | None


class ReplayReceipt(Receipt):
    current: ReplayReport | None


class StepReceipt(Receipt):
    step_id: Identifier
    decision: Annotated[str, Field(min_length=1)]
    current: Progress | ReplayReport | None


def receipt(account_id, result, *, compact=False):
    # The acknowledged SQL transaction is independent of this later snapshot.
    try:
        if compact:
            _, version, done = joint_workspace.replay_progress(account_id)
            view = Progress(
                shared_account_id=str(account_id), version=version, finished=done
            ).model_dump()
        else:
            view = joint_shadow.report(account_id)
    except Exception:
        view = None
    return {"shared_account_id": str(account_id), "current": view, **result}


def commit(command, *args, **kwargs):
    try:
        return command(*args, **kwargs)
    except SharedAccountMissing:
        raise
    except ReaderLimit as exc:
        raise WorkspaceError(Failure.CONFLICT, str(exc), 'reader_limit') from exc
    except ValueError as exc:
        raise WorkspaceError(
            Failure.CONFLICT, "Check the selected inputs, version and account holds."
        ) from exc


@router.get("/joint-source", **operation("jointSource", responses=external("recorded-source.schema.json")))
def source(query: Annotated[Run, Query()]):
    return joint_source.preview(UUID(query.run))


@router.get("/joint-list", **operation("jointList", response_model=Accounts))
def accounts(query: Annotated[Directory, Query()]):
    try:
        return joint_workspace.listing(query.model_dump(exclude_none=True))
    except ValueError as exc:
        raise WorkspaceError(Failure.INVALID, "Invalid shared directory cursor.") from exc


@router.get("/joint-report", **operation("jointReport", responses=external(*REPORTS)))
def report(query: Annotated[Account, Query()]):
    return joint_shadow.report(UUID(query.shared_account_id))


@router.get("/joint-period", **operation("jointPeriod", responses=external("joint-period-v1.schema.json")))
def period(query: Annotated[Period, Query()]):
    return joint_period.report(UUID(query.shared_account_id), query.first, query.through)


class ReviewedForward(Forward):
    review: ObservationId


class ReviewedRecording(Recording):
    review: ObservationId


class ReviewedReplay(Replay):
    review: ObservationId


class FrozenReplay(Strict):
    schedule: list[tuple[Annotated[int, Field(ge=0)], Identifier | Literal[""]]]
    first_claim: tuple[Annotated[int, Field(ge=0)], Identifier | Literal[""]] | None
    start_ms: int
    source: Literal["recorded", "supplied"]
    events: ReplayTape


ExposureAmount = Annotated[str, Field(pattern=r"^[0-9]+(?:\.[0-9]+)?$")]


class OutcomeExposure(Strict):
    held_by_member: dict[Identifier, ExposureAmount]
    asset: Annotated[str, Field(min_length=1, max_length=85)]
    held_usd: ExposureAmount
    reserved_usd: ExposureAmount
    sale_shares: ExposureAmount
    proposed_usd: Money | Literal["0"]
    proposed_member: Identifier | None


class EventExposure(Strict):
    event_id: Annotated[str, Field(pattern=r"^[1-9][0-9]{0,30}$")]
    outcomes: Annotated[list[OutcomeExposure], Field(min_length=1)]
    held_usd: ExposureAmount
    reserved_usd: ExposureAmount
    proposed_usd: Money | Literal["0"]


class SharedExposure(Strict):
    source: Literal["public", "recorded", "supplied"]
    events: list[EventExposure]
    unlinked: list[OutcomeExposure]
    excluded: Annotated[int, Field(ge=0)]


class StartReview(Account):
    activation_available: bool
    existing: bool
    exposure: SharedExposure
    mode: Mode
    members: dict[Identifier, Member]
    cash: Money
    asset_cap_usd: Money | None
    replay: FrozenReplay | None
    leaders: int
    review: ObservationId


def prepare(body, proof):
    key = UUID(body.shared_account_id)
    args = (key, body.drafts, body.cash)
    if isinstance(body, Forward):
        return commit(joint_forward.create, *args, body.asset_cap_usd, review=proof, receipt=True, weights=body.weights)
    if isinstance(body, Recording):
        return commit(joint_shadow.create, *args, None, None, recorded=(UUID(body.source), body.window),
                      review=proof, receipt=True)
    return commit(joint_shadow.create, *args, body.start_ms, body.tape,
                  review=proof, receipt=True, weights=body.weights)


@router.post("/joint-review", **operation("jointReview", "preview", limit=790528, response_model=StartReview))
def review_start(body: Forward | Recording | Replay):
    return prepare(body, joint_shadow.PREVIEW)


@router.post("/joint-start", **operation("jointStart", "activate", limit=790528, response_model=ReplayReceipt))
def start(body: ReviewedRecording | ReviewedReplay):
    return receipt(UUID(body.shared_account_id), prepare(body, body.review))


@router.post("/joint-forward-start", **operation("jointForwardStart", "activate", response_model=ForwardReceipt))
def forward(body: ReviewedForward):
    return receipt(UUID(body.shared_account_id), prepare(body, body.review))


@router.post("/joint-step", **operation("jointStep", "step", response_model=StepReceipt))
def step(body: Step):
    key = UUID(body.shared_account_id)
    return receipt(key, commit(joint_workspace.step, key, body.version, body.step_id), compact=body.compact)


def control(body, action):
    key = UUID(body.shared_account_id)
    result = commit(joint_shadow.control, key, action, getattr(body, "member", None), expected=body.version)
    return receipt(key, result)


@router.post("/joint-release", **operation("jointRelease", "control", response_model=ControlReceipt))
def release(body: Observed):
    return control(body, "release")


@router.post("/joint-pause", **operation("jointPause", "control", response_model=ControlReceipt))
def pause(body: MemberControl):
    return control(body, "pause")


@router.post("/joint-resume", **operation("jointResume", "control", response_model=ControlReceipt))
def resume(body: MemberControl):
    return control(body, "resume")


def subscription(body, enabled):
    key = UUID(body.shared_account_id)
    return receipt(key, commit(joint_forward.subscribe, key, enabled, expected=body.version, receipt=True))


@router.post("/joint-supervise", **operation("jointSupervise", "control", response_model=SubscriptionReceipt))
def supervise(body: Observed):
    return subscription(body, True)


@router.post("/joint-unsupervise", **operation("jointUnsupervise", "control", response_model=SubscriptionReceipt))
def unsupervise(body: Observed):
    return subscription(body, False)
