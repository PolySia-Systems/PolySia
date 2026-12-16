"""Isolated Live qualification. All order effects stay inside the Nautilus backtest venue.

There is no signer, remote execution transport, permission upgrade or funded entry point.
The trusted peer provides synthetic observations, a distinct test mandate and an
independent account and order readback. A browser cannot create any of these.
"""
from decimal import Decimal as D
from typing import Annotated, Literal
from uuid import uuid4

from psycopg.types.json import Jsonb
from pydantic import Field

from polysia import account_access as access, pricing, strategy_policy as policy
from polysia.errors import WorkspaceError
from polysia.foundation import connect, validate_mode
from polysia.public_identity import condition_key, compatible_outcome, market_facts, same_condition, token_id
from polysia.preview import terms_id
from polysia.research import Address, DraftInput, Identifier, Name, ObservationId, SavedRevision, Strict
from polysia.shadow_store import control_stamp
from polysia.shadow_evidence import SourceTrade, TwoSidedBook


class Withheld(ValueError):
    """No new isolated dispatch is permitted."""


def require(value, reason):
    if not value:
        raise Withheld(reason)


class Mandate(Strict):
    environment: Literal["isolated"]
    network: Literal["Polygon"]
    wallet: Address
    session: Identifier
    signer: Address
    reference: Identifier
    expires_ms: int
    generation: Annotated[int, Field(gt=0)]
    route: Identifier
    host_intervention: bool = False
    entries: Annotated[int, Field(ge=1,le=64)]
    per_order: access.Money
    maximum: access.Money
    fees: access.Money
    turnover: access.Money
    loss: access.Money
    strategies: dict[Identifier, ObservationId]
    assets: Annotated[list[str],Field(min_length=1,max_length=64)]
    actions: list[Literal["increase","cancel","reduce","reconcile"]]


class Venue(Strict):
    environment: Literal["isolated"]
    route: Identifier
    generation: int
    eligible: bool
    route_expires_ms: int
    status: Literal["open","closed","cancel_only","post_only","unknown","suspended"]
    book: TwoSidedBook
    signal: SourceTrade
    fee_rate: access.Money | None
    cash_min: access.Money
    earliest_ms: int
    latest_ms: int
    expires_ms: int
    quantity_bound: bool


def stamp(value):
    return format(value,"f")


class PostedDebit(Strict):
    venue_order: Identifier
    trade: str
    amount: access.Money


class CashSnapshot(Strict):
    """Receiver-local version covers cash, all orders, positions and postings together."""
    subject: access.Subject
    revision: int
    complete: bool
    debited: Annotated[list[PostedDebit],Field(max_length=8192)]


def facts(peer, subject):
    """The peer publishes immutable local versions. Only the reads can perform I/O."""
    before = CashSnapshot.model_validate(peer.account_snapshot(subject))
    require(before.complete and before.subject==subject, "Account coverage unavailable")
    opened = {}
    funds = access.read(peer,subject,"funds",identified=opened)
    positions = access.read(peer,subject,"positions")
    require(funds.coverage == positions.coverage == "complete" and funds.available is not None,
            "Incomplete funds, orders or positions")
    require(peer.permitted(), "Account scope changed")
    return funds,positions,opened,before


def check_private(peer,subject,private):
    funds,positions,_,before = private
    current = CashSnapshot.model_validate(peer.account_snapshot(subject))
    require(current==before and current.complete and current.subject==subject
            and all(access.fresh(row.observed) for row in (funds,positions)),
            "Account evidence expired or obligations changed")


def reflected(private,entries,fills):
    """Subtract a local commitment from spendable cash only to the extent still unbooked."""
    _,_,opened,snapshot = private
    posted = {(row.venue_order,row.trade):D(row.amount) for row in snapshot.debited}
    require(len(posted)==len(snapshot.debited),"Duplicate debit evidence")
    overlap = D(0)
    for identity,_,status,reserve,a in entries:
        local = [value for (key,_),value in fills.items() if key==identity]
        if not local:
            continue
        venue = local[0]["venue_order"]
        for fill in local:
            debit = posted.pop((venue,fill["trade"]),None)
            if debit is not None:
                require(fill["kind"]!="void" and D(fill["cost"])==debit, "Conflicting posted debit")
                overlap += debit
        active = opened.get(venue)
        if active:
            order = a["order"]
            hold = (D(active.original)-D(active.matched))*D(active.price)
            require(status=="partial" and active.side=="BUY" and active.asset==order["asset"]
                    and D(active.original)==D(order["size"]) and D(active.price)==D(order["limit"])
                    and D(active.matched)==sum(D(f["quantity"]) for f in local) and hold<=reserve,
                    "Open order differs from local commitment")
            overlap += hold
    require(not posted,"Unattributed execution debit")
    return overlap


def authority(db, peer, subject, *, lock=False):
    row = access.selected(peer, db, subject, locked=lock)
    require(row.status=="readable" and not row.paused and peer.active(row), "Account scope changed")
    return row


def position(db, peer, subject, *, lock=False):
    row = db.execute("""SELECT lifetime::text, owner_ref, revision, policy, paused, generation, stopped
                     FROM execution_accounts WHERE wallet=%s""" + (" FOR UPDATE" if lock else ""),
                     (subject.wallet,)).fetchone()
    require(row is not None and row[0]==subject.lifetime==access.lifetime(db) and row[1]==peer.actor,
            "Unknown or restored execution account")
    return row[2:]


def record(db, wallet, reference, evidence, intent=None):
    db.execute("""INSERT INTO execution_events(wallet,intent,reference,evidence) VALUES (%s,%s,%s,%s)""",
               (wallet,intent,reference,Jsonb(evidence)))


def provision(peer,subject):
    validate_mode()
    grant = Mandate.model_validate(peer.mandate(subject))
    with connect() as db:
        row = authority(db,peer,subject,lock=True)
        require((grant.wallet,grant.signer,grant.session)==(row.wallet,row.signer,row.session)
                and peer.owns(grant), "Separate isolated mandate required")
        # Bind the joint ceiling at authorization. Later draft edits cannot relax it.
        terms = []
        for key,digest in sorted(grant.strategies.items()):
            draft, verified = draft_terms(db,key)
            require(verified==digest,"Reviewed strategy changed")
            terms.append(draft)
        requested = grant.maximum
        effective = policy.account_ceiling(terms, D(requested))
        grant = grant.model_copy(update={"maximum":stamp(effective)})
        # Provider and chain are fixed. A new session cannot reset this wallet.
        created = db.execute("""INSERT INTO execution_accounts
            VALUES (%s,%s,%s,1,%s,false,%s,false) ON CONFLICT(wallet) DO NOTHING""",
            (row.wallet,subject.lifetime,peer.actor,Jsonb(grant.model_dump()),grant.generation))
        if created.rowcount:
            record(db,row.wallet,grant.reference,dict(kind="provision",revision=1,requested=requested,maximum=grant.maximum))
        else:
            require(position(db,peer,subject)[1]==grant.model_dump(), "Resolve the existing allowance first")


def draft_terms(db, key):
    row = db.execute("""SELECT d.id::text, d.revision, d.address, d.name, d.budget_usd::text,
                        d.entry_usd::text,d.policy,d.sizing,d.rules,r.terms_id FROM discovery_drafts d
                        JOIN draft_receipts r ON r.draft_id=d.id AND r.revision=d.revision
                        WHERE d.id=%s FOR SHARE OF d""",(key,)).fetchone()
    require(row,"Missing reviewed strategy")
    draft = DraftInput.model_validate({k:v for k,v in zip(
        ("id","revision","address","name","budget_usd","entry_usd","policy","sizing","rules"),
        row[:-1],strict=True) if v is not None}).model_dump(exclude_unset=True)
    require(terms_id(draft)==row[-1], "Reviewed terms changed")
    return draft,row[-1]


def usage(db,wallet):
    rows = db.execute("""SELECT id::text, draft::text, status, reserve, approved FROM execution_intents
                         WHERE wallet=%s AND status<>'withheld' ORDER BY id""",(wallet,)).fetchall()
    fills = {}
    for intent, event in db.execute("""SELECT intent::text,evidence FROM execution_events
                                       WHERE wallet=%s AND intent IS NOT NULL ORDER BY seq""",(wallet,)):
        if event["kind"] in ("fill","settled","void"):
            fills[intent,event["trade"]] = event
    return rows,fills


def commitment(intent,reserve,fills):
    booked = [value for (key,_),value in fills.items() if key==intent and value["kind"]!="void"]
    return reserve + sum((D(v["cost"]) for v in booked),D(0))


def calculate(db, peer, subject, draft_id, venue, private, *, prior=None, identity=None):
    funds,positions,_,snapshot = private
    owner = authority(db,peer,subject,lock=True)
    revision, config, paused, generation, stopped = position(db,peer,subject,lock=True)
    grant = Mandate.model_validate(config)
    require(not paused and not stopped and "increase" in grant.actions, "Entries paused or not authorized")
    draft, digest = draft_terms(db,draft_id)
    if prior:
        # Nonblocking receiver-local evidence only. Sample after both the receiver
        # queue and the database locks. Never reuse the pre-wait clock range.
        venue = Venue.model_validate(peer.admission_snapshot(prior["source_action"]))
        require(venue.earliest_ms >= prior["venue"]["earliest_ms"]
                and venue.latest_ms >= prior["venue"]["latest_ms"], "Dispatch clock moved backwards")
    require(peer.owns(grant) and grant.session==owner.session and grant.signer==owner.signer
            and grant.generation==generation==venue.generation, "Expired permission or writer")
    require(grant.wallet==owner.wallet==subject.wallet and peer.permitted(), "Wallet or grant changed")
    require(venue.route==grant.route and venue.eligible and venue.status=="open", "Route or market unavailable")
    require(venue.quantity_bound, "Venue does not enforce the quantity bound")
    require(venue.fee_rate is not None and D(venue.fee_rate)<=1,"Verified taker fee required")
    require(0 < venue.earliest_ms <= venue.latest_ms < min(venue.expires_ms,venue.route_expires_ms,grant.expires_ms),
            "Evidence expired or dispatch time uncertain")
    event = venue.signal.model_dump(exclude_unset=True)
    book = venue.book.model_dump(exclude_unset=True)
    asset = event["asset"]
    require(grant.strategies.get(draft_id)==digest and event["leader"]==draft["address"]
            and event["side"]=="BUY" and asset in grant.assets and event.get("condition")
            and token_id(asset) and condition_key(event.get("condition")) and event.get("outcome_index") in (0,1), "Strategy or source identity changed")
    require(event["received_ms"]<=venue.earliest_ms and book["received_ms"]<=venue.earliest_ms
            and 0<=venue.latest_ms-book["source_ms"]<=pricing.MAX_DELAY_MS, "Book clock or signal unavailable")
    rules = draft.get("rules",{})
    issue = policy.entry_issue(rules or {"age_seconds":30},event,venue.earliest_ms,venue.latest_ms)
    require(not issue, issue)
    candidate = dict(event,received_ms=venue.latest_ms)
    limit, issue = pricing.executable_price(candidate,book,one_sided=True,rules=rules)
    require(not issue, str(issue))
    if prior:
        # Never move a previously reviewed price guard on refresh.
        require(D(book["ask"]) <= D(prior["order"]["limit"]), "Price moved beyond the reviewed quote")
        limit = min(limit,D(prior["order"]["limit"]))
    entries, fills = usage(db,subject.wallet)
    others = [r for r in entries if prior is None or r[0]!=prior["order"]["id"]]
    require(compatible_outcome(event,((a["order"]["asset"],a["venue"]["signal"])
            for *_,a in others)), "Ambiguous outcome identity")
    for _,key,_,_,approval in others:
        if key==draft_id:
            require(not policy.same_action(approval["venue"]["signal"],event), "Source fill already claimed")
    require(not any(s in ("uncertain","disputed") for _,_,s,_,_ in others),"Unresolved spending capacity")
    require(len(others)<grant.entries,"Account entry allowance consumed")
    exposure = [(a["condition"],a["order"]["asset"],commitment(i,reserve,fills))
                for i,_,_,reserve,a in others]
    used = sum((amount for _,_,amount in exposure),D(0))
    run = [r for r in others if r[1]==draft_id]
    spent = sum((commitment(i,reserve,fills) for i,_,_,reserve,_ in run),D(0))
    require(rules.get("repeat") or not any(a["order"]["asset"]==asset for *_,a in run),
            "First entry already consumed")
    require(not any(h.asset==asset and D(h.shares)>0 for h in positions.holdings),
            "Existing inventory requires attribution")
    cap = D(draft["entry_usd"])
    check_private(peer,subject,private)
    included = reflected(private,others,fills)
    uncommitted = D(funds.available)-(used-included)
    remaining = min(uncommitted,D(draft["budget_usd"])-spent)
    rate = D(venue.fee_rate)*(1-limit)
    size, debit, issue = pricing.entry_target(draft.get("sizing"),cap,limit,D(book["minimum"]),
        event["shares"],remaining,rate=rate,cash_min=D(venue.cash_min))
    require(not issue, issue)
    # Price improvement cannot increase the total cost, but below the buy cap
    # a symmetric taker fee can peak at 0.50. Reserve the fee allowance there.
    peak = min(limit,D("0.5"))
    charge = (size*peak*(1-peak)*D(venue.fee_rate)).quantize(pricing.MICRO, rounding="ROUND_CEILING")
    require(debit<=D(grant.per_order) and used+debit<=min(D(grant.maximum),D(grant.loss),D(grant.turnover)),
            "Intersecting account limit")
    require(sum((D(row[-1]["max_fee"]) for row in others),D(0))+charge<=D(grant.fees),"Fee allowance")
    issue = policy.capacity_issue(rules,event["condition"],asset,debit,len(run),exposure,spent=spent)
    require(not issue,issue)
    order = dict(id=prior["order"]["id"] if prior else identity or str(uuid4()), asset=asset, side="BUY", size=stamp(size),
                 limit=stamp(limit), book=book, book_model="L2_MBP")
    return dict(mode="live",environment="isolated",wallet=subject.wallet,subject=subject.model_dump(),
                draft=draft_id,revision=draft["revision"],terms_id=digest,terms=draft,
                mandate=grant.reference,generation=generation,control=revision,source_action=event["id"],
                condition=condition_key(event["condition"]),venue=venue.model_dump(exclude_unset=True),order=order,
                reserve=stamp(debit),max_fee=stamp(charge),currency="pUSD",available=stamp(uncommitted),
                cash=funds.source.cash,account_version=snapshot.revision,reflected=stamp(included),
                external_reserve=funds.source.reserved,grant_revision=owner.operation,
                window=policy.entry_window(rules,event,venue.earliest_ms,venue.latest_ms)[0])


def review_id(db, approval):
    return control_stamp(db, "isolated-entry-v1", approval["wallet"], approval)


def reserve(peer,subject,draft_id,venue,*,review=None):
    validate_mode()
    private = facts(peer,subject)
    with connect() as db:
        approval = calculate(db,peer,subject,draft_id,venue,private,identity=review.operation if review else None)
        if review:
            require(review_id(db,approval)==review.review and review.terms_id==approval["terms_id"]
                    and review.revision==approval["revision"], "Review expired. Check current costs and permission.")
        identity = approval["order"]["id"]
        inserted = db.execute("""INSERT INTO execution_intents VALUES (%s,%s,%s,%s,'reserved',%s,%s)
                              ON CONFLICT(wallet,draft,source_action) DO NOTHING""",
                              (identity,subject.wallet,draft_id,approval["source_action"],approval["reserve"],Jsonb(approval)))
        require(inserted.rowcount==1, "Original economic action already recorded")
        record(db,subject.wallet,"approved:"+identity,dict(kind="approved",control=approval["control"]),identity)
    return identity


def original(db,subject,identity):
    row = db.execute("SELECT status,approved FROM execution_intents WHERE wallet=%s AND id=%s FOR UPDATE",
                     (subject.wallet,identity)).fetchone()
    require(row and row[1]["subject"]==subject.model_dump(), "Different account or grant")
    return row


class FinalAdmission:
    """Called after native normalization on the single IOC submission owner."""

    def __init__(self,peer,subject,approved):
        self.peer,self.subject,self.approved = peer,subject,approved
        self.refusal = None
        self.accepted = False
        self.fee_schedule = dict(rate=approved["venue"]["fee_rate"],exponent=1,rebateRate="0",takerOnly=True)

    def authorize(self, intent, client_id, size, price):
        peer, subject, approved = self.peer,self.subject,self.approved
        try:
            def receive():
                self.receive(intent, client_id, size, price)
            peer.accepts(subject,client_id,approved["generation"],receive)
            require(self.accepted, "Receiver rejected the expired writer")
            return True
        except (ValueError,WorkspaceError,TimeoutError,ConnectionError,PermissionError) as error:
            self.refusal = str(error) if isinstance(error,Withheld) else "Required evidence unavailable"
            return False


    def receive(self, intent, client_id, size, price):
        peer, subject, approved = self.peer,self.subject,self.approved
        private = facts(peer,subject)
        with connect() as db:
            fresh = calculate(db,peer,subject,approved["draft"],None,private,prior=approved)
            status, stored = original(db,subject,client_id)
            require(status=="reserved" and stored==approved,"Reservation is no longer active")
            require(intent==approved["order"]==fresh["order"] and D(size)==D(intent["size"])
                    and D(price)==D(intent["limit"]),"Normalized order changed")
            expected = approved["venue"]
            require(all(fresh[k]==approved[k] for k in ("mandate","terms_id","revision","control","generation","reserve",
                                                                  "max_fee","grant_revision","window","available","account_version","reflected","external_reserve"))
                    and market_facts(fresh["venue"]["signal"])==market_facts(expected["signal"])
                    and all(fresh["venue"][k]==expected[k] for k in
                            ("fee_rate","cash_min","route","expires_ms")), "Approved economics changed")
            check_private(peer,subject,private)
            db.execute("UPDATE execution_intents SET status='uncertain' WHERE id=%s",(client_id,))
            record(db,subject.wallet,"dispatch:"+client_id,dict(kind="dispatch",at=fresh["venue"]["latest_ms"],
                   earliest=fresh["venue"]["earliest_ms"],generation=fresh["generation"],quantity=size,price=price),client_id)
        self.accepted = True


def dispatch(peer,subject,identity):
    from polysia.shadow_match import match_history
    validate_mode()
    with connect() as db:
        position(db,peer,subject)
        status, approved = original(db,subject,identity)
        require(status=="reserved","Read back the original outcome before any further action")
    gate = FinalAdmission(peer,subject,approved)
    result = match_history([approved["order"]],approved["reserve"],final=gate)
    if gate.refusal:
        with connect() as db:
            status,_ = original(db,subject,identity)
            if status=="reserved":
                db.execute("UPDATE execution_intents SET status='withheld',reserve=0 WHERE id=%s",(identity,))
                record(db,subject.wallet,"withheld:"+identity,dict(kind="withheld",reason=gate.refusal),identity)
        raise Withheld(gate.refusal)
    peer.observe_native(subject,identity,result)
    return reconcile(peer,subject,identity)



class Fill(Strict):
    trade: Annotated[str,Field(pattern=r"^[a-zA-Z0-9._:-]{1,120}$")]
    size: access.Money
    price: access.Money
    fee: access.Money
    state: Literal["pre_broadcast","matched","mined","retrying","confirmed","failed"]
    balance_verified: bool


class Readback(Strict):
    wallet: Address
    session: Identifier
    identity: Identifier
    venue_order: Identifier
    asset: str
    condition: str
    currency: Literal["pUSD"]
    terminal: bool
    complete: bool
    authoritative: bool
    resolves: Identifier | None = None
    cumulative: access.Money
    fills: Annotated[list[Fill],Field(max_length=128)]


def reconcile(peer,subject,identity,*,operation=None):
    """Absolute observations. Only complete order and individual trade coverage can release a remainder."""
    with connect() as db:
        authority(db,peer,subject)
        _,config,_,_,_ = position(db,peer,subject)
        require("reconcile" in config["actions"], "Reconciliation unavailable")
        status, original_order = original(db,subject,identity)
        require(status not in ("reserved","withheld"),"No dispatch evidence")
    reply = Readback.model_validate(peer.readback(subject,identity))
    with connect() as db:
        authority(db,peer,subject,lock=True)
        position(db,peer,subject,lock=True)
        result = post_readback(db,subject,identity,original_order,reply,operation)
    if isinstance(result,Withheld):
        raise result
    return result


def post_readback(db,subject,identity,original_order,reply,operation=None):
    """The wallet lock serializes first venue ownership and postings, including after restore.

    Return refusal as data until the outer transaction commits the hold.
    """
    status,approved = original(db,subject,identity)
    require(approved==original_order,"Intent changed")
    hold = conflict(db,identity) if status=="disputed" else None
    if operation:
        seen = db.execute("""SELECT intent::text FROM execution_events WHERE wallet=%s AND reference=%s""",
                          (subject.wallet,"reconcile:"+operation)).fetchone()
        require(not seen or seen[0]==identity, "Reconciliation reference belongs to another order")
        if seen:
            return dict(status=status)
    if hold and hold["requires_resolution"] and reply.resolves!=hold["reference"]:
        return Withheld("An authoritative resolution of the original conflict is required")
    try:
        with db.transaction():
            result = apply_readback(db,subject,identity,approved,reply)
            if hold:
                record(db,subject.wallet,"resolved:"+hold["reference"],
                       dict(kind="resolution",conflict=hold["reference"]),identity)
            if operation:
                record(db,subject.wallet,"reconcile:"+operation,
                       dict(kind="reconcile",operation=operation),identity)
            return result
    except Withheld as error:
        reference = str(uuid4())
        scoped = (subject.wallet,subject.session,identity)==(reply.wallet,reply.session,reply.identity)
        reported = reply.model_dump() if scoped else None
        hard = bool(hold and hold["requires_resolution"]) or (reply.authoritative and reply.complete)
        if not hold or (hold["reported"],hold["reason"])!=(reported,str(error)):
            record(db,subject.wallet,"conflict:"+reference,dict(kind="conflict",reason=str(error),
                   reference=reference,reported=reported,requires_resolution=hard),identity)
        db.execute("UPDATE execution_intents SET status='disputed' WHERE id=%s",(identity,))
        return error


def conflict(db,identity):
    row = db.execute("""SELECT evidence FROM execution_events WHERE intent=%s
                        AND evidence->>'kind'='conflict' ORDER BY seq DESC LIMIT 1""",(identity,)).fetchone()
    require(row,"Missing conflict evidence")
    return row[0]


def apply_readback(db,subject,identity,approved,reply):
    order = approved["order"]
    require(same_condition(reply.condition,approved["condition"]) and
            (reply.wallet,reply.session,reply.identity,reply.asset)==(
            subject.wallet,subject.session,identity,order["asset"]),
            "Wrong order scope")
    require(reply.authoritative and reply.complete and len({f.trade for f in reply.fills})==len(reply.fills)
            and sum((D(f.size) for f in reply.fills),D(0))==D(reply.cumulative)<=D(order["size"]),
            "Order or trade coverage incomplete")
    owner = db.execute("""SELECT intent::text FROM execution_events WHERE wallet=%s
        AND evidence->>'kind'='order' AND evidence->>'venue_order'=%s AND intent<>%s LIMIT 1""",
        (subject.wallet,reply.venue_order,identity)).fetchone()
    require(not owner,"Venue order already owned by another intent")
    _,fills = usage(db,subject.wallet)
    previous = {trade:v for (key,trade),v in fills.items() if key==identity}
    require(previous.keys() <= {f.trade for f in reply.fills}, "Missing previously matched trade")
    known = db.execute("""SELECT evidence FROM execution_events WHERE wallet=%s AND intent=%s
                          AND evidence->>'kind'='order' ORDER BY seq DESC LIMIT 1""",
                       (subject.wallet,identity)).fetchone()
    if known:
        require(known[0]["venue_order"]==reply.venue_order,"Order identity changed")
        require(not known[0]["terminal"] or (reply.terminal and
                D(known[0]["cumulative"])==D(reply.cumulative)), "Terminal order evidence changed")
    cost = fees = D(0)
    for fill in reply.fills:
        quantity,price,charge = D(fill.size),D(fill.price),D(fill.fee)
        require(quantity>0 and 0<price<=D(order["limit"]) and
                price % D(order["book"]["tick"]) == 0,"Invalid trade economics")
        debit = quantity*price+charge
        require(debit == debit.quantize(pricing.MICRO), "Unsupported settlement precision")
        debit = debit.quantize(pricing.MICRO)
        cost += debit
        fees += charge
        row = dict(kind="fill",trade=fill.trade,cost=stamp(debit),quantity=fill.size,
                   price=fill.price,fee=fill.fee,venue_order=reply.venue_order)
        prior = previous.get(fill.trade)
        if prior:
            require(prior["venue_order"]==reply.venue_order and
                    all(D(prior[k])==D(row[k]) for k in ("cost","quantity","price","fee")),
                    "Conflicting fill attribution")
            row = dict(prior,kind="fill")
        else:
            record(db,subject.wallet,"fill:"+reply.venue_order+":"+fill.trade,row,identity)
        if fill.state in ("confirmed","failed"):
            kind = "settled" if fill.state=="confirmed" else "void"
            require(not prior or prior["kind"] in ("fill",kind),"Contradictory final trade state")
            if kind=="settled" and not fill.balance_verified:
                continue
            if not prior or prior["kind"]!=kind:
                record(db,subject.wallet,kind+":"+reply.venue_order+":"+fill.trade,
                       dict(row,kind=kind),identity)
    require(cost<=D(approved["reserve"]) and fees<=D(approved["max_fee"]),"Excess charge requires review")
    result = dict(kind="order",terminal=reply.terminal,cumulative=reply.cumulative,
                  venue_order=reply.venue_order)
    if not known or known[0]!=result:
        record(db,subject.wallet,"order:"+str(uuid4()),result,identity)
    remainder = D(approved["reserve"])-cost
    reserve_left = D(0) if reply.terminal else remainder
    next_status = ("closed" if reply.terminal
                   else "partial" if reply.fills else "uncertain")
    db.execute("UPDATE execution_intents SET status=%s,reserve=%s WHERE id=%s",
               (next_status,reserve_left,identity))
    return dict(status=next_status,reserved=stamp(reserve_left),matched=reply.cumulative)


def control(peer,subject,reference,revision,action,*,maximum=None):
    """Use the same locked transition for the authorized account and protected host."""
    with connect() as db:
        intervention_lock(db)
        state = position(db,peer,subject,lock=True)
        require(subject.session==state[1]["session"],"Wrong account session")
        return intervene(db,subject.wallet,state,reference,revision,action,maximum,
                         peer.actor,lambda:peer.controls(subject))


def intervention_lock(db):
    db.execute("SELECT pg_advisory_xact_lock(81074039)")
    require(db.execute("SELECT held FROM read_policy").fetchone()==(False,), "Installation sealed")


def intervene(db,wallet,state,reference,revision,action,maximum,operator,authorized):
    rev,config,paused,generation,stopped = state
    require(authorized(),"Operator permission required")
    require(action in ("pause","stop","tighten","handover"),"Unknown control")
    request = dict(action=action,revision=revision,maximum=maximum,session=config["session"])
    prior = db.execute("SELECT evidence FROM execution_events WHERE wallet=%s AND reference=%s",
                       (wallet,reference)).fetchone()
    if prior:
        require(prior[0].get("request")==request,"Different control at this reference")
        return prior[0]
    require(revision==rev,"Stale control revision")
    if action=="tighten":
        require(isinstance(maximum,str) and pricing.number(maximum,places=6)<=D(config["maximum"]),
                "A wider limit needs fresh authorization")
        config["maximum"] = maximum
    else:
        require(maximum is None,"Unexpected limit")
        paused = True
        if action in ("stop","handover"):
            stopped = True
            generation += 1
    db.execute("""UPDATE execution_accounts SET paused=%s,stopped=%s,generation=%s,revision=revision+1,policy=%s
                  WHERE wallet=%s""",(paused,stopped,generation,Jsonb(config),wallet))
    changed = db.execute("""UPDATE execution_intents SET status='withheld',reserve=0
                            WHERE wallet=%s AND status='reserved' RETURNING id::text""",(wallet,))
    result = dict(kind="control",request=request,operator=operator,revision=rev+1,paused=paused,stopped=stopped,
                  withheld=sorted(r[0] for r in changed))
    require(authorized(),"Operator access expired")
    record(db,wallet,reference,result)
    return result


def inspect(peer,subject,*,activity=False):
    with connect() as db:
        db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        authority(db,peer,subject)
        revision,config,paused,generation,stopped = position(db,peer,subject)
        entries,fills = usage(db,subject.wallet)
        used = sum((commitment(i,r,fills) for i,_,_,r,_ in entries),D(0))
        confirmed = {}
        for (intent,_),fill in fills.items():
            if fill["kind"]=="settled":
                asset = next(a["order"]["asset"] for i,_,_,_,a in entries if i==intent)
                confirmed[asset] = confirmed.get(asset,D(0)) + D(fill["quantity"])
        if activity:
            return activity_report(db,peer,subject,revision,config,paused,generation,stopped,entries,fills,used)
        return dict(wallet=subject.wallet,environment="isolated",mode="live",currency="pUSD",
                    revision=revision,generation=generation,paused=paused,stopped=stopped,
                    committed=stamp(used),remaining=stamp(max(D(0),D(config["maximum"])-used)),
                    confirmed={k:stamp(v) for k,v in confirmed.items()},
                    orders=[dict(id=i,draft=key,status=status,reserve=stamp(r),approved=a)
                            for i,key,status,r,a in entries])


class Exercise(Strict):
    subject: access.Subject
    draft: Identifier
    revision: SavedRevision
    terms_id: ObservationId
    operation: Identifier


class ProposedOrder(Exercise):
    name: Name
    leader: Address
    control: SavedRevision
    review: ObservationId
    asset: str
    amount: access.Money
    quantity: access.Money
    limit: access.Money
    fee_ceiling: access.Money
    available: access.Money
    minimum: access.Money
    source_ms: int
    expires_ms: int


class Approval(Exercise):
    action: Literal["dispatch"]
    review: ObservationId


class Intervention(Strict):
    subject: access.Subject
    operation: Identifier
    control: SavedRevision
    action: Literal["pause","stop"]


class Recheck(Strict):
    operation: Identifier
    subject: access.Subject
    intent: Identifier
    action: Literal["reconcile"]


class MatchedTrade(Strict):
    trade: str
    quantity: access.Money
    price: access.Money
    fee: access.Money
    cost: access.Money
    kind: Literal["fill","settled","void"]
    venue_order: Identifier


class Outcome(ProposedOrder):
    status: Literal["reserved","uncertain","partial","closed","disputed","withheld"]
    reserve: access.Money
    fills: list[MatchedTrade]
    reason: str | None
    conflict: Identifier | None
    last_recheck: Identifier | None


class ExecutionProgress(Strict):
    outstanding: int
    oldest: access.Time | None
    latest: access.Time | None


def progress(db,wallet,entries,fills):
    pending = {key for key,_,status,_,_ in entries if status!="closed"}
    pending.update(i for (i,_),fill in fills.items() if fill["kind"]=="fill")
    oldest,latest = db.execute("""SELECT
        min(booked_at) FILTER(WHERE evidence->>'kind'='approved' AND intent=ANY(%s::uuid[])),
        max(booked_at) FILTER(WHERE evidence->>'kind' IN ('order','reconcile','settled','void'))
        FROM execution_events WHERE wallet=%s""",(sorted(pending),wallet)).fetchone()
    return ExecutionProgress(outstanding=len(pending),oldest=oldest.isoformat() if oldest else None,
                    latest=latest.isoformat() if latest else None)


class Activity(access.Subject):
    host_target: Identifier | None
    progress: ExecutionProgress
    writer: bool
    mode: Literal["live"]
    environment: Literal["isolated"]
    currency: Literal["pUSD"]
    control: SavedRevision
    generation: int
    paused: bool
    stopped: bool
    permitted: bool
    maximum: access.Money
    committed: access.Money
    remaining: access.Money
    strategies: dict[Identifier, ObservationId]
    orders: list[Outcome]
    last_control: Identifier | None
    through: int


def proposal(db,a):
    venue = a["venue"]
    return dict(subject=a["subject"],draft=a["draft"],revision=a["revision"],terms_id=a["terms_id"],
                operation=a["order"]["id"],name=a["terms"]["name"],leader=a["terms"]["address"],
                asset=a["order"]["asset"],amount=a["reserve"],quantity=a["order"]["size"],
                limit=a["order"]["limit"],fee_ceiling=a["max_fee"],available=a["available"],
                minimum=venue["book"]["minimum"],source_ms=venue["signal"]["source_ms"],
                control=a["control"],expires_ms=min(venue["route_expires_ms"],venue["expires_ms"]),
                review=review_id(db,a))


def activity_report(db,peer,subject,revision,config,paused,generation,stopped,entries,fills,used):
    grant = Mandate.model_validate(config)
    require(grant.session==subject.session and grant.wallet==subject.wallet, "Different account session")
    controls = db.execute("""SELECT reference FROM execution_events
        WHERE wallet=%s AND evidence->>'kind'='control' ORDER BY seq DESC LIMIT 1""",(subject.wallet,)).fetchone()
    through, = db.execute("SELECT max(seq) FROM execution_events WHERE wallet=%s",(subject.wallet,)).fetchone()
    rows = db.execute("""SELECT i.id::text, i.approved, i.status, i.reserve, e.evidence->>'reason'
        FROM execution_intents i JOIN execution_events a ON a.intent=i.id AND a.evidence->>'kind'='approved'
        LEFT JOIN execution_events e ON e.intent=i.id AND e.evidence->>'kind'='withheld'
        WHERE i.wallet=%s ORDER BY a.seq DESC""",(subject.wallet,)).fetchall()
    receipts = dict(db.execute("""SELECT DISTINCT ON (intent) intent::text,evidence->>'operation'
        FROM execution_events WHERE wallet=%s AND evidence->>'kind'='reconcile'
        ORDER BY intent,seq DESC""",(subject.wallet,)).fetchall())
    results = []
    for identity,a,status,r,reason in rows:
        held = conflict(db,identity) if status=="disputed" else None
        results.append(dict(proposal(db,a),status=status,reserve=stamp(r),
                       conflict=held and held["reference"],reason=held["reason"] if held else reason,
                       last_recheck=receipts.get(identity),fills=[v for (k,_),v in fills.items() if k==identity]))
    require(len(entries)==sum(r["status"]!="withheld" for r in results), "Missing intent receipt")
    return Activity(**subject.model_dump(),environment="isolated",mode="live",currency="pUSD",
                    host_target=grant.reference if grant.host_intervention else None,
                    progress=progress(db,subject.wallet,entries,fills),
                    writer=not stopped and generation==grant.generation==peer.generation,
                    control=revision,generation=generation,paused=paused,stopped=stopped,maximum=grant.maximum,
                    committed=stamp(used),remaining=stamp(max(D(0),D(grant.maximum)-used)),
                    permitted=peer.controls(subject) and peer.owns(grant),strategies=grant.strategies,
                    orders=results,last_control=controls[0] if controls else None,through=through)


def preview(peer,request):
    validate_mode()
    subject = request.subject
    private = facts(peer,subject)
    venue = Venue.model_validate(peer.opportunity(subject,request.draft))
    with connect() as db:
        a = calculate(db,peer,subject,request.draft,venue,private,identity=request.operation)
        require((request.terms_id,request.revision)==(a["terms_id"],a["revision"]),"Saved strategy changed")
        return ProposedOrder(**proposal(db,a))


def exercise(peer,request):
    subject = request.subject
    if isinstance(request,Approval):
        with connect() as db:
            authority(db,peer,subject)
        venue = Venue.model_validate(peer.opportunity(subject,request.draft))
        intent = reserve(peer,subject,request.draft,venue,review=request)
        dispatch(peer,subject,intent)
    elif isinstance(request,Intervention):
        with connect() as db:
            authority(db,peer,subject)
        control(peer,subject,request.operation,request.control,request.action)
    else:
        reconcile(peer,subject,request.intent,operation=request.operation)
    return inspect(peer,subject,activity=True)
