"""Public observations, retained projections and private workspace commands."""

from operator import is_none
from typing import Annotated, Literal

from pydantic import Field, StringConstraints, field_validator

from polysia.api.query_types import AddressQuery
from polysia.discovery_measures import Evidence, Measures
from polysia.discovery_capture import Automatic, ComparisonPanel
from polysia.discovery_copy import ArrivalSample
from polysia.discovery_review import DecisionLink, Later, Publication, Suggestion
from polysia.search_contract import ATTEMPTS_PER_CHECK, METHOD, MAX_ATTEMPTS, MAX_CYCLES, MAX_MINUTES
from polysia.pricing import MAX_DELAY_MS, MAX_INTENTS
from polysia.discovery_models import Comparison, ResearchTrial, DiscoveryLayout, LinkedRun, SelectionReceipt
from polysia.strategy_models import Allocation, EntryExample, DraftCreate, DraftEdit, PersistedDraft, Policy
from polysia.value_types import (
    Address,
    Asset,
    ExistingRevision,
    Family,
    Identifier,
    SavedRevision,
    Money,
    ObservationId,
    Period,
    Revision,
    Strict,
    choice,
)

Instant = Annotated[str, Field(json_schema_extra={"format": "date-time"})]
Exact = Annotated[str, Field(pattern=r"^-?[0-9]+(?:\.[0-9]+)?$")]
Amount = Annotated[str, Field(pattern=r"^[0-9]+(?:\.[0-9]+)?$")]
Cursor = Annotated[str, Field(pattern="^[ -~]{1,4096}$")]
Hash = Annotated[str, Field(pattern="^0x[0-9a-fA-F]{64}$")]
Appearance = Literal["system", "dark", "light"]
TableSpacing = Literal["auto", "standard", "compact"]
Sort = Literal["pnl", "volume"]
Panel = Literal["activity", "positions", "closed", "history", "statistics"]
Status = Literal["observed_fit", "no_match", "insufficient_evidence"]


class RankingQuery(Strict):
    family: Family
    period: Period = "week"
    category: Literal["overall", "sports", "esports", "combos"] = None


class BoardQuery(RankingQuery):
    sort: Sort = "pnl"
    cursor: Cursor = None


class StandingQuery(RankingQuery, AddressQuery):
    discovery: ObservationId = None


class SampleBoard(Strict):
    period: Literal["all","week"]
    observed_at: Instant
    size: int
    more: bool


class SampleScope(Strict):
    method: Literal[METHOD]
    observed_at: Instant
    participants: int
    buyers: int
    additional: int
    overlap: int
    more: bool
    rejected: int
    boards: list[SampleBoard]
    panels: dict[str, Evidence[ComparisonPanel]] = {}


class ObservedActivity(Strict):
    days: int
    markets: int
    purchases: int
    purchased_markets: int
    bought_usdc: Amount | None
    turnover_usdc: Amount | None
    ambiguous: int
    latest: Instant


class CapturedResearch(Automatic):
    address: Address
    revision: ObservationId
    window: ObservedActivity = None


class StudyReceipt(Measures):
    revision: ObservationId


class Buyer(AddressQuery):
    automatic: CapturedResearch = None
    study: StudyReceipt = None
    unattributed_buy_at: Instant = None
    activity: ObservedActivity = None
    name: str
    side: Literal["BUY"]
    event: str
    condition: Hash
    transaction: Hash
    asset: Asset
    at: Instant
    events: int
    priority: Literal["recent","light"]


class DiscoveryEvidence(Strict):
    revision: ObservationId
    basis: SampleScope
    buyer: Buyer


class DetailQuery(AddressQuery):
    family: Family
    panel: Panel
    cursor: Cursor = None


class SearchQuery(Strict):
    term: Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=80)]
    cursor: Cursor = None


class Market(Strict):
    slug: Annotated[str, Field(max_length=256, pattern="^[a-z0-9]+(?:-[a-z0-9]+)*$")]
    condition_id: Hash
    asset_id: Asset


class Observed(Strict):
    source: str
    observed_at: Instant
    stale: bool


class Profile(AddressQuery):
    name: str


class Ranking(Profile):
    rank: int | None
    pnl: Exact | None
    volume: Exact | None


class Metric(Strict):
    id: str
    unit: str
    meaning: str


class Definitions(Strict):
    pnl: Metric
    volume: Metric


class RankedSource(Observed):
    source_id: Literal["perps_leaderboard", "data_standing"]
    source_version: Literal[1, 2]


class Page(RankedSource):
    family: Family
    period: Period
    category: str | None
    sort: Sort
    definitions: Definitions
    rows: list[Ranking]
    provider_at: Instant | None
    total: int | None
    coverage: str


class ResearchBoard(Page):
    next_cursor: Cursor | None


class BuyerWindow(Strict):
    page: Annotated[int, Field(ge=1,le=42)]
    total: Annotated[int, Field(ge=0,le=500)]
    order: Literal["seed","days","markets","small","sparse","light"]


class DiscoverySample(Strict):
    window: BuyerWindow
    revision: ObservationId
    basis: SampleScope
    ranked: ResearchBoard
    buyers: list[Buyer]


class SearchReference(Strict):
    lifetime: Identifier
    reference: Identifier


class StartSearch(SearchReference):
    trial: ResearchTrial = Field(default=None, exclude_if=is_none)
    settlements: bool = False
    enrich: bool = False
    action: Literal["start"]
    units: Annotated[int, Field(ge=ATTEMPTS_PER_CHECK, le=MAX_ATTEMPTS)]
    cycles: Annotated[int, Field(ge=1, le=MAX_CYCLES)]
    minutes: Annotated[int, Field(ge=1, le=MAX_MINUTES)]


class ChangeSearch(SearchReference):
    action: Literal["stop", "resume"]
    search: Identifier
    generation: ExistingRevision


class LimitSearch(SearchReference):
    action: Literal["limit"]
    search: Identifier
    generation: ExistingRevision
    ceiling: Annotated[int, Field(ge=0, le=MAX_ATTEMPTS)]


class AppliedSearch(SearchReference):
    trial: ResearchTrial = None
    runs: int = 0
    settlements: bool = False
    enrich: bool = False
    search: Identifier
    generation: ExistingRevision
    phase: Literal["ready","running","paused","stopped"]
    units: Annotated[int, Field(ge=ATTEMPTS_PER_CHECK,le=MAX_ATTEMPTS)]
    ceiling: Annotated[int, Field(ge=0,le=MAX_ATTEMPTS)]
    minutes: Annotated[int, Field(ge=1,le=MAX_MINUTES)]
    cycles: Annotated[int, Field(ge=1, le=MAX_CYCLES)]
    completed: Annotated[int, Field(ge=0,le=MAX_CYCLES)]
    used: Annotated[int, Field(ge=0,le=MAX_ATTEMPTS)]
    expires_ms: int


class SearchGrant(Strict):
    trial: ResearchTrial = None
    runs: int = 0
    settlements: bool = False
    retain_until_ms: int = None
    enrich: bool = False
    control: Identifier | None
    settled: bool
    closed: bool
    search: Identifier
    generation: ExistingRevision
    phase: Literal["ready", "running", "paused", "stopped", "complete"]
    reason: str
    units: int
    ceiling: int
    minutes: int
    cycles: int
    completed: int
    used: int
    due_ms: int
    expires_ms: int
    pages: int
    available: bool
    actions: list[Literal["limit", "resume", "stop"]] | None
    current: bool


class RecordingStatus(Strict):
    status: Literal["missing", "clock", "outside", "invalid", "incomplete", "complete"]
    tested: int
    invalid: int
    limited: int
    incomplete: int


class SampleRecord(Strict):
    recording: RecordingStatus | None = Field(default=None, exclude_if=is_none)
    cycle: int
    used: int
    late_ms: int
    observed_at: Instant
    new_buyers: int
    total_buyers: int
    changed: int
    overlap: Literal["initial", "shared", "disjoint", "empty"]
    interval_ms: int
    next_due_ms: int | None


class SearchHistory(Strict):
    record: SampleRecord = None
    can_start: bool
    lifetime: Identifier
    now_ms: int
    history: list[SearchGrant]
    selected: Identifier | None
    applied: AppliedSearch | None
    request: StartSearch | ChangeSearch | LimitSearch | None
    sample: DiscoverySample | None


class SearchLookup(Strict):
    cycle: Annotated[int, Field(ge=1, le=MAX_CYCLES)] = None
    reference: Identifier = None
    cursor: Annotated[str, Field(pattern="^[a-f0-9]{64}:(seed|days|markets|small|sparse|light):([1-9]|[1-3][0-9]|4[0-2])$")] = None

    @field_validator("cycle", mode="before")
    @classmethod
    def parse_cycle(cls, value):
        # HTTP query parameters arrive as text. Accept only canonical positive
        # decimal indices. The strict field still owns the supported range.
        if (isinstance(value, str) and 0 < len(value) <= len(str(MAX_CYCLES))
                and value.isascii() and value.isdigit() and not value.startswith("0")):
            return int(value)
        return value


class Scope(Strict):
    family: Family
    category: str | None
    metric: Literal["pnl_rank"]


class StandingEvidence(RankedSource, Ranking):
    discovery: DiscoveryEvidence = None
    period: Period
    family: Family
    observation_id: ObservationId
    category: str | None
    sort: Sort
    definitions: Definitions
    standing_observed_at: Instant
    standing_scope: Scope
    standing_available: bool
    standing_stale: bool
    provider_at: Instant | None


class Standing(Page):
    address: Address
    observation_id: ObservationId | None
    projection: StandingEvidence | None


class Search(Observed):
    profiles: list[Profile]
    next_cursor: Cursor | None
    depth_limited: bool


class DetailRow(Strict):
    label: str
    asset_id: Annotated[str, Field(min_length=1, max_length=128)] = None
    market_identity: Market | None = None
    event_kind: Annotated[str, Field(min_length=1)] = None
    value: Exact | None
    unit: str | None
    at: Instant | None
    market: str | None
    action: str | None


class Detail(Observed):
    family: Family
    address: Address
    panel: Panel
    rows: list[DetailRow]
    next_cursor: Cursor | None
    coverage: str
    reason: str | None


class Compare(Comparison):
    source: Publication = None
    later: Later = None


class Levels(Strict):
    hash: str | None = None
    tick: Amount = None
    minimum: Amount = None
    bid: Amount = None
    bid_size: Amount = None
    source_ms: int = None
    received_ms: int = None


class Book(Levels):
    tick: Amount
    minimum: Amount
    source_ms: int
    received_ms: int
    ask: Amount
    ask_size: Amount
    depth: Amount
    at: Instant
    minimum_cost: Amount


class Sample(Observed):
    sample_size: Annotated[int, Field(ge=0, le=10)]
    transaction: Hash = None
    side: Literal["BUY", "SELL"] = None
    asset: Asset = None
    condition: Hash = None
    shares: Amount = None
    outcome_index: int | None = None
    trade_at: Instant = None
    market: str | None = None
    outcome: str | None = None
    price: Amount = None
    reason: str = None
    observed_levels: Levels = None
    more: bool
    book: Book | None


class Quote(Strict):
    """At the matching ask, round shares down to hundredths and fees up to millionths of a simulated USD. Visible depth can limit fills."""

    source_at: Instant
    ask_usd_per_share: Amount
    requested_shares: Amount
    gross_usd: Amount
    assumed_fee_usd: Amount
    reserve_usd: Amount
    minimum_shares: Amount
    ask_depth_shares: Amount


class Assessment(Strict):
    address: Address
    status: Status
    reason: str
    primary_reason: str
    reason_code: Literal[
        "fit",
        "minimum",
        "insufficient_depth",
        "missing_book",
        "missing_clock",
        "invalid_timing",
        "unsupported_precision",
        "not_retained",
        "unavailable",
        "adverse",
        "stale",
        "incomplete",
        "invalid",
        "depth",
        "ask",
        "bid",
    ]


class BudgetEvidence(Assessment, Allocation):
    suggestion: Suggestion = None
    family: Literal["predictions"]
    observation_id: ObservationId
    source: str
    source_id: Literal["predictions_activity_clob"]
    source_version: Literal[2]
    observed_at: Instant
    currency: Literal["USD"]
    rule_version: Literal["shadow-fixed-entry.v1"]
    decision_ms: int
    age_limit_ms: Literal[MAX_DELAY_MS]
    market: str | None
    minimum_cost: Amount | None
    sample: Sample
    entry_quote: Quote | None


class AssessedWallet(Assessment):
    sample: Sample | None
    observation_id: ObservationId | None
    projection: BudgetEvidence | None
    entry_quote: Quote | None = None


class InitialCapacity(Strict):
    basis: Literal["initial_budget"]
    spendable_usd: Amount
    entry_usd: Amount
    cash_allowances: Annotated[int, Field(ge=0)]
    remaining_approvals: Literal[MAX_INTENTS]
    hold: None
    full_allowance_entries: Annotated[int, Field(ge=0)]


class Shortlist(Allocation):
    entry_capacity: InitialCapacity = None
    universe: str
    considered: int
    eligible: int
    excluded: int
    unknown: int
    results: list[AssessedWallet]


class SaveSelection(AddressQuery):
    family: Family
    period: Period
    observation_id: ObservationId
    category: str | None = None


class EditSelection(AddressQuery):
    family: Family
    revision: ExistingRevision
    label: Annotated[str, Field(max_length=80)]
    note: Annotated[str, Field(max_length=1000)]
    visible: bool


class SaveDecision(AddressQuery):
    revision: ExistingRevision
    observation_id: ObservationId


class Selection(SelectionReceipt):
    label: str
    note: str
    evidence: StandingEvidence
    saved_at: Instant
    budget_review: BudgetEvidence = None
    first_budget_review: BudgetEvidence = None


RefreshRate = Literal["normal", "reduced"]


class Preferences(Allocation):
    operations_refresh: RefreshRate = "normal"
    discovery_layout: DiscoveryLayout = None
    appearance: Appearance
    table_spacing: TableSpacing
    time_zone: str


class PreferenceChanges(Strict):
    operations_refresh: RefreshRate = choice("Operations refresh interval", "Unchanged", owner="Settings")
    discovery_layout: DiscoveryLayout = choice("research columns", "Unchanged", owner="Settings")
    budget_usd: Money = choice("USD per strategy", "Unchanged", owner="Settings", timing="New draft defaults after save")
    entry_usd: Money = choice("USD per entry including costs", "Unchanged", owner="Settings", timing="New draft defaults after save")
    policy: Policy = choice("base exit", "Unchanged", owner="Settings", timing="New draft defaults after save")
    table_spacing: TableSpacing = choice("table spacing", "Unchanged", owner="Settings")
    appearance: Appearance = choice("theme", "Unchanged", owner="Settings")
    time_zone: str = choice("display time zone", "Unchanged", owner="Settings")


class ChangePeriod(Strict):
    command: Identifier = None
    revision: Revision
    period: Period = choice("ranking window", owner="Settings")
    preferences: PreferenceChanges = None


class ChangePreferences(Strict):
    command: Identifier = None
    revision: Revision
    preferences: PreferenceChanges


UpdateSettings = ChangePeriod | ChangePreferences


class Settings(Strict):
    command: Identifier = None
    period: Period
    revision: Annotated[int, Field(ge=0, le=2147483647)]
    preferences: Preferences


class SettingOrigin(Strict):
    revision: Annotated[int, Field(ge=0, le=2147483647)]
    changed_at: Instant | None


class SettingsChange(Strict):
    earlier: dict[str, SettingOrigin] = Field(default_factory=dict)
    command: Identifier = None
    previous: Settings
    changed_at: str
    keys: list[str]


class SettingsRead(Settings):
    change: SettingsChange = None


class Workspace(SettingsRead):
    selections: list[Selection]
    drafts: list[PersistedDraft]
    linked_runs: list[LinkedRun]


class ReviewRules(Strict):
    rule: str
    unit: str
    allocation: str
    policy: Policy
    fee_rate: str
    fee_increment: str
    share_increment: str
    max_delay_ms: int
    adverse_deviation: str
    max_intents: int
    sale_limits: dict[str, int | str] | None


class ExampleEvidence(Strict):
    basis: EntryExample
    leader_shares: Literal["9", "11"]
    stop_bid: str | None
    profit_bid: str | None
    source_ms: int
    dispatch_ms: int


class ExampleCopy(ExampleEvidence):
    status: Literal["copy"]
    cause: None
    debit: str
    reason: Literal["First eligible buy in an empty account"]


class ExampleSkip(ExampleEvidence):
    status: Literal["skip"]
    cause: Literal["above_limit","below_limit","below_minimum","entry_cap","source_floor","order_floor",
                   "outcome_usd","condition_usd","run_usd","account_usd","rule"]
    debit: Literal["0"]
    reason: str


class ExampleUnknown(ExampleEvidence):
    status: Literal["unknown"]
    cause: None
    debit: None
    reason: str


class WorkedEntry(Strict):
    decision: ExampleCopy | ExampleSkip | ExampleUnknown
    leader_shares: str
    leader_gross: str
    target: str
    fee: str
    target_cost: str
    debit: str
    skip: Literal["rounded size below market minimum","target exceeds all-in entry ceiling",
                  "target exceeds remaining spendable cash"] | None


class WorkedWindow(Strict):
    start: str
    end: str
    seconds: str


class EntryIllustration(Strict):
    windows: list[WorkedWindow]
    plan: EntryExample
    price: str
    limit: str | None
    minimum: str
    examples: tuple[WorkedEntry, WorkedEntry]


class LiveProposal(Strict):
    draft: Identifier
    revision: SavedRevision
    terms_id: ObservationId
    mode: Literal["live"]
    decision: Literal["disabled","review_existing","review_required"]
    blocker: Literal["installation","account","signer","selection","halted","entries_paused"] = Field(
        default=None, exclude_if=is_none)
    authorized_debit: Literal["0"]
    account: Address | None


TapeCount = Annotated[int, Field(ge=0, le=512)]


class HistoricalTiming(Strict):
    address: Address
    terms_id: ObservationId
    run: Identifier
    cutoff: Annotated[str, Field(pattern="^[1-9][0-9]{0,18}$")]
    start_ms: int
    through_ms: int
    clock: Literal["recorded", "execution"]
    total: TapeCount
    inside: TapeCount
    outside: TapeCount
    unknown: TapeCount
    unlinked: TapeCount
    expired_on_arrival: TapeCount
    arrivals: ArrivalSample | None = None


class Preview(Strict):
    decision: DecisionLink = None
    timing: HistoricalTiming = None
    live: LiveProposal = None
    base: DraftCreate | DraftEdit
    rules: ReviewRules
    review: ObservationId
    save_reference: ObservationId
    activation_review: ObservationId | None
    terms_id: ObservationId
    preview: Annotated[str, Field(min_length=1)]


class DraftLookup(Strict):
    draft: Identifier
    revision: Annotated[str, Field(pattern="^[1-9][0-9]{0,9}$")]


class DraftReceipt(Strict):
    draft_id: Identifier
    revision: SavedRevision
    reference: ObservationId
    terms_id: ObservationId
    recorded_at: Instant
    same_lifetime: bool


class DraftResult(Strict):
    receipt: DraftReceipt | None
