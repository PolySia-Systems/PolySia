"""Spend-limited instructions. Only a host-bound, qualified receiver can provide market or fill evidence."""
from datetime import datetime
from decimal import Decimal as D
from time import time_ns
from typing import Annotated, Literal

from pydantic import Field

from polysia import account_access as access, execution as orders
from polysia.account_access import Subject, Money
from polysia.execution import require, stamp
from polysia.foundation import connect, installed_release, validate_mode, workspace_operation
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
    subject: Subject
    maximum: Budget
    fees: Money
    members: Annotated[list[WeightedSelection], Field(max_length=16)]


class ControlledLimit(Strict):
    """Local, host-issued permission for the disconnected approval exercise only."""
    mandate: Identifier
    run: Identifier
    writer: Identifier
    route: Identifier
    generation: Annotated[int, Field(gt=0)]
    asset: Asset
    manual: bool
    host_intervention: bool
    expires_ms: int
    entries: Annotated[int, Field(ge=1,le=64)]
    per_order: Money


class Retiring(Strict):
    mandate: Identifier
    revision: SavedRevision


class AllocationReview(Strict):
    plan: AllocationRequest
    budgets: dict[Identifier, Money]
    residue: Money
    reference: ObservationId
    decision: Literal["disabled"]
    controlled: ControlledLimit = None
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


def checked_receipt(evidence, subject, owner, grant):
    """Reconstruct the original decision independently of today's drafts or available offer."""
    receipt = AllocationReceipt.model_validate(evidence["allocation"])
    review = receipt.review
    plan, limit = review.plan, review.controlled
    members = {m.draft: dict(leader=m.leader) for m in plan.members}
    require(limit and len(plan.members)==len(members)
            and plan.subject.model_copy(update={"revision":subject.revision})==subject
            and 0<plan.subject.revision<=subject.revision
            and (owner.operation,owner.wallet,owner.session,owner.signer)==
                (evidence["grant_revision"],grant.wallet,grant.session,grant.signer)
            and grant.wallet==subject.wallet and grant.session==subject.session
            and (plan.maximum,plan.fees)==(evidence["maximum"],grant.fees)
            and grant.account_usd==evidence["account_usd"]
            and (grant.account_usd is None or D(plan.maximum)<=D(grant.account_usd))
            and {m.draft:m.terms for m in plan.members}==grant.strategies
            and {m.draft:m.weight for m in plan.members}==grant.weights
            and limit.mandate==grant.reference and limit.run==grant.run
            and limit.route==grant.route and limit.generation==grant.generation
            and limit.entries==grant.entries and limit.per_order==grant.per_order
            and [limit.asset]==grant.assets and limit.manual==grant.manual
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
        facts["controlled"] = limit.model_dump()
    if replaces:
        facts["replaces"] = replaces.model_dump()
    return instance_stamp(plan.subject.lifetime, "allocation-review-v1", owner.operation, facts)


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
    require(len(strategies) == len(body.members) and D(body.fees) <= D(body.maximum),
            "Invalid membership or fee limit")
    with connect() as db:
        owner = access.selected(peer, db, body.subject, locked=True)
        if owner.status != "readable" or owner.paused:
            access.conflict()
        terms, shares = {}, {}
        if body.members:
            terms, shares = orders.copy_allocation(db, strategies=strategies, wallet=owner.wallet,
                signer=owner.signer, maximum=body.maximum, weights={m.draft: m.weight for m in body.members})
        ceiling = orders.policy.account_ceiling(terms.values())
        require(ceiling is None or D(body.maximum)<=ceiling, "Shared limit exceeds a saved account limit")
        require(all((m.revision, m.leader) == (terms[m.draft]["revision"], terms[m.draft]["address"])
                    for m in body.members), "Member identity or revision changed")
        if access.selected(peer, db, body.subject) != owner:
            access.conflict()
        offer = replaces = None
        if venue and (proposed := venue.offer(owner,body)):
            offer = ControlledLimit.model_validate(proposed)
            if not body.members and not offer.manual:
                offer = None
            if offer and db.execute("SELECT 1 FROM execution_accounts WHERE wallet=%s",(owner.wallet,)).fetchone():
                previous = orders.unused_permission(db,peer,body.subject,owner,body.maximum,
                                                    offer.mandate,offer.run,offer.generation)
                if previous:
                    replaces = Retiring(**previous)
                else:
                    offer = None
        return AllocationReview(plan=body, budgets={key: stamp(value) for key,value in shares.items()},
            residue=stamp(D(body.maximum)-sum(shares.values())), decision="disabled",
            reference=allocation_reference(owner,body,offer,replaces),
            **({"replaces":replaces} if replaces else {}),
            **({"controlled":offer} if offer else {}))


def verified_funds(provider, subject, active):
    funds = provider.read(subject, "funds", active)
    require(funds.source and funds.closed_only is False and access.fresh(funds.observed),
            "Current order commitments and an unrestricted account are required")
    return funds


def controlled_funds(provider, venue, subject, funds, active):
    """Report only a matched, versioned receiver snapshot. This does not authorize an order."""
    if not funds.source or funds.closed_only is not False:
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
            require(all((state=="closed" or state=="reserved" and a.get("writer")==writer)
                        and a["mandate"]==grant.reference and a["grant_revision"]==owner.operation
                        and a["order"]["side"]=="BUY" for _,_,state,_,a in entries), "Pending reconciliation")
            orders.check_private(peer,subject,private)
            _, _, available = orders.uncommitted_cash(private,entries,fills)
            holdings = {h.asset:D(h.shares) for h in private[1].holdings}
            for asset, shares in private[0].sell_commitments.items():
                require(holdings.get(asset,D(0)) >= D(shares), "Unverified sale commitments")
                holdings[asset] -= D(shares)
            funds.controlled_funds = access.ControlledFunds(mandate=grant.reference, revision=revision,
                available=stamp(available), unposted=stamp(D(private[0].available)-available),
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


def activate(provider, venue, confirmation, active):
    """An identical retry returns the prior receipt without reopening the grant."""
    validate_mode()
    def previous():
        old = allocation_result(provider,confirmation.plan.subject,active).accepted
        if not old:
            return None
        review, limit = old.review, old.review.controlled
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
                review = AllocationReceipt.model_validate(history[0]["allocation"]).review
                limit = review.controlled
        require(review.plan==confirmation.plan and review.reference==confirmation.reference
                and limit and limit.mandate==confirmation.mandate, "Another allocation was accepted")
        return Activated(subject=review.plan.subject,reference=review.reference,mandate=limit.mandate,run=limit.run)

    if saved := previous():
        return saved
    try:
        return provision_allocation(provider,venue,confirmation,active)
    except ValueError:
        # Another confirmation could commit while this one awaited provider evidence.
        if saved := previous():
            return saved
        raise


def provision_allocation(provider, venue, confirmation, active):
    plan = confirmation.plan
    subject = plan.subject
    review = allocation_review(provider, plan, venue)
    limit = review.controlled
    require(limit and review.reference==confirmation.reference and limit.mandate==confirmation.mandate,
            "No matching host offer")
    funds = verified_funds(provider, subject, active)
    with connect() as db:
        owner = access.selected(provider, db, subject)
    grant = orders.ImmediateMandate(environment="provider",network=owner.network,wallet=owner.wallet,
        signer=owner.signer,session=owner.session,reference=limit.mandate,run=limit.run,
        route=limit.route,generation=limit.generation,revision=installed_release()["source_revision"],
        manual=limit.manual,host_intervention=limit.host_intervention,assets=[limit.asset],
        entries=limit.entries,maximum=plan.maximum,per_order=limit.per_order,fees=plan.fees,
        turnover=plan.maximum,loss=plan.maximum,actions=["increase","reconcile"],
        strategies={m.draft:m.terms for m in plan.members},weights={m.draft:m.weight for m in plan.members},
        activation_ms=time_ns()//1_000_000,expires_ms=limit.expires_ms)
    receiver = venue.receiver(subject,grant=grant)

    def verify(db, row, accepted):
        require(provider.actor==receiver.actor and owner==row==access.selected(provider,db,subject)
                and row.status=="readable" and not row.paused and active() and access.fresh(funds.observed)
                # Provision derives the strictest account ceiling from the same
                # locked draft digests. It may only further restrict this grant.
                and accepted==grant.model_copy(update={"account_usd":accepted.account_usd})
                and (accepted.account_usd is None or D(accepted.maximum)<=D(accepted.account_usd))
                and receiver.writer_session()==limit.writer
                and 0<D(accepted.per_order)<=D(accepted.maximum)
                and accepted.activation_ms<=time_ns()//1_000_000<accepted.expires_ms
                <=int(datetime.fromisoformat(row.expires).timestamp()*1000), "Controlled permission changed")
        proposed = venue.offer(row,plan)
        require(proposed and ControlledLimit.model_validate(proposed)==limit,
                "Offer changed while confirming")
        return AllocationReceipt(review=review,request=confirmation.request).model_dump(exclude_unset=True)

    orders.provision(receiver,subject,verify=verify,
                     replaces=review.replaces.model_dump() if review.replaces else None)
    return Activated(subject=subject,reference=review.reference,mandate=grant.reference,run=grant.run)


class OrderRequest(Strict):
    subject: Subject
    mandate: Identifier
    intent: Identifier
    observed_orders: Annotated[int, Field(ge=0)] = 0
    instruction: orders.ManualBuy | CopySelection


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
    revision: int


class ReconcileOrder(orders.Recheck):
    mandate: Identifier


class RetireApproval(Strict):
    subject: Subject
    mandate: Identifier
    action: Literal["retire"]
    intent: Identifier


class Allocation(Strict):
    draft: Identifier
    terms: ObservationId
    revision: SavedRevision
    name: Name
    leader: Address
    weight: Money
    budget: Money
    entry: Money
    held: bool


class OrderTerms(Strict):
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
    unit: Literal["pUSD"]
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
    side: Literal["BUY"]


class DisputedReport(Strict):
    reference: Identifier
    venue_order: orders.VenueHash
    authoritative: bool
    terminal: bool
    complete: bool
    fills: Annotated[list[orders.Fill],Field(max_length=128)]


class OrderRecord(OrderTerms):
    status: Literal["reserved","uncertain","partial","settling","disputed","closed","withheld"]
    reserve: Money
    fills: list[ExecutionLeg]
    disputed_report: DisputedReport = None


class OrderBook(Strict):
    subject: Subject
    mandate: Identifier
    run: Identifier
    revision: int
    controlled: Literal[True]
    host_intervention: bool
    refused_intent: Identifier = None
    ready: bool
    paused: bool
    stopped: bool
    manual: bool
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
    return dict(intent=order["id"], origin=approved["origin"], action=approved["source_action"],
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


def report(peer, subject):
    with connect() as db:
        state, owner, grant = orders.immediate_state(db,peer,subject)
        revision, _, paused, _, stopped = state
        ready = peer.ready_for_dispatch(subject,grant,installed_release())
        holds = {row[0] for row in db.execute("""SELECT evidence->>'member' FROM execution_events
            WHERE wallet=%s AND evidence->>'kind'='hold_copy' AND evidence->>'mandate'=%s""",
            (subject.wallet,grant.reference))}
        members = []
        residue = None
        try:
            terms, budgets = orders.immediate_terms(db,grant)
        except ValueError:
            ready = False
        else:
            for key, draft in terms.items():
                members.append(Allocation(draft=key,terms=grant.strategies[key],revision=draft["revision"],
                    name=draft["name"],leader=draft["address"],weight=grant.weights[key],budget=stamp(budgets[key]),
                    entry=draft["entry_usd"],held=key in holds or None in holds))
            if terms:
                residue = stamp(D(grant.maximum)-sum(budgets.values()))
        fills = orders.postings(db,subject.wallet)
        records, used = [], D(0)
        for key,status,reserve,approved in db.execute("""SELECT id::text,status,reserve,approved
                FROM execution_intents WHERE wallet=%s ORDER BY id""",(subject.wallet,)):
            require(approved["subject"]["lifetime"]==subject.lifetime and approved["grant_revision"]==owner.operation
                    and approved["mandate"]==grant.reference, "Account history requires separate recovery")
            records.append(OrderRecord(**describe(approved), status=status,reserve=stamp(reserve),
                                       fills=list(fills.get(key,{}).values()),
                                       **(disputed_report(db,key,approved) if status=="disputed" else {})))
            used += orders.commitment(key,reserve,fills)
        return OrderBook(subject=subject,mandate=grant.reference,run=grant.run,revision=revision,
            controlled=True,host_intervention=grant.host_intervention,
            ready=ready,paused=paused,stopped=stopped,manual=grant.manual,
            expires_ms=grant.expires_ms,maximum=grant.maximum,per_order=grant.per_order,
            fee_limit=grant.fees,committed=stamp(used),allocation_residue=residue,assets=grant.assets,
            members=members,records=records)


def check_mandate(db,peer,body):
    state, owner, grant = orders.immediate_state(db,peer,body.subject)
    require(grant.reference == body.mandate, "Permission changed")
    return state, owner, grant


def proposal(peer, body, active, *, corroboration=None):
    validate_mode()
    with connect() as db:
        _, _, grant = check_mandate(db,peer,body)
    instruction = body.instruction
    if isinstance(instruction,CopySelection):
        require(grant.strategies.get(instruction.draft)==instruction.terms,"Invalid member terms")
        # No client-supplied signal, book, wallet balance or route evidence.
        signal = peer.opportunity(body.subject,instruction.draft)
        instruction = orders.CopyBuy(draft=instruction.draft,signal=signal)
    approved, proof = orders.review_immediate(peer,body.subject,instruction,body.intent,
        clock=body.clock if isinstance(body,OrderApproval) else None,
        review=body.review if isinstance(body,OrderApproval) else None,active=active,mandate=body.mandate,
        observed_orders=body.observed_orders,corroboration=corroboration)
    return OrderReview(**describe(approved),subject=body.subject,mandate=body.mandate,review=proof,
                       clock=orders.ReviewTime.from_venue(approved["venue"]))


class NativeResult(Strict):
    status: Literal["CANCELED","FILLED"]
    events: Annotated[list[str],Field(max_length=134)]
    fills: Annotated[list[orders.NativeFill],Field(max_length=128)]


class NativeLink(Strict):
    """Independent receiver's binding. A statement leg or a browser claim is never a substitute."""
    intent: Identifier
    review: ObservationId
    wallet: Address
    grant_revision: Identifier
    venue_order: orders.VenueHash
    result: NativeResult
    cancelled: bool


def recover(peer, body, *, evidence=None):
    subject, identity = body.subject, body.intent

    def load(db):
        _, owner, grant = check_mandate(db,peer,body)
        status, original = orders.original(db,subject,identity,authorization=(owner,grant))
        require("reconcile" in grant.actions and status not in ("reserved","withheld"),
                "No matching dispatch or reconciliation right")
        return original

    with connect() as db:
        approved = load(db)
        if orders.rechecked(db,subject,identity,body.operation):
            return
    if evidence is None:
        native = NativeLink.model_validate(peer.native_receipt(subject,identity))
        reply = orders.ProviderReadback.model_validate(peer.readback(subject,identity))
    else:
        native,reply = evidence
    with connect() as db:
        require(load(db)==approved, "Original approval changed")
        if orders.rechecked(db,subject,identity,body.operation):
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
                and reply.scope==(subject.wallet,subject.session,identity), "Unverified venue linkage")
        require(orders.same_condition(reply.condition,approved["condition"]) and
                reply.asset==approved["order"]["asset"], "Different market or outcome")
        # A local edit advances the read revision. Post against the immutable approval
        # only after validating the current grant again under the wallet lock.
        recorded = Subject.model_validate(approved["subject"])
        result = orders.post_readback(db,recorded,identity,approved,reply,body.operation,
                                      native=native.model_dump())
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


def retire_approval(peer, body, active):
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
        return body.intent


def command(peer, body, active, *, corroboration=None):
    validate_mode()
    refused = None
    if isinstance(body, OrderApproval):
        if not saved_approval(body):
            try:
                proposal(peer,body,active,corroboration=corroboration)
            except ValueError:
                # Another request may have won the same intent while this
                # request was collecting its private evidence.
                if not saved_approval(body):
                    raise
    elif isinstance(body, ReconcileOrder):
        recover(peer,body)
    elif isinstance(body, RetireApproval):
        refused = retire_approval(peer,body,active)
    else:
        require((body.scope=="member")==bool(body.member), "Invalid control scope")
        with connect() as db:
            state, _, grant = check_mandate(db,peer,body)
            if body.scope == "account":
                orders.intervene(db,body.subject.wallet,state,body.operation,body.revision,
                    body.action,None,peer.actor,lambda:active() and peer.controls(body.subject))
        if body.scope != "account":
            require(active(), "Owner access ended")
            orders.hold_copy(peer,body.subject,body.operation,grant.run,member=body.member,
                             stop=body.action=="stop", mandate=body.mandate)
    try:
        result = report(peer,body.subject)
        if refused:
            result.refused_intent = refused
        return result
    except Exception as error:
        # Reporting runs after the transaction. It cannot prove a refusal.
        raise UnknownOutcome from error


def pending(*, writer=None):
    return [key for _,key in pending_window(writer=writer,after=0)]


def pending_window(*, writer, after):
    """Supervisors may only claim work approved in their own qualified lifetime."""
    with connect() as db:
        return db.execute("""SELECT e.seq,i.id::text FROM execution_intents i
            JOIN execution_accounts a USING(wallet) JOIN execution_events e ON i.id=e.intent
            WHERE i.status='reserved' AND NOT a.paused AND NOT a.stopped AND e.evidence->>'kind'='approved'
            AND i.approved->>'environment'='provider' AND (%s::text IS NULL OR i.approved->>'writer'=%s)
            AND e.seq>%s ORDER BY e.seq LIMIT 16""",(writer,writer,after)).fetchall()


def deliver(peer, identity, send):
    """One explicit IOC invocation. Reconstruct the entire admission from immutable local terms."""
    validate_mode()
    with workspace_operation():
        with connect() as db:
            row = db.execute("SELECT approved FROM execution_intents WHERE id=%s AND status='reserved'",
                             (identity,)).fetchone()
            require(row and row[0]["environment"]=="provider","No pending provider instruction")
            approved = row[0]
            subject = Subject.model_validate(approved["subject"])
            require(orders.original(db,subject,identity)==("reserved",approved),"Original order changed")
            orders.immediate_state(db,peer,subject)
        instruction = (orders.ManualBuy.model_validate(approved["instruction"]) if approved["origin"]=="manual"
            else orders.CopyBuy(draft=approved["draft"],signal=approved["venue"]["signal"]))
        gate = orders.ImmediateAdmission(peer,subject,instruction,approved)
        return send(approved["order"],gate)
