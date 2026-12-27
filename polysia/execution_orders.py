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
    members: Annotated[list[WeightedSelection], Field(min_length=1, max_length=16)]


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


class AllocationReview(Strict):
    plan: AllocationRequest
    budgets: dict[Identifier, Money]
    residue: Money
    reference: ObservationId
    decision: Literal["disabled"]
    controlled: ControlledLimit = None


class ConfirmAllocation(Strict):
    plan: AllocationRequest
    reference: ObservationId
    mandate: Identifier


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
        terms, shares = orders.copy_allocation(db, strategies=strategies, wallet=owner.wallet,
            signer=owner.signer, maximum=body.maximum, weights={m.draft: m.weight for m in body.members})
        require(all((m.revision, m.leader) == (terms[m.draft]["revision"], terms[m.draft]["address"])
                    for m in body.members), "Member identity or revision changed")
        if access.selected(peer, db, body.subject) != owner:
            access.conflict()
        offer = None
        if venue and not db.execute("SELECT FROM execution_accounts WHERE wallet=%s",(owner.wallet,)).fetchone():
            if proposed := venue.offer(owner,body):
                offer = ControlledLimit.model_validate(proposed)
        facts = body.model_dump()
        if offer:
            facts["controlled"] = offer.model_dump()
        return AllocationReview(plan=body, budgets={key: stamp(value) for key,value in shares.items()},
            residue=stamp(D(body.maximum)-sum(shares.values())), decision="disabled",
            reference=instance_stamp(body.subject.lifetime, "allocation-review-v1", owner.operation, facts),
            **({"controlled":offer} if offer else {}))


def verified_funds(provider, subject, active):
    funds = provider.read(subject, "funds", active)
    require(funds.source and funds.closed_only is False and access.fresh(funds.observed),
            "Current order commitments and an unrestricted account are required")
    return funds


def activate(provider, venue, confirmation, active):
    """Bind the host offer to a fresh owner decision. No credential reaches the writer."""
    validate_mode()
    plan = confirmation.plan
    subject = plan.subject
    funds = verified_funds(provider, subject, active)
    review = allocation_review(provider, plan, venue)
    limit = review.controlled
    require(limit and review.reference==confirmation.reference and limit.mandate==confirmation.mandate,
            "No matching host offer")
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
                and accepted==grant and receiver.writer_session()==limit.writer
                and 0<D(accepted.per_order)<=D(accepted.maximum)
                and accepted.activation_ms<=time_ns()//1_000_000<accepted.expires_ms
                <=int(datetime.fromisoformat(row.expires).timestamp()*1000), "Controlled permission changed")

    orders.provision(receiver,subject,verify=verify)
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


def proposal(peer, body, active):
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
        observed_orders=body.observed_orders)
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


def recover(peer, body):
    subject, identity = body.subject, body.intent

    def load(db):
        _, owner, grant = check_mandate(db,peer,body)
        status, original = orders.original(db,subject,identity)
        require("reconcile" in grant.actions and original["mandate"]==grant.reference
                and original["grant_revision"]==owner.operation and status not in ("reserved","withheld"),
                "No matching dispatch or reconciliation right")
        return original

    with connect() as db:
        approved = load(db)
        if orders.rechecked(db,subject,identity,body.operation):
            return
    native = NativeLink.model_validate(peer.native_receipt(subject,identity))
    reply = orders.ProviderReadback.model_validate(peer.readback(subject,identity))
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
        result = orders.post_readback(db,subject,identity,approved,reply,body.operation,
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


def command(peer, body, active):
    validate_mode()
    refused = None
    if isinstance(body, OrderApproval):
        if not saved_approval(body):
            try:
                proposal(peer,body,active)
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
