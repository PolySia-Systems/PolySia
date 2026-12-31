"""Spend-limited instructions. Only a host-bound, qualified receiver can provide market or fill evidence."""
from contextlib import nullcontext
from datetime import datetime
from decimal import Decimal as D
from operator import is_none
from time import monotonic_ns, time_ns
from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field, model_validator

from polysia import account_access as access, execution as orders
from polysia.account_access import Subject, Money
from polysia.execution import require, stamp
from polysia.execution_report import PriceBasis, price_basis
from polysia.foundation import connect, installed_release, workspace_operation
from polysia.lifetime import instance_stamp
from polysia.value_types import Money as Budget
from polysia.value_types import Address, Asset, Identifier, Name, ObservationId, SavedRevision, Strict


class CopySelection(Strict):
    draft: Identifier
    terms: ObservationId


class WeightedSelection(CopySelection):
    revision: SavedRevision
    leader: Address
    weight: Money


class AllocationRequest(Strict):
    exit_turnover: Money = Field(default=None, exclude_if=is_none)
    live: Literal[True] = Field(default=None, exclude_if=is_none)
    future: Literal[True] = Field(default=None, exclude_if=is_none)
    subject: Subject
    maximum: Budget
    fees: Money
    members: Annotated[list[WeightedSelection], Field(max_length=16)]
    automatic: Literal[True] = Field(default=None, exclude_if=is_none)
    groups: dict[Identifier,Identifier] | None = Field(default=None, exclude_if=is_none)
    reductions: Literal[True] = Field(default=None, exclude_if=is_none)


class MarketSelection(Strict):
    slug: Annotated[str, Field(pattern=r"^[a-z0-9][a-z0-9-]{0,159}$")]
    outcome: Literal[0,1]


class Instrument(MarketSelection):
    asset: Asset
    when_open: Literal[True] = Field(default=None, exclude_if=is_none)


class SessionLimit(Strict):
    """Expiring wallet scope with fixed outcomes or explicit future leader markets."""
    live: Literal[True] = Field(default=None, exclude_if=is_none)
    mandate: Identifier
    run: Identifier
    writer: Identifier
    route: Identifier
    generation: Annotated[int, Field(gt=0)]
    asset: Asset = Field(default=None, exclude_if=is_none)
    future: Literal[True] = Field(default=None, exclude_if=is_none)
    market: MarketSelection | None = Field(default=None, exclude_if=is_none)
    additional: Annotated[list[Instrument],Field(min_length=1,max_length=access.SCOPE_LIMIT-1)] = Field(default=None,exclude_if=is_none)
    manual: bool
    host_intervention: bool
    expires_ms: int
    entries: Annotated[int, Field(ge=1,le=access.INSTRUCTION_LIMIT)]
    per_order: Money
    automatic: Literal[True] = Field(default=None, exclude_if=is_none)
    reductions: Literal[True] = Field(default=None, exclude_if=is_none)

    @model_validator(mode="after")
    def selection(self):
        if self.future:
            if self.asset or self.market or self.additional or not self.automatic or self.manual:
                raise ValueError("Future markets require a separate automatic scope")
        elif not self.asset:
            raise ValueError("Select an outcome")
        return self

    def assets(self):
        return [] if self.future else [self.asset]+[item.asset for item in self.additional or ()]


class Retiring(Strict):
    mandate: Identifier
    revision: SavedRevision
    lots: dict[Identifier,orders.CarriedLot] | None = Field(default=None, exclude_if=is_none)


class AllocationReview(Strict):
    plan: AllocationRequest
    budgets: dict[Identifier, Money]
    residue: Money
    reference: ObservationId
    decision: Literal["disabled","review_required"]
    permission: SessionLimit = None
    replaces: Retiring | None = None


class ConfirmAllocation(Strict):
    plan: AllocationRequest
    reference: ObservationId
    mandate: Identifier
    request: Identifier | None = None


class AllocationReceipt(Strict):
    review: AllocationReview
    request: Identifier | None


class AllocationResult(Strict):
    subject: Subject
    accepted: AllocationReceipt | None
    control: Literal["unverified", "stopped", "paused", "expired", "check_orders"]


class ResolveAllocation(Strict):
    subject: Subject
    request: Identifier


class AllocationOutcome(ResolveAllocation):
    accepted: AllocationReceipt | None
    status: Literal["accepted","withdrawn"]


def stored_receipt(data):
    """Decode pre-session journal evidence for readback only. Never issue a permission."""
    review = data["review"]
    if "controlled" in review:
        require("permission" not in review and review["decision"]=="disabled","Ambiguous prior receipt")
        archived = dict(review)
        archived["permission"] = archived.pop("controlled")
        data = dict(data,review=archived)
    return AllocationReceipt.model_validate(data)


def checked_receipt(evidence, subject, owner, grant):
    """Reconstruct the original decision independently of today's drafts or available offer."""
    receipt = stored_receipt(evidence["allocation"])
    review = receipt.review
    plan, limit = review.plan, review.permission
    members = {m.draft: dict(leader=m.leader) for m in plan.members}
    require(limit and len(plan.members)==len(members)
            and plan.live is limit.live is grant.live
            and plan.future is limit.future is grant.future
            and (review.replaces.lots if review.replaces else None)==grant.lots
            and plan.subject.model_copy(update={"revision":subject.revision})==subject
            and 0<plan.subject.revision<=subject.revision
            and (owner.operation,owner.wallet,owner.session,owner.signer)==
                (evidence["grant_revision"],grant.wallet,grant.session,grant.signer)
            and grant.wallet==subject.wallet and grant.session==subject.session
            and (plan.maximum,plan.fees)==(evidence["maximum"],grant.fees)
            and grant.account_usd==evidence["account_usd"]
            and ((grant.actions==["reduce","reconcile","cancel"] and plan.reductions and grant.lots
                  and review.replaces and grant.turnover==plan.exit_turnover) if plan.exit_turnover is not None else
                 (grant.turnover==plan.maximum and (grant.actions==["increase","reconcile","cancel"]+
                  (["reduce"] if plan.reductions else []) or not plan.automatic and grant.actions==["increase","reconcile"])))
            and grant.loss==plan.maximum
            and (grant.account_usd is None or D(plan.maximum)<=D(grant.account_usd))
            and {m.draft:m.terms for m in plan.members}==grant.strategies
            and {m.draft:m.weight for m in plan.members}==grant.weights
            and limit.mandate==grant.reference and limit.run==grant.run
            and limit.route==grant.route and limit.generation==grant.generation
            and limit.entries==grant.entries and limit.per_order==grant.per_order
            and limit.assets()==grant.assets and limit.manual==grant.manual
            and plan.automatic==limit.automatic
            and plan.reductions==limit.reductions
            and (not plan.reductions or plan.automatic or (not plan.members and limit.manual))
            and plan.groups==grant.groups and (not grant.groups or grant.monitor and
                grant.groups.keys()==members.keys() and all(grant.groups.get(k)==k for k in grant.groups.values()))
            and grant.monitor==(limit.writer if plan.automatic else None)
            and (not grant.monitor or plan.members)
            and limit.host_intervention==grant.host_intervention and limit.expires_ms==grant.expires_ms,
            "Allocation does not match the original permission")
    if "terms" in evidence:
        require(all((m.revision,m.leader)==(evidence["terms"][m.draft]["revision"],
                    evidence["terms"][m.draft]["address"]) for m in plan.members),
                "Allocation references another member revision")
    require(plan.members or limit.manual, "No approved action")
    shares = orders.policy.weighted_budgets(plan.maximum, members, grant.weights) if members else {}
    require(review.budgets=={k:stamp(v) for k,v in shares.items()}
            and review.residue==stamp(D(plan.maximum)-sum(shares.values()))
            and review.reference==allocation_reference(owner,plan,limit,review.replaces),
            "Allocation evidence changed")
    return receipt


def allocation_reference(owner, plan, limit, replaces=None):
    facts = plan.model_dump()
    if limit:
        # Version 1 receipts commit to this original field name.
        facts["controlled"] = limit.model_dump()
    if replaces:
        facts["replaces"] = replaces.model_dump()
    return instance_stamp(plan.subject.lifetime, "allocation-review-v1", owner.operation, facts)


def resolve_allocation(provider, body, active, *, authorize=nullcontext):
    """Linearize withdrawal with final provision, including a confirmation still reading funds."""
    subject, request = body.subject, body.request
    with connect() as db:
        owner = access.selected(provider,db,subject,locked=True)
        require(active() and owner.status=="readable" and not owner.paused and orders.canonical_id(request),
                "Current connection required")
        rows = db.execute("""SELECT evidence FROM execution_events
            WHERE wallet=%s AND evidence->>'kind'='provision' AND evidence->>'grant_revision'=%s
            AND evidence#>>'{allocation,request}'=%s LIMIT 2""",
            (subject.wallet,owner.operation,request)).fetchall()
        withdrawn = owner.withdrawn_allocations or []
        receipt = None
        if rows:
            require(len(rows)==1 and request not in withdrawn,"Conflicting decision")
            receipt = stored_receipt(rows[0][0]["allocation"])
            review = receipt.review
            require(review.permission and review.plan.subject.model_copy(update={"revision":subject.revision})==subject
                    and 0<review.plan.subject.revision<=subject.revision and
                    review.reference==allocation_reference(owner,review.plan,review.permission,review.replaces),
                    "Unverified original permission")
        elif request not in withdrawn:
            require(len(withdrawn)<128,"Connection decision capacity reached")
            # This changes neither the read connection revision nor any order.
            updated = db.execute("""UPDATE account_access SET evidence=jsonb_set(evidence,
                '{withdrawn_allocations}',to_jsonb(%s::text[])) WHERE operation=%s AND lifetime=%s
                AND wallet=%s AND actor=%s AND NOT archived""",
                ([*withdrawn,request],owner.operation,subject.lifetime,subject.wallet,provider.actor))
            require(updated.rowcount==1, "Connection changed")
            owner.withdrawn_allocations = [*withdrawn,request]
        require(active() and owner==access.selected(provider,db,subject),"Access changed")
        with authorize():
            db.commit()
        return AllocationOutcome(subject=subject,request=request,accepted=receipt,
                                 status="accepted" if receipt else "withdrawn")


def allocation_result(provider, subject, active):
    with connect() as db:
        owner = access.selected(provider, db, subject, locked=True)
        if owner.status!="readable" or owner.paused or not active():
            access.conflict()
        result = AllocationResult(subject=subject, accepted=None, control="unverified")
        previous = db.execute("""SELECT a.policy,a.paused,a.stopped,e.evidence
            FROM execution_accounts a JOIN execution_events e USING(wallet)
            WHERE a.wallet=%s AND a.owner_ref=%s AND a.lifetime=%s AND e.evidence->>'kind'='provision'
            AND e.evidence->>'grant_revision'=%s AND e.reference=a.policy->>'reference'""",
            (subject.wallet,provider.actor,subject.lifetime,owner.operation)).fetchone()
        if previous and "allocation" in previous[3]:
            policy, paused, stopped, evidence = previous
            grant = orders.ImmediateMandate.model_validate(policy)
            result.accepted = checked_receipt(evidence,subject,owner,grant)
            result.control = ("stopped" if stopped else "paused" if paused else
                              "expired" if time_ns()//1_000_000>=grant.expires_ms else "check_orders")
        if not active() or owner!=access.selected(provider,db,subject):
            access.conflict()
        return result


class Activated(Strict):
    subject: Subject
    reference: ObservationId
    mandate: Identifier
    run: Identifier


def allocation_review(peer, body, venue=None):
    """Planning alone creates neither an execution permission nor a reservation."""
    strategies = {m.draft: m.terms for m in body.members}
    require(body.exit_turnover is None or body.reductions and D(body.exit_turnover)>0,
            "Exit-only review requires carried shares")
    require(not body.reductions or body.automatic or not body.members, "Copy exits require an explicit monitor")
    require(body.groups is None or body.automatic and body.groups and body.groups.keys()==strategies.keys()
            and all(body.groups.get(k)==k for k in body.groups.values()),"Invalid strategy partition")
    require(len(strategies) == len(body.members) and D(body.fees) <= D(body.maximum)
            and (not body.automatic or body.members) and (not body.future or body.automatic),
            "Invalid membership or fee limit")
    with connect() as db:
        owner = access.selected(peer, db, body.subject, locked=True)
        if owner.status != "readable" or owner.paused:
            access.conflict()
        terms, shares = {}, {}
        if body.members:
            terms, shares = orders.copy_allocation(db, strategies=strategies, wallet=owner.wallet,
                signer=owner.signer, maximum=body.maximum, weights={m.draft: m.weight for m in body.members},
                reductions=body.reductions)
        ceiling = orders.policy.account_ceiling(terms.values())
        require(ceiling is None or D(body.maximum)<=ceiling, "Shared limit exceeds a saved account limit")
        require(all((m.revision, m.leader) == (terms[m.draft]["revision"], terms[m.draft]["address"])
                    for m in body.members), "Member identity or revision changed")
        if access.selected(peer, db, body.subject) != owner:
            access.conflict()
        offer = replaces = None
        if venue and (proposed := venue.offer(owner,body)):
            offer = SessionLimit.model_validate(proposed)
            if (offer.live is not body.live or offer.future is not body.future or offer.automatic!=body.automatic
                    or offer.reductions!=body.reductions or not body.members and not offer.manual):
                offer = None
            if offer and db.execute("SELECT 1 FROM execution_accounts WHERE wallet=%s",(owner.wallet,)).fetchone():
                previous = orders.replaceable_permission(db,peer,body.subject,owner,body.maximum,
                    offer.mandate,offer.run,offer.generation,body.fees,offer.entries,
                    assets=offer.assets(),per_order=offer.per_order,manual=offer.manual,
                    automatic=bool(body.automatic),reductions=bool(body.reductions),strategies=strategies,
                    weights={m.draft:m.weight for m in body.members},groups=body.groups,
                    future=body.future,exit_turnover=body.exit_turnover)
                if previous:
                    replaces = Retiring(**previous)
                else:
                    offer = None
        if body.exit_turnover is not None and not (replaces and replaces.lots):
            offer = None
        return AllocationReview(plan=body, budgets={key: stamp(value) for key,value in shares.items()},
            residue=stamp(D(body.maximum)-sum(shares.values())), decision="review_required" if offer else "disabled",
            reference=allocation_reference(owner,body,offer,replaces),
            **({"replaces":replaces} if replaces else {}),
            **({"permission":offer} if offer else {}))


def verified_funds(provider, subject, active, *, reduction=False):
    funds = provider.read(subject, "funds", active, reduction=reduction)
    require(access.collateral_verified(funds,reduction=reduction),
            "Current wallet commitments, collateral approvals and unrestricted access are required")
    return funds


def with_order_limits(provider, venue, subject, funds, active):
    """Report only a matched, versioned receiver snapshot. This does not authorize an order."""
    if not active() or not orders.fresh_provider_cash(funds,subject):
        access.conflict()
    if not access.collateral_verified(funds):
        return funds
    with connect() as db:
        owner = access.selected(provider,db,subject)
        if not venue.bound(db,owner):
            return funds
    try:
        peer = venue.receiver(subject)
        require(peer.actor==provider.actor, "Wrong account scope")
        private = orders.facts(peer,subject,corroboration=funds)
        with connect() as db:
            (revision,_,paused,generation,stopped), row, grant = orders.immediate_state(db,peer,subject)
            orders.check_order_permission(peer, subject, grant, None, paused, stopped)
            writer = peer.writer_session()
            require(row.operation==owner.operation and grant.generation==generation==peer.generation
                    and orders.canonical_id(writer) and peer.ready_for_dispatch(subject,grant,installed_release())
                    and grant.activation_ms <= time_ns()//1_000_000 < grant.expires_ms, "Inactive mandate")
            entries, fills = orders.usage(db,subject.wallet)
            orders.verify_ledger(db,subject,row,grant,entries,writer)
            orders.check_private(peer,subject,private)
            room = orders.wallet_headroom(private,grant,entries,fills)
            holdings = {h.asset:D(h.shares) for h in private[1].holdings}
            for asset, shares in private[0].sell_commitments.items():
                require(holdings.get(asset,D(0)) >= D(shares), "Unverified sale commitments")
                holdings[asset] -= D(shares)
            # Keep cash distinct from the single-buy ceiling. Sample the installation
            # after slow reads, under the same restriction lock as final admission.
            restriction = orders.send_control(db).state
            coverage = orders.exit_coverage(grant,entries,fills)
            funds.order_limits = access.OrderLimits(mandate=grant.reference, revision=revision,
                restriction=restriction,
                execution="live" if grant.live else "isolated",
                available=stamp(room.available), unposted=stamp(room.unposted),
                debit_limit=stamp(room.debit if "increase" in grant.actions and not paused and restriction=="open"
                                  and not (coverage and coverage.holds) else D(0)),
                fee_limit=stamp(room.fee),instructions_left=room.remaining,
                uncommitted_shares=[access.Holding(asset=k,shares=stamp(v)) for k,v in holdings.items()])
    except (ValueError,TimeoutError,ConnectionError):
        # A partial receiver must not conceal independently verified provider cash.
        pass
    with connect() as db:
        current = access.selected(provider,db,subject)
        if (current!=owner or current.status!="readable" or current.paused or not active()
                or not orders.fresh_provider_cash(funds,subject)):
            access.conflict()
    return funds


def activate(provider, venue, confirmation, active, *, authorize=nullcontext):
    """An identical retry returns the prior receipt without reopening the grant."""
    require(orders.canonical_id(confirmation.request), "A confirmation reference is required")
    def previous():
        old = allocation_result(provider,confirmation.plan.subject,active).accepted
        if not old:
            return None
        receipt = old
        review, limit = old.review, old.review.permission
        if limit.mandate!=confirmation.mandate:
            # Only a recorded decision can be replayed. A new one must pass a fresh locked review.
            with connect() as db:
                owner = access.selected(provider,db,confirmation.plan.subject,locked=True)
                history = db.execute("""SELECT evidence FROM execution_events WHERE wallet=%s
                    AND reference=%s AND evidence->>'kind'='provision' AND evidence->>'grant_revision'=%s""",
                    (owner.wallet,confirmation.mandate,owner.operation)).fetchone()
                if not history:
                    return None
                require(active() and owner.status=="readable" and not owner.paused and "allocation" in history[0],
                        "Original receipt unavailable")
                receipt = stored_receipt(history[0]["allocation"])
                review = receipt.review
                limit = review.permission
        require(receipt.request==confirmation.request and review.plan==confirmation.plan and review.reference==confirmation.reference
                and limit and limit.mandate==confirmation.mandate, "Another allocation was accepted")
        return Activated(subject=review.plan.subject,reference=review.reference,mandate=limit.mandate,run=limit.run)

    if saved := previous():
        return saved
    try:
        return provision_allocation(provider,venue,confirmation,active,authorize=authorize)
    except ValueError:
        # Another confirmation could commit while this one awaited provider evidence.
        if saved := previous():
            return saved
        raise


def provision_allocation(provider, venue, confirmation, active, *, authorize=nullcontext):
    plan = confirmation.plan
    subject = plan.subject
    review = allocation_review(provider, plan, venue)
    limit = review.permission
    require(limit and review.reference==confirmation.reference and limit.mandate==confirmation.mandate,
            "No matching host offer")
    funds = verified_funds(provider, subject, active, reduction=bool(review.replaces and review.replaces.lots))
    with connect() as db:
        owner = access.selected(provider, db, subject)
    grant = orders.ImmediateMandate(environment="provider",network=owner.network,wallet=owner.wallet,
        **({"live":True} if plan.live else {}),
        **({"future":True} if plan.future else {}),
        signer=owner.signer,session=owner.session,reference=limit.mandate,run=limit.run,
        route=limit.route,generation=limit.generation,revision=installed_release()["source_revision"],
        manual=limit.manual,host_intervention=limit.host_intervention,assets=limit.assets(),
        lots=review.replaces.lots if review.replaces else None,
        entries=limit.entries,maximum=plan.maximum,per_order=limit.per_order,fees=plan.fees,
        turnover=plan.exit_turnover or plan.maximum,loss=plan.maximum,
        actions=(["reduce","reconcile","cancel"] if plan.exit_turnover else
                 ["increase","reconcile","cancel"]+(["reduce"] if plan.reductions else [])),
        monitor=limit.writer if plan.automatic else None,groups=plan.groups,
        strategies={m.draft:m.terms for m in plan.members},weights={m.draft:m.weight for m in plan.members},
        activation_ms=time_ns()//1_000_000,expires_ms=limit.expires_ms)
    receiver = venue.receiver(subject,grant=grant)

    def verify(db, row, accepted):
        require(provider.actor==receiver.actor and owner==row==access.selected(provider,db,subject)
                and confirmation.request not in (row.withdrawn_allocations or [])
                and not db.execute("""SELECT 1 FROM execution_events WHERE wallet=%s
                    AND evidence->>'kind'='provision'
                    AND evidence#>>'{allocation,request}'=%s""",
                    (row.wallet,confirmation.request)).fetchone()
                and row.status=="readable" and not row.paused and active() and access.fresh(funds.observed)
                # Provision derives the strictest account ceiling from the same
                # locked draft digests. It may only further restrict this grant.
                and accepted==grant.model_copy(update={"account_usd":accepted.account_usd})
                and (accepted.account_usd is None or D(accepted.maximum)<=D(accepted.account_usd))
                and receiver.writer_session()==limit.writer
                and 0<D(accepted.per_order)<=D(accepted.turnover)
                and accepted.activation_ms<=time_ns()//1_000_000<accepted.expires_ms
                <=int(datetime.fromisoformat(row.expires).timestamp()*1000), "Operator permission changed")
        proposed = venue.offer(row,plan)
        require(proposed and SessionLimit.model_validate(proposed)==limit,
                "Offer changed while confirming")
        if accepted.monitor:
            # Start after the final locked consent check, never at the earlier preview.
            accepted.activation_ms = time_ns()//1_000_000
            require(accepted.activation_ms<limit.expires_ms,"Offer expired while confirming")
        return AllocationReceipt(review=review,request=confirmation.request).model_dump(exclude_unset=True)

    orders.provision(receiver,subject,verify=verify,authorize=authorize,
                     replaces=review.replaces.model_dump() if review.replaces else None)
    return Activated(subject=subject,reference=review.reference,mandate=grant.reference,run=grant.run)


class OrderRequest(Strict):
    subject: Subject
    mandate: Identifier
    intent: Identifier
    observed_orders: Annotated[int, Field(ge=0)] = 0
    instruction: orders.ManualBuy | orders.ManualSell | CopySelection


class OrderApproval(OrderRequest):
    review: ObservationId
    clock: orders.ReviewTime


class RestrictOrders(Strict):
    subject: Subject
    mandate: Identifier
    operation: Identifier
    action: Literal["pause","stop"]
    scope: Literal["account","strategy","member"]
    member: Identifier | None
    strategy: Identifier | None = Field(default=None, exclude_if=is_none)
    revision: int


class ReconcileOrder(orders.Recheck):
    mandate: Identifier
    resolves: Identifier | None = None


class CancelOrder(orders.Cancel):
    mandate: Identifier


class RetireApproval(Strict):
    subject: Subject
    mandate: Identifier
    action: Literal["retire"]
    intent: Identifier


class Allocation(Strict):
    strategy_run: Identifier | None = Field(default=None, exclude_if=is_none)
    draft: Identifier
    terms: ObservationId
    revision: SavedRevision
    name: Name
    leader: Address
    weight: Money
    budget: Money
    entry: Money
    held: bool


class QuoteFees(Strict):
    shares: Money
    price: Money
    simulated: Money
    estimated: Money


class OrderTerms(Strict):
    handover: orders.CarriedLot | None = Field(default=None, exclude_if=is_none)
    quote_fees: QuoteFees = Field(default=None, exclude_if=is_none)
    intent: Identifier
    origin: Literal["manual","copy"]
    action: str
    member: Identifier | None
    leader: Address | None
    source_ms: int | None
    asset: Asset
    condition: str
    outcome: Literal[0,1]
    nominal: Money
    limit: Money
    signed: Money
    unit: Literal["pUSD","shares"]
    opening: Identifier | None = Field(default=None, exclude_if=is_none)
    exit_reason: str | None = Field(default=None, exclude_if=is_none)
    fee: Money
    maximum: Money
    available: Money
    quote_ms: int
    expires_ms: int


class OrderReview(OrderTerms):
    subject: Subject
    mandate: Identifier
    review: ObservationId
    clock: orders.ReviewTime


class ExecutionLeg(Strict):
    trade: orders.TradeId
    venue_order: orders.VenueHash
    quantity: Money
    price: Money
    fee: Money
    cost: Money
    kind: Literal["fill","settled","void"]
    side: Literal["BUY","SELL"]


class StoredExecution(ExecutionLeg):
    correction: Identifier = Field(default=None, exclude_if=is_none)
    components: access.ledger.Components = Field(default=None, exclude_if=is_none)


class DisputedReport(Strict):
    reference: Identifier
    venue_order: orders.VenueHash
    authoritative: bool
    terminal: bool
    complete: bool
    fills: Annotated[list[orders.Fill],Field(max_length=128)]


class NativeElapsed(Strict):
    """Microsecond offsets from one process clock. No wall-clock subtraction."""
    fill_callbacks: access.FillCallbacks = Field(default=None, exclude_if=is_none)
    checks_us: Annotated[int, Field(ge=0)]
    accepted_us: Annotated[int, Field(ge=0)] | None
    terminal_us: Annotated[int, Field(ge=0)]


class ReceiptTiming(Strict):
    """Server journal timestamps are receipt times, never the physical outbound instant."""
    native: NativeElapsed | None = Field(default=None, exclude_if=is_none)
    basis: PriceBasis | None
    observed_ms: int | None
    reviewed_from_ms: int
    reviewed_to_ms: int
    bid_or_ask: Money
    release: Annotated[str, Field(pattern="^[0-9a-f]{40}$")]
    reserved_at: str
    admitted_from_ms: int | None
    admitted_to_ms: int | None
    acknowledged_at: str | None
    first_fill_recorded_at: str | None
    last_fill_recorded_at: str | None
    last_settlement_recorded_at: str | None


def receipt_times(db, wallet):
    result = {}
    for key,at,kind,event in db.execute("""SELECT intent::text,booked_at,evidence->>'kind',
            CASE evidence->>'kind' WHEN 'dispatch' THEN evidence
                 WHEN 'native' THEN evidence#>'{result,elapsed}' END
            FROM execution_events WHERE wallet=%s AND intent IS NOT NULL AND
            evidence->>'kind' IN ('approved','dispatch','acknowledged','native','fill','settled')
            ORDER BY seq""",(wallet,)):
        record = result.setdefault(key,{})
        if kind=="native":
            if event:
                record[kind]=NativeElapsed.model_validate(event)
            continue
        if kind=="fill":
            record["last_fill"]=at.isoformat()
        if kind=="settled":
            record[kind]=at.isoformat()
        elif kind=="dispatch":
            require(kind not in record,"Duplicate dispatch")
            record[kind]=event
        else:
            record.setdefault(kind,at.isoformat())
    return result


def checked_dispatch(approval,dispatch):
    from polysia.execution_evidence import RouteCheck, valid_dispatch
    require(dispatch["client_id"]==approval["order"]["id"] and dispatch["generation"]==approval["generation"]
            and valid_dispatch(approval["venue"],dispatch["earliest"],dispatch["at"],
                               RouteCheck.model_validate(dispatch["route_check"])),
            "Unverified dispatch window")
    return dispatch


def receipt_timing(approval, events):
    venue, order = approval["venue"],approval["order"]
    dispatch = events.get("dispatch")
    if dispatch:
        checked_dispatch(approval,dispatch)
    return ReceiptTiming(native=events.get("native"),
        basis=price_basis(approval) if approval["origin"]=="copy" else None,
        observed_ms=(venue.get("signal") or {}).get("received_ms"),
        reviewed_from_ms=venue["earliest_ms"],reviewed_to_ms=venue["latest_ms"],
        bid_or_ask=order["book"]["ask" if order["side"]=="BUY" else "bid"],
        release=approval["release"]["source_revision"],reserved_at=events["approved"],
        admitted_from_ms=dispatch and dispatch["earliest"],admitted_to_ms=dispatch and dispatch["at"],
        acknowledged_at=events.get("acknowledged"),first_fill_recorded_at=events.get("fill"),
        last_fill_recorded_at=events.get("last_fill"),last_settlement_recorded_at=events.get("settled"))


class OrderRecord(OrderTerms):
    timing: ReceiptTiming = None
    strategy_run: Identifier | None = Field(default=None, exclude_if=is_none)
    run: Identifier
    mandate: Identifier
    per_order: Money
    status: Literal["reserved","uncertain","partial","settling","disputed","closed","withheld"]
    reserve: Money
    fills: list[ExecutionLeg]
    disputed_report: DisputedReport = None


class SkippedCopy(Strict):
    member: Identifier
    action: str
    source_ms: int
    reason: str


class WaitingCopy(Strict):
    member: Identifier
    action: str
    asset: Asset
    source_ms: int
    side: Literal["BUY","SELL","TICK"]
    reason: Literal["wallet","price","settlement","reprice","market","sale"]


class Monitoring(Strict):
    status: Literal["pending","current","interrupted","gap"]
    since_ms: int
    through_ms: int | None
    last_signal_ms: int | None
    attempted_ms: int | None
    held_members: dict[Identifier,Literal["interrupted","gap"]] = Field(default_factory=dict)
    missing_assets: list[Asset] = Field(default_factory=list)
    sale_unknown: list[Asset] = Field(default_factory=list)
    waiting: list[WaitingCopy] = Field(default_factory=list)


class OrderBook(Strict):
    future: Literal[True] = Field(default=None, exclude_if=is_none)
    exit_turnover: Money = Field(default=None, exclude_if=is_none)
    exit_coverage: orders.ExitCoverage = Field(default=None, exclude_if=is_none)
    restriction: access.SendState = Field(default=None, exclude_if=is_none)
    receipt_only: bool = False
    lots: dict[Identifier,orders.CarriedLot] | None = Field(default=None, exclude_if=is_none)
    subject: Subject
    mandate: Identifier
    run: Identifier
    revision: int
    execution: Literal["isolated","live"]
    host_intervention: bool
    refused_intent: Identifier = None
    manual_sales: bool = False
    ready: bool
    paused: bool
    stopped: bool
    manual: bool
    automatic: Literal[True] = Field(default=None, exclude_if=is_none)
    observed: access.Time | None = Field(default=None, exclude_if=is_none)
    monitoring: Monitoring | None = Field(default=None, exclude_if=is_none)
    skipped: SkippedCopy | None = Field(default=None, exclude_if=is_none)
    expires_ms: int
    maximum: Money
    per_order: Money
    fee_limit: Money
    committed: Money
    allocation_residue: Money | None
    assets: list[Asset]
    members: list[Allocation]
    records: list[OrderRecord]


def describe(approved):
    order = approved["order"]
    signal = approved["venue"].get("signal")
    unit, bound = orders.signed_quantity(approved)
    side = "bid" if unit == "shares" else "ask"
    price = D(order["book"][side])
    size = min(D(order["size"]), D(order["book"][side + "_size"]))
    quote_fees = QuoteFees(shares=stamp(size.normalize()), price=stamp(price.normalize()),
        simulated=stamp(orders.pricing.fee(size * price)),
        estimated=format(orders.taker_quote_fee(D(order["fee_rate"]), size, price), ".6f"))
    return dict(quote_fees=quote_fees, intent=order["id"], origin=approved["origin"], action=approved["source_action"],
                handover=approved.get("handover"),
                opening=orders.sale_opening(approved),exit_reason=approved.get("exit_reason"),
                member=approved.get("draft"), leader=signal["leader"] if signal else None,
                source_ms=signal["source_ms"] if signal else None, asset=order["asset"],
                condition=order["condition"], outcome=approved["venue"]["outcome_index"],
                nominal=order["size"], limit=order["limit"], signed=stamp(bound), unit=unit,
                fee=approved["max_fee"], maximum=approved["reserve"], available=approved["available"],
                quote_ms=order["book"]["source_ms"], expires_ms=approved["venue"]["expires_ms"])


def disputed_report(db,key,approved):
    """Keep actual reported effects separate from the verified journal and its reserve."""
    hold = orders.conflict(db,key)
    orders.check_conflict(hold,approved)
    if not hold["reported"]:
        return {}
    reply = orders.ProviderReadback.model_validate(hold["reported"])
    if not orders.same_condition(reply.condition,approved["condition"]) or reply.asset!=approved["order"]["asset"]:
        return {}
    return dict(disputed_report=DisputedReport(reference=hold["reference"],venue_order=reply.venue_order,
        authoritative=reply.authoritative,terminal=reply.terminal,complete=reply.complete,fills=reply.fills))


def activity_members(terms, grant, holds):
    return {key for key in terms if not any((not member or member==key) and
            (not run or run==grant.strategy_run(key)) for member,run in holds)}


def copy_sample(rows, grant, operation):
    """Only original adapter receipts in one mandate, leader, route and liquidity cohort."""
    from polysia.clock import duration_statistics
    cohort = sample = None
    durations = []
    for at, identity, approval, native, dispatch, workload in rows:
        if (approval["mandate"]!=grant.reference or approval["grant_revision"]!=operation
                or approval["generation"]!=grant.generation or approval["origin"]!="copy"
                or approval["release"]["source_revision"]!=grant.revision
                or approval["wallet"]!=grant.wallet or approval["order"]["id"]!=identity
                or bool(approval.get("live"))!=bool(grant.live)):
            continue
        orders.check_native_link(native,approval,native["venue_order"])
        elapsed = native["result"].get("elapsed")
        if not elapsed or native["result"].get("recovered"):
            continue
        timing = NativeElapsed.model_validate(elapsed)
        if timing.accepted_us is None or timing.accepted_us>timing.terminal_us:
            continue
        order, venue = approval["order"], approval["venue"]
        book, signal = order["book"],venue["signal"]
        # A missing workload boundary cannot form a comparable group with any other send.
        burden = workload if workload is not None else identity
        key = (approval["draft"],signal["leader"],venue["route"],order["asset"],order["side"],
               order["fee_rate"],burden,
               order["signed"],order["size"],order["limit"],book["bid"],book["ask"],
               book["bid_size"],book["ask_size"],order["protocol"])
        if cohort is None:
            cohort = key
            age = signal["received_ms"]-signal["source_ms"]
            latest = dispatch and checked_dispatch(approval,dispatch)["at"]
            sample = dict(intent=identity,leader=signal["leader"],latest=at.isoformat(),
                          prior_dispatches=workload,
                          admission_ms=(latest-signal["source_ms"] if latest is not None and
                              latest>=signal["received_ms"] and age>=0 else None),
                          **({"fill_callbacks":timing.fill_callbacks} if timing.fill_callbacks else {}),
                          checks_us=timing.checks_us,accepted_us=timing.accepted_us,terminal_us=timing.terminal_us,
                          side=order["side"],asset=order["asset"],
                          observation_ms=age if age>=0 else None)
        if cohort==key:
            durations.append(timing.accepted_us)
            sample["first"]=at.isoformat()
    if summary := duration_statistics(durations):
        count, median, p95 = summary
        return access.CopySample(**sample,count=count,median_us=median,p95_us=p95)


def account_work(db,actor,scope,receiver):
    """No new provider read. Bound the evidence window before inspecting any bodies."""
    visible = {r.wallet:r for r in scope.accounts if r.status=="readable" and not r.paused and r.operation}
    if not visible:
        return []
    recent = {}
    # Measure recent admission pressure from the same bounded journal window.
    # A truncated second or missing dispatch leaves the last observation unpooled.
    for wallet,at,identity,approval,native,dispatch,workload in db.execute("""WITH tail AS MATERIALIZED (
            SELECT seq,booked_at,wallet,intent,evidence FROM execution_events ORDER BY seq DESC LIMIT 256)
            SELECT t.wallet,t.booked_at,t.intent::text,i.approved,t.evidence,d.evidence,
                CASE WHEN d.seq IS NOT NULL AND (
                    (SELECT count(*) FROM tail)<256 OR
                    (SELECT booked_at FROM tail ORDER BY seq LIMIT 1)<d.booked_at-interval '1 second')
                    AND NOT EXISTS (SELECT 1 FROM tail p WHERE p.seq<d.seq AND p.booked_at>d.booked_at)
                THEN (SELECT count(*) FROM tail p WHERE p.wallet=t.wallet AND p.seq<d.seq
                    AND p.booked_at>=d.booked_at-interval '1 second' AND p.evidence->>'kind'='dispatch'
                    AND p.evidence->>'generation'=d.evidence->>'generation') END
            FROM tail t JOIN execution_intents i ON i.id=t.intent AND i.wallet=t.wallet
            LEFT JOIN tail d ON d.intent=t.intent AND d.wallet=t.wallet AND d.seq<t.seq
                AND d.evidence->>'kind'='dispatch'
            WHERE t.wallet=ANY(%s) AND t.evidence->>'kind'='native'
                AND i.approved->>'origin'='copy' AND t.evidence#>'{result,elapsed}' IS NOT NULL
            ORDER BY t.seq DESC""",(list(visible),)):
        recent.setdefault(wallet,[]).append((at,identity,approval,native,dispatch,workload))
    result = []
    for wallet,policy,paused,stopped,generation,operation in db.execute("""SELECT a.wallet,a.policy,a.paused,
            a.stopped,a.generation,p.evidence->>'grant_revision' FROM execution_accounts a
            JOIN execution_events p ON p.wallet=a.wallet AND p.reference=a.policy->>'reference'
            WHERE a.wallet=ANY(%s) AND a.owner_ref=%s AND a.lifetime=%s
            AND a.policy->>'environment'='provider' AND p.evidence->>'kind'='provision' LIMIT 16""",
            (list(visible),actor,scope.lifetime)):
        row = visible[wallet]
        if operation!=row.operation or policy.get("session")!=row.session or policy.get("signer")!=row.signer:
            continue
        try:
            grant = orders.ImmediateMandate.model_validate(policy)
            if grant.wallet!=wallet:
                continue
            subject = Subject(wallet=wallet,lifetime=scope.lifetime,session=row.session,revision=row.revision)
            peer = receiver(row,subject,grant)
            status = "stopped" if stopped else "paused" if paused else "unverified"
            strategies = leaders = through = last = None
            if (not stopped and not paused and generation==grant.generation and
                    peer.ready_for_dispatch(subject,grant,installed_release())):
                if grant.monitor:
                    proof = peer.monitoring()
                    status,through,last = proof.status,proof.through_ms,proof.last_signal_ms
                    if status=="current":
                        terms,_ = orders.immediate_terms(db,grant)
                        keys = activity_members(terms,grant,member_holds(db,wallet,grant))
                        strategies = len({grant.strategy_run(k) if grant.groups else k for k in keys})
                        leaders = len({terms[k]["address"] for k in keys})
                else:
                    status = "manual"
            sample = copy_sample(recent.get(wallet,()),grant,operation)
            result.append(access.AccountWork(wallet=wallet,operation=operation,revision=row.revision,
                mode="live" if grant.live else "isolated",status=status,strategies=strategies,leaders=leaders,
                through_ms=through,last_signal_ms=last,recent=sample))
        except (ValueError,KeyError,TypeError,OSError):
            # A missing scan or incompatible prior receipt cannot hide an outstanding reserve.
            continue
    return result


def member_holds(db,wallet,grant):
    return db.execute("""SELECT evidence->>'member',evidence->>'strategy' FROM execution_events
        WHERE wallet=%s AND evidence->>'kind'='hold_copy' AND evidence->>'mandate'=%s""",
        (wallet,grant.reference)).fetchall()


def _receipt_records(db, subject, owner, grant):
    """Project historical receipts only. Access to the current account stays in report."""
    fills = orders.postings(db,subject.wallet)
    grants = orders.journal_grants(db,subject,owner,grant)
    timings = receipt_times(db,subject.wallet)
    records, used, history = [], D(0), []
    for key,status,reserve,approved in db.execute("""SELECT id::text,status,reserve,approved
            FROM execution_intents WHERE wallet=%s ORDER BY id""",(subject.wallet,)):
        require(approved["mandate"] in grants, "Account history requires separate recovery")
        earlier,original = grants[approved["mandate"]]
        orders.verify_ownership(approved,key,orders.receipt_subject(subject,earlier),earlier,original)
        records.append(OrderRecord(**describe(approved), status=status,reserve=stamp(reserve),
                                   timing=receipt_timing(approved,timings[key]),
                                   run=original.run,mandate=original.reference,per_order=original.per_order,
                                   strategy_run=approved.get("strategy_run"),
                                   fills=[StoredExecution.model_validate(row).model_dump(exclude={"components","correction"})
                                          for row in fills.get(key,{}).values()],
                                   **(disputed_report(db,key,approved) if status=="disputed" else {})))
        used += orders.commitment(key,reserve,fills)
        if status!="withheld":
            history.append((key,approved.get("draft"),status,reserve,approved))
    return records, used, orders.exit_coverage(grant,history,fills)


def report(peer, subject):
    with connect() as db:
        state, owner, grant = orders.receipt_state(db,peer,subject)
        revision, _, paused, _, stopped = state
        ready = (not stopped and owner.session==grant.session and
                 peer.ready_for_dispatch(subject,grant,installed_release()))
        observed = skipped = monitoring = None
        if grant.monitor:
            if not stopped and (not paused or "reduce" in grant.actions) and hasattr(peer,"monitoring"):
                try:
                    monitoring = peer.monitoring()
                except ValueError:
                    pass
            if ready and not stopped and (not paused or "reduce" in grant.actions):
                try:
                    sample = peer.observe()
                    if (grant.future and not sample.quote and sample.complete or
                            sample.quote and time_ns()//1_000_000 < orders.dispatch_deadline(sample.quote.model_dump())):
                        observed = sample.observed
                except ValueError:
                    pass
            latest = db.execute("""SELECT evidence->'skip' FROM execution_events WHERE wallet=%s
                AND evidence->>'kind'='copy_skip' AND evidence->>'mandate'=%s ORDER BY seq DESC LIMIT 1""",
                (subject.wallet,grant.reference)).fetchone()
            if latest:
                skipped = SkippedCopy.model_validate(latest[0])
        holds = member_holds(db,subject.wallet,grant)
        members = []
        residue = None
        try:
            terms, budgets = orders.immediate_terms(db,grant)
        except ValueError:
            ready = False
        else:
            active_members = activity_members(terms,grant,holds)
            for key, draft in terms.items():
                members.append(Allocation(draft=key,terms=grant.strategies[key],revision=draft["revision"],
                    name=draft["name"],leader=draft["address"],weight=grant.weights[key],budget=stamp(budgets[key]),
                    entry=draft["entry_usd"],strategy_run=grant.strategy_run(key) if grant.groups else None,
                    held=key not in active_members))
            if terms:
                residue = stamp(D(grant.maximum)-sum(budgets.values()))
        records, used, coverage = _receipt_records(db, subject, owner, grant)
        assets = grant.assets
        if grant.future:
            assets = sorted({r.asset for r in records if r.mandate==grant.reference} |
                            {lot.asset for lot in (grant.lots or {}).values()})
            require(len(assets)<=access.SCOPE_LIMIT,"Too many admitted outcomes")
        return OrderBook(subject=subject,mandate=grant.reference,run=grant.run,revision=revision,
            restriction=orders.send_control(db).state,
            **({"future":True} if grant.future else {}),
            **({"exit_turnover":grant.turnover} if "increase" not in grant.actions else {}),
            **({"exit_coverage":coverage} if coverage else {}),
            observed=observed,skipped=skipped,monitoring=monitoring,
            **({"automatic":True} if grant.monitor else {}),
            execution="live" if grant.live else "isolated",host_intervention=grant.host_intervention,
            receipt_only=owner.session!=grant.session,
            ready=ready,paused=paused,stopped=stopped,manual=grant.manual,lots=grant.lots,
            manual_sales=grant.manual and "reduce" in grant.actions,
            expires_ms=grant.expires_ms,maximum=grant.maximum,per_order=grant.per_order,
            fee_limit=grant.fees,committed=stamp(used),allocation_residue=residue,assets=assets,
            members=members,records=records)


def check_mandate(db,peer,body):
    state, owner, grant = orders.immediate_state(db,peer,body.subject)
    require(grant.reference == body.mandate, "Permission changed")
    return state, owner, grant


def proposal(peer, body, active, *, corroboration=None, authorize=nullcontext):
    with connect() as db:
        _, _, grant = check_mandate(db,peer,body)
    instruction = body.instruction
    if isinstance(instruction,CopySelection):
        require(not grant.monitor and grant.strategies.get(instruction.draft)==instruction.terms,
                "The approved monitor owns automatic copy decisions")
        # No client-supplied signal, book, wallet balance or route evidence.
        signal = peer.opportunity(body.subject,instruction.draft)
        instruction = orders.CopyBuy(draft=instruction.draft,signal=signal)
    approved, proof = orders.review_immediate(peer,body.subject,instruction,body.intent,
        clock=body.clock if isinstance(body,OrderApproval) else None,
        review=body.review if isinstance(body,OrderApproval) else None,active=active,mandate=body.mandate,
        observed_orders=body.observed_orders,corroboration=corroboration,authorize=authorize)
    return OrderReview(**describe(approved),subject=body.subject,mandate=body.mandate,review=proof,
                       clock=orders.ReviewTime.from_venue(approved["venue"]))


class NativeResult(Strict):
    elapsed: NativeElapsed = Field(default=None, exclude_if=is_none)
    status: Literal["CANCELED","FILLED"]
    events: Annotated[list[str],Field(max_length=134)]
    fills: Annotated[list[orders.NativeFill],Field(max_length=128)]
    recovered: Literal["authenticated_fak"] = Field(default=None, exclude_if=is_none)


class NativeAcknowledgment(Strict):
    """The first venue identity issued to the admitted native client order."""
    intent: Identifier
    review: ObservationId
    wallet: Address
    grant_revision: Identifier
    venue_order: orders.VenueHash


class NativeLink(NativeAcknowledgment):
    """The native lifecycle is separate from the provider's report of settlement."""
    result: NativeResult
    cancelled: bool


class NativeAdmission(orders.ImmediateAdmission):
    # Keep offsets only with an original terminal callback. No new journal
    # write, RPC, timer or estimate for an interrupted or recovered stream.
    checking = handed = accepted_at = finished = None
    callbacks = None

    def observe_fill(self, identity, instrument, venue, trade):
        # Record only local receipt. Never use an offset to authorize or settle a fill.
        if self.handed is None or self.finished is not None:
            return
        if self.callbacks is None:
            self.callbacks = {}
        if len(self.callbacks)<128:
            self.callbacks.setdefault((identity,instrument,venue,trade),monotonic_ns())

    def fill_offsets(self, identity, instrument, venue, fills):
        if not self.callbacks or not fills or len(fills)!=len(self.callbacks):
            return {}
        keys = {(identity,instrument,venue,f["trade_id"]) for f in fills}
        if self.callbacks.keys()!=keys:
            return {}
        times = self.callbacks.values()
        if not self.handed<=min(times)<=max(times)<=self.finished:
            return {}
        return {"fill_callbacks":dict(first_us=(min(times)-self.handed)//1000,
                                      last_us=(max(times)-self.handed)//1000)}

    def authorize(self, *args, **kwargs):
        self.checking = monotonic_ns()
        return super().authorize(*args, **kwargs)

    def handoff(self, submit):
        def enqueue():
            self.handed = monotonic_ns()
            return submit()
        return super().handoff(enqueue)

    def acknowledge(self, identity, instrument, venue):
        if self.accepted_at is None and self.finished is None:
            self.accepted_at = monotonic_ns()
        self._persist(identity, instrument, venue, None)

    def capture(self, identity, instrument, venue, result):
        if self.finished is None:
            self.finished = monotonic_ns()
        if self.handed is not None and self.checking is not None:
            accepted = None if self.accepted_at is None else (self.accepted_at-self.handed)//1000
            elapsed = (self.finished-self.handed)//1000
            if (self.handed>=self.checking and elapsed>=0 and (accepted is None or 0<=accepted<=elapsed)
                    and not result.get("recovered")):
                result = dict(result,elapsed=dict(checks_us=(self.handed-self.checking)//1000,
                                                  accepted_us=accepted,terminal_us=elapsed,
                                                  **self.fill_offsets(identity,instrument,venue,result["fills"])))
        self._persist(identity, instrument, venue, result)

    def _persist(self, identity, instrument, venue, result):
        approved, subject = self.approved, self.subject
        order = approved["order"]
        require(self.accepted and identity==order["id"]
                and instrument==order["condition"]+"-"+order["asset"]+".POLYMARKET",
                "Unrelated native instruction")
        ack = NativeAcknowledgment(intent=identity,review=orders.approval_stamp(subject.lifetime,approved),
            wallet=subject.wallet,grant_revision=approved["grant_revision"],venue_order=venue).model_dump()
        with connect() as db:
            _, original = orders.original(db,subject,identity)
            require(original==approved and db.execute("""SELECT 1 FROM execution_events
                WHERE wallet=%s AND intent=%s AND reference=%s AND evidence->>'client_id'=%s
                AND evidence->'native_client'='true'::jsonb""",
                (subject.wallet,identity,"dispatch:"+identity,identity)).fetchone(),
                "Missing durable dispatch")
            prior = orders.acknowledgment(db,subject,identity)
            if prior is None:
                orders.record(db,subject.wallet,"acknowledged:"+identity,dict(kind="acknowledged",**ack),identity)
            else:
                require(prior==ack,"Native order identity changed")
            if result is not None:
                link = NativeLink(**ack,result=result,cancelled=result["status"]=="CANCELED").model_dump()
                orders.native_fills(approved,link)
                previous = orders.latest_link(db,subject,identity)
                if previous is None:
                    orders.record(db,subject.wallet,"native:"+identity,dict(kind="native",**link),identity)
                else:
                    require(previous==link,"Native terminal receipt changed")


def original_shares(approved):
    """The venue reports signed shares, even when the reviewed ceiling is pUSD."""
    unit, amount = orders.signed_quantity(approved)
    if unit == "shares":
        return amount
    order = approved["order"]
    precision = D(order["book"]["tick"]).normalize().as_tuple().exponent - 2
    return (amount / D(order["limit"])).quantize(D(1).scaleb(precision), rounding="ROUND_DOWN")


def acknowledged_result(approved, dispatch, ack, report, legs):
    """Reconcile a durable adapter acceptance, never infer a send from a wallet movement."""
    order = approved["order"]
    orders.check_native_link(ack.model_dump(),approved,report.id)
    created = int(report.created_at.timestamp()*1000)
    require(dispatch["at"]<=created+999 and created<min(approved["venue"]["expires_ms"],
            approved["venue"]["route_expires_ms"],approved["mandate_expires_ms"])
            and len(legs)<=128 and len({leg.trade for leg in legs})==len(legs)
            and all(leg.state=="CONFIRMED" and leg.transaction and leg.role=="TAKER"
                    and leg.order==report.id and leg.asset==order["asset"] and leg.side==order["side"]
                    and access.ledger.within_dispatch(leg,approved,dispatch) for leg in legs),
            "Incomplete authenticated IOC execution")
    trades = {leg.trade: (D(leg.shares), D(leg.price),
                         orders.recovered_fee(order, D(leg.shares), D(leg.price), leg._components))
              for leg in legs}
    orders.remaining_signed(approved, trades)
    # Authenticated REST FAK underfill kills the remaining shares. A trade
    # notification or an unmatched status alone cannot establish finality.
    cancelled = report.size_matched < report.original_size
    require(report.order_type == "FAK" and report.original_size == original_shares(approved)
            and (report.status == "MATCHED" and report.size_matched > 0
                 or cancelled and report.status in ("CANCELED", "CANCELLED"))
            and report.size_matched==sum((size for size,_,_ in trades.values()),D(0)),
            "No conclusive terminal report for the native order")
    result = NativeResult(status="CANCELED" if cancelled else "FILLED",events=[],recovered="authenticated_fak",
        fills=[orders.NativeFill(trade_id=leg.trade, size=leg.shares, price=leg.price,
                  fee=stamp(trades[leg.trade][2]), components=leg._components)
               for leg in sorted(legs, key=lambda leg: leg.trade)])
    return NativeLink(**ack.model_dump(),cancelled=cancelled,result=result)


def receipt_fills(approved, native, reported):
    """Only original engine callbacks can contain shortened trade IDs."""
    fills = orders.native_fills(approved, native.model_dump())
    if fills and not native.result.recovered:
        return orders.venue_fills(fills, native.venue_order, reported, comparing=True)
    return fills


def provider_result(provider, subject, approved, dispatch, native, active, prior, *, reader=None):
    """Reconcile the admitted IOC by venue ID. A change in wallet totals alone proves no fill."""
    order = approved["order"]
    key = native.venue_order
    interval = dispatch["at"],min(approved["mandate_expires_ms"],approved["venue"]["expires_ms"],
                                  approved["venue"]["route_expires_ms"])
    movements = []
    report, legs, cash, positions = provider.inspect_order(subject,reader or approved["grant_revision"],key,active,
                                                          interval=interval,movements=movements)
    require(report.id==key and report.order_type=="FAK" and report.side==order["side"]
            and str(report.asset_id)==order["asset"] and orders.same_condition(str(report.condition_id),order["condition"])
            and report.price==D(order["limit"]) and report.original_size==original_shares(approved)
            and (report.status == "MATCHED" and report.size_matched > 0
                 or report.status in ("CANCELED","CANCELLED") and report.size_matched < report.original_size),
            "Different or incomplete immediate order")
    # inspect_order finished the authenticated pages and rechecked the order.
    # Its optional association list can corroborate, never replace, those legs.
    reported = {leg.trade for leg in legs}
    require(len(reported)==len(legs) and report.size_matched==sum((D(leg.shares) for leg in legs),D(0)),
            "Incomplete trade window")
    require(all(leg.order==key and leg.asset==order["asset"] and leg.side==report.side
                and leg.role=="TAKER" and orders.same_condition(leg.condition, order["condition"])
                and access.ledger.within_dispatch(leg,approved,dispatch) for leg in legs),
            "Unlinked trade or invalid execution time")
    associated = getattr(report, "associate_trades", ())
    require(not associated or (len(associated)==len(reported) and set(associated)==reported),
            "Unconfirmed order trades")
    require(all(leg._components or leg.state == "FAILED" for leg in legs),
            "Await the complete maker breakdown")
    custody = (cash is not None and positions is not None and len(positions)<=1
               and all(orders.same_condition(p.condition,order["condition"]) and not p.archived for p in positions))
    # A complete correction can add, replace or remove every previously known fill.
    # Authenticate that alternative independently, then compare under the wallet lock.
    expected = receipt_fills(approved,native,reported) if isinstance(native,NativeLink) else None
    pending = expected is None
    changed = False
    if not pending and expected.keys() == reported:
        for leg in legs:
            if leg.state != "CONFIRMED":
                continue
            try:
                fee = orders.recovered_fee(order, D(leg.shares), D(leg.price), leg._components)
            except orders.Withheld:
                if leg.trade not in prior:
                    raise
                # Keep the original receipt. Carry the contradictory components
                # to the locked posting check without certifying a new charge.
                custody = changed = False
                break
            changed |= (expected[leg.trade] != (D(leg.shares), D(leg.price), fee)
                        or leg.trade in prior and not access.ledger.compatible_components(
                            prior[leg.trade], leg.asset, leg._components))
    if pending or changed or expected.keys()!=reported:
        ack = NativeAcknowledgment.model_validate(native.model_dump(exclude={"result","cancelled"}))
        native = acknowledged_result(approved,dispatch,ack,report,legs)
        expected = orders.native_fills(approved,native.model_dump())
    matches = []
    change = quantity = D(0)
    for leg in legs:
        size, price, fee = expected[leg.trade]
        # A scoped contradiction must reach the wallet lock. verify_coverage compares
        # the actual price and quantity against the immutable native fill and persists
        # a dispute, including when a previously settled trade changes.
        if leg.state=="CONFIRMED":
            require(leg.transaction,"No settlement transaction")
            change += orders.trade_cost(order,size,price,fee,provisional=True)
            quantity += size
        matches.append(orders.Fill(trade=leg.trade,size=leg.shares,price=leg.price,fee=stamp(fee),
                                   state=leg.state.lower(),balance_verified=False))
    direction = 1 if order["side"]=="BUY" else -1
    shares = D(positions[0].shares) if positions else D(0)
    # Maker trades carry no protocol fee. Account for an exactly corroborated
    # net movement only in this comparison. Never post it as an IOC fill.
    expected_cash = D(dispatch["cash"])-direction*change
    expected_shares = D(dispatch["shares"])+direction*quantity
    for leg in movements:
        amount = D(leg.shares)*(1 if leg.side=="BUY" else -1)
        paid = amount*D(leg.price)
        require(paid==paid.quantize(D("0.000001")),"Inexact independent settlement")
        expected_cash -= paid
        expected_shares += amount
    verified = (custody and cash==expected_cash and shares==expected_shares
                and all(f.state in ("confirmed","failed") and (D(f.size),D(f.price))==expected[f.trade][:2]
                        for f in matches))
    if verified:
        for fill in matches:
            fill.balance_verified = fill.state=="confirmed"
    elif pending:
        # A first result needs corroborated custody. A different authenticated
        # result for an existing link must reach the locked conflict check.
        raise orders.Withheld("Await matching custody and cash for the acknowledged order")
    reply = orders.ProviderReadback(wallet=subject.wallet,session=approved["subject"]["session"],identity=order["id"],
        venue_order=key,asset=order["asset"],condition=order["condition"],currency="pUSD",
        terminal=True,complete=True,authoritative=True,cumulative=stamp(report.size_matched),fills=matches,
        components={leg.trade: leg._components for leg in legs if leg._components})
    return native,reply,verified,{leg.trade:leg.transaction for leg in legs if leg.state=="CONFIRMED"}


def recover(peer, body, *, evidence=None, provider=None, active=None):
    return reconcile(peer,body.subject,body.mandate,body.intent,operation=body.operation,
                     evidence=evidence,provider=provider,active=active,resolves=body.resolves)


def reconcile(peer, subject, mandate, identity, *, operation=None, evidence=None, provider=None, active=None,
              resolves=None):
    """Resolve both worker and owner reads against the original authorized instruction."""
    for _ in range(2):
        if not _reconcile_once(peer,subject,mandate,identity,operation,evidence,provider,active,resolves):
            return
    raise orders.Withheld("Order evidence changed during reconciliation")


def _reconcile_once(peer, subject, mandate, identity, operation, evidence, provider, active, resolves):
    """Request a fresh read only if a concurrent journal change invalidated this one."""
    transactions = None

    def load(db):
        _, owner, grant = orders.receipt_state(db,peer,subject)
        require(grant.reference==mandate, "Permission changed")
        item = db.execute("SELECT approved->>'mandate' FROM execution_intents WHERE wallet=%s AND id=%s",
                          (subject.wallet,identity)).fetchone()
        authorization = item and orders.journal_grants(db,subject,owner,grant).get(item[0])
        require(authorization and "reconcile" in authorization[1].actions and
                (authorization[0]==owner or provider is not None and not owner.delegation
                 and provider.actor==peer.actor and evidence is None and operation is not None),
                "Unknown original permission")
        status, original = orders.original(db,orders.receipt_subject(subject,authorization[0]),
                                           identity,authorization=authorization)
        require("reconcile" in grant.actions and status not in ("reserved","withheld"),
                "No matching dispatch or reconciliation right")
        return original,owner.operation

    with connect() as db:
        approved,reader = load(db)
        recorded = Subject.model_validate(approved["subject"])
        if operation is not None and orders.rechecked(db,subject,identity,operation):
            return
        captured = orders.captured_link(db,subject,identity,read_pending=provider is not None and evidence is None)
        if operation is None:
            require(captured and provider is not None and active and active(),"Native receipt unavailable")
        if provider is not None:
            require(captured, "Native identity not established")
            dispatch, = db.execute("""SELECT evidence FROM execution_events WHERE wallet=%s AND intent=%s
                AND reference=%s""",(subject.wallet,identity,"dispatch:"+identity)).fetchone()
            observed = orders.postings(db, subject.wallet, identity).get(identity, {})
    if evidence is None:
        require(captured or hasattr(peer,"native_receipt"),"Native identity not established")
        pending = captured and "result" not in captured
        native = (NativeAcknowledgment if pending else NativeLink).model_validate(
            captured or peer.native_receipt(subject,identity))
        if provider is not None:
            native,reply,verified,transactions = provider_result(
                provider,subject,approved,dispatch,native,active,observed,reader=reader)
        else:
            require(hasattr(peer,"readback"),"Authenticated settlement evidence required")
            reply = orders.ProviderReadback.model_validate(peer.readback(subject,identity))
    else:
        require(provider is None,"Provider evidence requires an authenticated read")
        native,reply = evidence
    if operation is None:
        digest = instance_stamp(subject.lifetime,"readback",identity,[reply.model_dump(),transactions])
        operation = str(UUID(digest[:32],version=4))
    with connect() as db:
        require(load(db)==(approved,reader) and (active is None or active()), "Original approval changed")
        if provider is not None:
            current = access.selected(provider,db,subject)
            require(current.status=="readable" and not current.paused and provider._grant(current)
                    and current.operation==reader, "Read permission changed")
        if orders.rechecked(db,subject,identity,operation):
            return
        review = orders.approval_stamp(subject.lifetime,approved)
        record = db.execute("""SELECT a.evidence->>'review',d.evidence FROM execution_events a
            JOIN execution_events d ON a.intent=d.intent AND a.wallet=d.wallet AND a.seq<d.seq
            WHERE a.wallet=%s AND a.intent=%s AND a.reference=%s AND d.reference=%s""",
            (subject.wallet,identity,"approved:"+identity,"dispatch:"+identity)).fetchone()
        require(record and record[0]==native.review==review and record[1]["client_id"]==identity==native.intent
                and record[1]["signed"]==approved["order"]["signed"] and native.wallet==subject.wallet
                and record[1]["grant_revision"]==native.grant_revision==approved["grant_revision"]
                and record[1]["generation"]==approved["generation"] and native.venue_order==reply.venue_order
                and reply.scope==(recorded.wallet,recorded.session,identity), "Unverified venue linkage")
        require(orders.same_condition(reply.condition,approved["condition"]) and
                reply.asset==approved["order"]["asset"], "Different market or outcome")
        # A local edit advances the read revision. Post against the immutable approval
        # only after validating the current grant again under the wallet lock.
        if provider is not None:
            prior = orders.postings(db, subject.wallet, identity).get(identity, {})
            previous = orders.latest_link(db,recorded,identity)
            if prior != observed or ("result" in captured and previous != captured):
                return True
            # An empty set cannot prove custody through per-fill checks. A later
            # incomplete observation may neither release a hold nor undo a closure.
            if not reply.fills and not verified:
                require(not resolves and (prior or orders.original(db, recorded, identity)[0] == "closed"),
                        "Await matching custody and cash for cancellation")
        if resolves:
            require(operation and captured and provider is not None and active and active()
                    and orders.original(db, recorded, identity)[0] == "disputed"
                    and orders.conflict(db, identity)["reference"] == resolves
                    and reply.terminal and reply.conclusive
                    and all(f.state == "confirmed" and f.balance_verified for f in reply.fills),
                    "Recheck the original dispute against verified settlement")
            reply.resolves = resolves
        if native.result.recovered:
            require(provider is not None and record[1].get("native_client") is True
                    and orders.acknowledgment(db,recorded,identity)==native.model_dump(exclude={"result","cancelled"}),
                    "Missing original adapter acceptance")
            if not previous:
                require(all(f.state=="confirmed" and f.balance_verified for f in reply.fills),
                        "A new receipt requires verified custody")
                # Locked and atomic with independently checked posting. A late capture wins if already present.
                orders.record(db,recorded.wallet,"native:"+identity,dict(kind="native",**native.model_dump()),identity)
            else:
                orders.check_native_link(previous,approved,reply.venue_order)
                stored = NativeLink.model_validate(previous)
                reported = {fill.trade for fill in reply.fills}
                if (receipt_fills(approved,stored,reported)==orders.native_fills(approved,native.model_dump())
                        and all(k not in prior or access.ledger.compatible_components(prior[k], reply.asset, parts)
                                for k, parts in reply.components.items())):
                    native = stored
                elif "result" not in captured:
                    # The callback overtook an ACK-only read. Confirm any contradiction
                    # against that receipt after releasing the wallet lock.
                    return True
            # A different authenticated terminal set must reach post_readback. Its
            # savepoint preserves the original and commits a hard dispute on conflict.
        result = orders.post_readback(db,recorded,identity,approved,reply,operation,
                                      native=native.model_dump(),transactions=transactions)
    if isinstance(result,orders.Withheld):
        raise result


class UnknownOutcome(Exception):
    """A fresh read of the original intent is required before deciding again."""


def saved_approval(body):
    with connect() as db:
        orders.intervention_lock(db)
        item = db.execute("""SELECT approved FROM execution_intents WHERE wallet=%s AND id=%s""",
                          (body.subject.wallet,body.intent)).fetchone()
        if not item:
            return False
        approved = item[0]
        instruction = body.instruction
        matches = (approved.get("draft")==instruction.draft and approved.get("terms_id")==instruction.terms
                   if isinstance(instruction,CopySelection) else approved.get("instruction")==instruction.model_dump())
        require(matches and approved["subject"]==body.subject.model_dump() and approved["mandate"]==body.mandate
                and approved.get("observed_orders",0)==body.observed_orders
                and orders.reviewed_stamp(body.subject.lifetime,approved,body.clock)==body.review,
                "Different instruction at this reference")
        return True


def retire_approval(peer, body, active, *, authorize=nullcontext):
    """Resolve a missing reply without sending an order or cancelling a reservation."""
    with connect() as db:
        _, _, grant = check_mandate(db,peer,body)
        require(active() and peer.controls(body.subject) and orders.canonical_id(body.intent),
                "Operator access required")
        if db.execute("SELECT 1 FROM execution_intents WHERE wallet=%s AND id=%s",
                      (grant.wallet,body.intent)).fetchone():
            return None
        reference = "refused:"+body.intent
        evidence = dict(kind="refused",mandate=grant.reference,intent=body.intent)
        prior = db.execute("SELECT evidence FROM execution_events WHERE wallet=%s AND reference=%s",
                           (grant.wallet,reference)).fetchone()
        if prior:
            require(prior[0]==evidence,"Conflicting refusal")
        else:
            orders.record(db,grant.wallet,reference,evidence)
        require(active() and peer.controls(body.subject),"Operator access expired")
        with authorize():
            db.commit()
        return body.intent


def command(peer, body, active, *, corroboration=None, provider=None, authorize=nullcontext):
    refused = None
    if isinstance(body, OrderApproval):
        if not saved_approval(body):
            try:
                proposal(peer,body,active,corroboration=corroboration,authorize=authorize)
            except ValueError:
                # Another request may have won the same intent while this
                # request was collecting its private evidence.
                if not saved_approval(body):
                    raise
    elif isinstance(body, ReconcileOrder):
        recover(peer,body,provider=provider,active=active)
    elif isinstance(body, CancelOrder):
        orders.cancel(peer,body,active=active,authorize=authorize)
    elif isinstance(body, RetireApproval):
        refused = retire_approval(peer,body,active,authorize=authorize)
    else:
        require((body.scope=="member")==bool(body.member) and (not body.strategy or body.scope=="strategy"),
                "Invalid control scope")
        with connect() as db:
            state, _, grant = check_mandate(db,peer,body)
            if body.scope == "account":
                orders.intervene(db,body.subject.wallet,state,body.operation,body.revision,
                    body.action,None,peer.actor,lambda:active() and peer.controls(body.subject))
                with authorize():
                    db.commit()
        if body.scope != "account":
            require(active(), "Owner access ended")
            orders.hold_copy(peer,body.subject,body.operation,grant.run,member=body.member,
                             stop=body.action=="stop", mandate=body.mandate,strategy=body.strategy,
                             authorize=authorize)
    try:
        result = report(peer,body.subject)
        if refused:
            result.refused_intent = refused
        return result
    except Exception as error:
        # Reporting runs after the transaction. It cannot prove a refusal.
        raise UnknownOutcome from error


def follow(peer, draft, signal):
    """Use only the original reviewed monitoring authority, under the reservation lock."""
    subject = peer.subject
    identity = orders.copy_identity(subject,peer.grant,draft,signal)
    private = orders.facts(peer,subject)
    with connect() as db:
        authorization = orders.immediate_state(db,peer,subject)
        _, owner, grant = authorization
        require(grant.monitor and grant.monitor==peer.writer_session() and grant==peer.grant,
                "Monitoring permission changed")
        proof, = db.execute("""SELECT evidence FROM execution_events
            WHERE wallet=%s AND reference=%s AND evidence->>'kind'='provision'""",
            (subject.wallet,grant.reference)).fetchone()
        require(proof.get("allocation") and checked_receipt(proof,subject,owner,grant)
                and not db.execute("""SELECT 1 FROM execution_events
                    WHERE wallet=%s AND reference IN (%s,%s,%s)""",
                    (subject.wallet,"approved:"+identity,"refused:"+identity,"skip:"+identity)).fetchone(),
                "Missing permission or existing decision")
        instruction = orders.CopyBuy(draft=draft,signal=signal)
        try:
            approved = orders.immediate_approval(db,peer,subject,instruction,identity,private,
                                                 authorization=authorization)
        except orders.Withheld as error:
            # Retain one refusal for a verified occurrence. Re-observing it later
            # with more headroom is not a new decision.
            require(peer.writer_session()==grant.monitor and draft in grant.strategies and
                    signal.leader==proof["terms"][draft]["address"] and
                    grant.activation_ms<signal.source_ms<=signal.received_ms<grant.expires_ms and
                    orders.observed_occurrence(peer,subject,draft,signal), "Unverified observation")
            skipped = SkippedCopy(member=draft,action=signal.id,source_ms=signal.source_ms,reason=str(error))
            orders.record(db,subject.wallet,"skip:"+identity,
                dict(kind="copy_skip",mandate=grant.reference,skip=skipped.model_dump()))
            return None
        require(peer.writer_session()==grant.monitor, "Writer no longer qualified")
        orders.store_reservation(db,approved,orders.approval_stamp(subject.lifetime,approved))
    return identity


def pending(*, writer=None):
    return [key for _,key in pending_window(writer=writer,after=0)]


def pending_window(*, writer, after):
    """Supervisors may only claim work approved in their own qualified lifetime."""
    with connect() as db:
        return db.execute("""SELECT e.seq,i.id::text FROM execution_intents i
            JOIN execution_accounts a USING(wallet) JOIN execution_events e ON i.id=e.intent
            WHERE i.status='reserved' AND NOT a.stopped AND e.evidence->>'kind'='approved'
            AND (NOT a.paused OR (a.policy->'actions' ? 'reduce'
                 AND coalesce(i.approved->>'opening',i.approved#>>'{instruction,opening}') IS NOT NULL
                 AND i.approved#>>'{order,side}'='SELL'))
            AND i.approved->>'environment'='provider' AND (%s::text IS NULL OR i.approved->>'writer'=%s)
            AND e.seq>%s ORDER BY e.seq LIMIT 16""",(writer,writer,after)).fetchall()


def deliver(peer, identity, send):
    """One explicit IOC invocation. Reconstruct the entire admission from immutable local terms."""
    with workspace_operation():
        with connect() as db:
            row = db.execute("SELECT approved FROM execution_intents WHERE id=%s AND status='reserved'",
                             (identity,)).fetchone()
            require(row and row[0]["environment"]=="provider","No pending provider instruction")
            approved = row[0]
            subject = Subject.model_validate(approved["subject"])
            require(orders.original(db,subject,identity)==("reserved",approved),"Original order changed")
            orders.immediate_state(db,peer,subject)
        instruction = (orders.manual_terms(approved) if approved["origin"]=="manual"
            else orders.CopyBuy(draft=approved["draft"],signal=approved["venue"]["signal"]))
        gate = NativeAdmission(peer,subject,instruction,approved)
        return send(approved["order"],gate)


def expire_unsent(peer,subject,identity,approval):
    """A missing feed must not leave a proven unsent claim in a hot retry loop."""
    deadline = min(approval["mandate_expires_ms"],orders.dispatch_deadline(approval["venue"]))
    if time_ns()//1_000_000 < deadline:
        return False
    with connect() as db:
        state, owner, grant = orders.immediate_state(db,peer,subject)
        orders.verified_reservation(db,peer,subject,identity,approval,authorization=(owner,grant))
        orders.require(grant.reference==approval["mandate"] and grant.expires_ms==approval["mandate_expires_ms"]
            and state[3]==approval["generation"]==grant.generation and owner.operation==approval["grant_revision"]
            and time_ns()//1_000_000 >= deadline, "Not a provably expired local reservation")
        orders.withhold_unsent(db,subject,identity,"Unsent order expired before dispatch")
    return True
