"""Build old journals for compatibility and interrupted-update tests only.

This fixture has no external transport or credential access. It never ships in the image.
"""
from collections import defaultdict
from multiprocessing import Pipe
from threading import current_thread, main_thread
from time import monotonic

from polysia.execution import (
    Address, ApprovedAssets, Cancel, D, DecisionTrace, DeferredSale, EngineUnavailable,
    ExecutionProgress, Failure, Identifier, Literal, MatchedTrade, Name, ObservationId, PriceBasis,
    RESTRICTION_SECONDS, Readback, RouteCheck, SaleHistory, SavedRevision, Strict, Venue, Withheld,
    WorkspaceError, access, approval_stamp, authorized_position, cancel, check_dispatch, check_limits,
    check_order_permission, check_private, check_venue, claim_source, commit_dispatch, commitment,
    condition_key, connect, draft_terms, entry_cost, entry_opening, facts, intervene,
    inventory_by_opening, market_facts, original, policy, position, post_readback, price_basis,
    progress, rechecked, record, reduction_control, reduction_cost, reduction_lot, require,
    retained_reduction, shadow_match_worker, stamp, store_reservation, traces, turnover,
    uncommitted_cash, usage, uuid4, require_nontrading, verify_ownership, withhold_unsent,
)
from polysia.shadow_match_worker import calculate as simulate
from polysia.errors import MatchInterrupted


class _Admission:
    """Only the normalized order crosses back. The peer stays in the caller."""

    def __init__(self, channel, fee_schedule):
        self.channel = channel
        self.fee_schedule = fee_schedule
        self.refusal = False

    def authorize(self, intent, client_id, size, price):
        self.channel.send((intent, client_id, size, price))
        if not self.channel.poll(30):
            raise TimeoutError("Final admission interrupted")
        approved = self.channel.recv() is True
        self.refusal = not approved
        return approved


def _isolated(history, budget, channel, fee_schedule):
    with channel:
        return simulate(history, budget, final=_Admission(channel, fee_schedule))


def _admit(pool, history, budget, final):
    # A threaded request cannot safely construct native objects. Use the existing
    # local simulation slot, with one synchronous admission and no replay of a grant.
    end = monotonic() + 30
    caller, child = Pipe()
    with caller, child:
        future = pool.submit(_isolated, history, budget, child, final.fee_schedule)
        while not future.done():
            if monotonic() >= end:
                raise TimeoutError("Isolated simulation interrupted")
            if caller.poll(0.01):
                approved = final.authorize(*caller.recv())
                caller.send(approved)
                break
        result = future.result(timeout=max(0, end - monotonic()))
        if result is not None and not final.accepted:
            raise MatchInterrupted("Missing final admission. Reconcile the original reservation.")
        return result


def historical_match(history, budget, *, final):
    if current_thread() is main_thread():
        return simulate(history, budget, final=final)
    with shadow_match_worker.process(shadow_match_worker._research, probe=False) as pool:
        return _admit(pool, history, budget, final)


def verified_inventory(entries,fills,positions,funds,asset):
    lots = inventory_by_opening(entries,fills)
    balances = {row.asset:D(row.shares) for row in positions.holdings}
    require(len(balances)==len(positions.holdings),"Ambiguous account inventory")
    held = defaultdict(D)
    changing = set()
    for lot in lots.values():
        held[lot.asset] += lot.remaining
        if lot.pending:
            changing.add(lot.asset)
    # Never allocate a wallet balance to every opening. Unsettled lots retain their entire risk.
    for token in {asset, *held}:
        if token==asset or token not in changing:
            require(held[token]==balances.get(token,D(0)) and not D(funds.sell_commitments.get(token,"0")),
                    "Missing position, outside order or unverified inventory change")
    return lots


def prior_sales(db, wallet, draft, opening, prior, claims):
    """Collect draft claims and the ordered observations for one opening in a single read."""
    retained, signals, trigger = set(), [], None
    for key, observation, sale in db.execute("""
        SELECT e.intent::text, e.evidence->'signal',
               CASE WHEN e.evidence->>'kind'='approved' THEN i.approved END
        FROM execution_events e JOIN execution_intents i ON i.id=e.intent
        WHERE e.wallet=%s AND i.draft=%s AND (e.evidence->>'kind'='leader_sale'
            OR (e.evidence->>'kind'='approved' AND i.approved ? 'opening'
                AND (i.approved->>'opening'=%s OR i.status='withheld')))
        ORDER BY e.seq""", (wallet, draft, opening)):
        if sale is not None:
            if not retained_reduction(sale):
                continue
            if sale["opening"] == opening and sale["protective"] and trigger is None:
                trigger = sale["exit_reason"], sale["venue"]["book"]["bid"]
            if prior and key == prior["order"]["id"]:
                continue
            key, observation = sale["opening"], sale["venue"]["signal"]
        claims.update(policy.action_keys(observation))
        retained.add(key)
        if key == opening:
            signals.append(observation)
    return retained, signals, trigger


def reduction(subject,grant,draft_id,opening,venue,private,event,book,others,fills,prior,identity,revision,owner,lots,
              signals,prior_trigger):
    """Only proven settled inventory may leave an attributed opening. Never replenish entry capacity."""
    funds,positions,_,snapshot = private
    asset = event["asset"]
    lot = reduction_lot(lots, opening, draft_id, event)
    opened = lot.approval
    draft = opened["terms"]
    # A reservation is durable. A preview is not an instruction. Reuse an
    # authorized trigger even if its first IOC was withheld or only partly filled.
    def target():
        history = SaleHistory()
        for signal in signals:
            history.add(signal, lot.purchased)
        return history.add(event, lot.purchased)

    size, limit, charge, trigger, trigger_bid = reduction_cost(
        lot, event, book, venue, prior_trigger, target, prior)
    check_limits(grant, True, size, charge, used=None, traded=turnover(others, fills),
                 fees=sum((D(row[-1]["max_fee"]) for row in others), D(0)))
    order = dict(id=prior["order"]["id"] if prior else identity or str(uuid4()),asset=asset,side="SELL",
                 size=stamp(size),limit=stamp(limit),book=book,book_model="L2_MBP")
    return dict(mode="live",environment="isolated",wallet=subject.wallet,subject=subject.model_dump(),
                matching=shadow_match_worker.binding(dict(mode="live", book_model="L2_MBP")),
                draft=draft_id,revision=opened["revision"],terms_id=opened["terms_id"],terms=draft,
                mandate=grant.reference,generation=grant.generation,control=revision,source_action=event["id"],
                condition=opened["condition"],venue=venue.model_dump(exclude_unset=True),order=order,
                reserve="0",max_fee=stamp(charge),currency="pUSD",available=funds.available,
                cash=funds.source.cash,account_version=snapshot.revision,reflected="0",
                external_reserve=funds.source.reserved,grant_revision=owner.operation,window=None,
                opening=opening,position_id=opening,position_before=lot.basis(),protective=bool(trigger),trigger_bid=trigger_bid,exit_reason=trigger or "later leader sale",
                owned=stamp(lot.remaining))


def matcher():
    """Only the isolated order path needs the native engine. Recovery remains independent."""
    try:
        shadow_match_worker.capability()
        return historical_match
    except EngineUnavailable:
        return None


def check_matching(approved):
    require(approved["order"]["book_model"] == "L2_MBP" and
            approved.get("matching") == shadow_match_worker.binding(dict(mode="live", book_model="L2_MBP")),
            "Execution engine unavailable or incompatible")
    match = matcher()
    require(match is not None, "Execution engine unavailable")
    return match


def opportunity(peer,request):
    # Check before asking the peer, then repeat against the locked financial state in calculate.
    subject = request.subject
    with connect() as db:
        (_,_,paused,generation,stopped),_,grant = authorized_position(db,peer,subject)
        check_order_permission(peer,subject,grant,request.opening,paused,stopped)
        require(peer.owns(grant) and generation==grant.generation==peer.generation
                and grant.strategies.get(request.draft)==request.terms_id, "Saved strategy or mandate changed")
    return Venue.model_validate(peer.opportunity(subject,request.draft))


def check_opening(entries, opening, venue):
    if opening:
        for *_, approved in entries:
            if approved["position_id"] == opening:
                check_matching(approved)
                require(approved["venue"]["fee_rate"] == venue.fee_rate, "Historical fee basis differs")


def calculate(db, peer, subject, draft_id, venue, private, *, prior=None, identity=None, opening=None):
    funds,positions,_,snapshot = private
    (revision,_,paused,generation,stopped),owner,grant = authorized_position(db,peer,subject,lock=True)
    opening = prior.get("opening") if prior else opening
    check_order_permission(peer,subject,grant,opening,paused,stopped)
    if not opening:
        draft, digest = draft_terms(db,draft_id)
        rules = draft.get("rules", {})
    if prior:
        # Nonblocking receiver-local evidence only. Sample after both the receiver
        # queue and the database locks. Never reuse the pre-wait clock range.
        venue = Venue.model_validate(peer.admission_snapshot(prior["source_action"]))
        require(venue.earliest_ms >= prior["venue"]["earliest_ms"]
                and venue.latest_ms >= prior["venue"]["latest_ms"], "Dispatch clock moved backwards")
    require(peer.owns(grant) and peer.permitted() and grant.generation==generation,
            "Expired permission or writer")
    event, book = check_venue(grant, venue)
    asset = event["asset"]
    entries, fills = usage(db,subject.wallet)
    others = [r for r in entries if prior is None or r[0]!=prior["order"]["id"]]
    claims = set()
    for intent,key,_,_,approval in others:
        verify_ownership(approval,intent,subject,owner,grant)
        if key==draft_id:
            claims.update(policy.action_keys(approval["venue"]["signal"]))
    retained = set()
    if opening or (claims and (rules.get("fraction_sold") or policy.protective(rules))):
        retained, signals, trigger = prior_sales(db, subject.wallet, draft_id, opening, prior, claims)
    claim_source(claims, event, others)
    check_private(peer,subject,private)
    lots = verified_inventory(others,fills,positions,funds,asset)
    if opening:
        check_opening(others, opening, venue)
        revision = reduction_control(db,subject.wallet,revision,prior)
        return reduction(subject,grant,draft_id,opening,venue,private,event,book,others,fills,prior,identity,revision,owner,lots,
                         signals,trigger)
    require(grant.strategies.get(draft_id)==digest and event["leader"]==draft["address"]
            and event["side"]=="BUY", "Strategy or source identity changed")
    used, included, uncommitted = uncommitted_cash(private,others,fills)
    size, limit, debit, charge, window = entry_cost(grant, draft, venue, others, fills, lots, uncommitted, used, prior)
    opening_id, basis = entry_opening(lots, asset, draft, digest, retained)
    check_opening(others, opening_id, venue)
    order = dict(id=prior["order"]["id"] if prior else identity or str(uuid4()), asset=asset, side="BUY", size=stamp(size),
                 limit=stamp(limit), book=book, book_model="L2_MBP")
    return dict(mode="live",environment="isolated",wallet=subject.wallet,subject=subject.model_dump(),
                matching=shadow_match_worker.binding(dict(mode="live", book_model="L2_MBP")),
                draft=draft_id,revision=draft["revision"],terms_id=digest,terms=draft,
                mandate=grant.reference,generation=generation,control=revision,source_action=event["id"],
                condition=condition_key(event["condition"]),venue=venue.model_dump(exclude_unset=True),order=order,
                position_id=opening_id or order["id"],position_before=basis,
                reserve=stamp(debit),max_fee=stamp(charge),currency="pUSD",available=stamp(uncommitted),
                cash=funds.source.cash,account_version=snapshot.revision,reflected=stamp(included),
                external_reserve=funds.source.reserved,grant_revision=owner.operation,
                window=window)


def reserve(peer,subject,draft_id,venue,*,review=None):
    require_nontrading()
    require(matcher() is not None, "Execution engine unavailable")
    private = facts(peer,subject)
    with connect() as db:
        approval = calculate(db,peer,subject,draft_id,venue,private,identity=review.operation if review else None,
                             opening=review.opening if review else None)
        stamp_id = approval_stamp(subject.lifetime, approval)
        if review:
            require((review.action=="reduce")==bool(review.opening),"Review action changed")
            require(stamp_id==review.review and review.terms_id==approval["terms_id"]
                    and review.revision==approval["revision"], "Review expired. Check current costs and permission.")
        identity = approval["order"]["id"]
        check_matching(approval)
        shadow_match_worker.prepare(dict(mode="live", book_model="L2_MBP", matching=approval["matching"]))
        store_reservation(db, approval, stamp_id)
    return identity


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
            require(all(fresh.get(k)==approved.get(k) for k in ("opening","owned","position_id","position_before","exit_reason","protective","trigger_bid"))
                    and all(fresh[k]==approved[k] for k in ("mandate","terms_id","revision","control","generation","reserve",
                                                                  "max_fee","grant_revision","window","available","account_version","reflected","external_reserve"))
                    and market_facts(fresh["venue"]["signal"])==market_facts(expected["signal"])
                    and all(fresh["venue"][k]==expected[k] for k in
                            ("fee_rate","cash_min","route","expires_ms")), "Approved economics changed")
            check_matching(approved)
            check_dispatch(expected, fresh["venue"]["earliest_ms"], fresh["venue"]["latest_ms"],
                           RouteCheck.model_validate(fresh["venue"]["restriction"]))
            check_private(peer,subject,private)
            commit_dispatch(db, approved, intent, client_id, size, price,
                            dict(at=fresh["venue"]["latest_ms"], route_check=fresh["venue"]["restriction"],
                                 earliest=fresh["venue"]["earliest_ms"]))
        self.accepted = True


def dispatch(peer,subject,identity):
    require_nontrading()
    with connect() as db:
        position(db,peer,subject)
        status, approved = original(db,subject,identity)
        require(status=="reserved","Read back the original outcome before any further action")
        history = []
        opening = approved["position_id"]
        if opening!=identity:
            # Reconstruct the verified long inventory on the same isolated cash venue.
            # Historical receipts never call the receiver or create another journal effect.
            for previous,receipt in db.execute("""SELECT i.approved,e.evidence FROM execution_intents i
                    JOIN execution_events e ON i.id=e.intent AND e.evidence->>'kind'='native'
                    WHERE i.wallet=%s AND i.approved->>'position_id'=%s
                    ORDER BY e.seq""",(subject.wallet,opening)):
                check_matching(previous)
                require(previous["venue"]["fee_rate"]==approved["venue"]["fee_rate"],
                        "Historical fee basis differs")
                history.append(dict(previous["order"],result=receipt["result"]))
            require(history and history[0]["id"]==opening,"No verified opening receipt")
    match_history = check_matching(approved)
    gate = FinalAdmission(peer,subject,approved)
    result = match_history([*history,approved["order"]],approved["terms"]["budget_usd"] if history
                           else approved["reserve"],final=gate)
    if gate.refusal:
        with connect() as db:
            status,_ = original(db,subject,identity)
            if status=="reserved":
                withhold_unsent(db,subject,identity,gate.refusal)
        raise Withheld(gate.refusal)
    with connect() as db:
        record(db,subject.wallet,"native:"+identity,dict(kind="native",result=result,
               **shadow_match_worker.matched_by(),
               cancelled="OrderCanceled" in result["events"]),identity)
    peer.observe_native(subject,identity,result)
    return reconcile(peer,subject,identity)


def reconcile(peer,subject,identity,*,operation=None):
    """Absolute observations. Only complete order and individual trade coverage can release a remainder."""
    with connect() as db:
        _,owner,grant = authorized_position(db,peer,subject,lock=True)
        require("reconcile" in grant.actions and peer.owns(grant), "Reconciliation unavailable")
        status, original_order = original(db,subject,identity,authorization=(owner,grant))
        require(status not in ("reserved","withheld"),"No dispatch evidence")
        if operation and rechecked(db,subject,identity,operation):
            return dict(status=status)
    reply = Readback.model_validate(peer.readback(subject,identity))
    with connect() as db:
        _,owner,grant = authorized_position(db,peer,subject,lock=True)
        require("reconcile" in grant.actions and peer.owns(grant), "Reconciliation unavailable")
        verify_ownership(original_order,identity,subject,owner,grant)
        recorded = access.Subject.model_validate(original_order["subject"])
        result = post_readback(db,recorded,identity,original_order,reply,operation)
    if isinstance(result,Withheld):
        raise result
    return result


def control(peer,subject,reference,revision,action,*,maximum=None):
    """Use the same locked transition for the authorized account and protected host."""
    with connect() as db:
        state,_,_ = authorized_position(db,peer,subject,lock=True)
        return intervene(db,subject.wallet,state,reference,revision,action,maximum,
                         peer.actor,lambda:peer.controls(subject))


def inspect(peer,subject,*,activity=False):
    with connect() as db:
        db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        (revision,config,paused,generation,stopped),owner,grant = authorized_position(db,peer,subject)
        entries,fills = usage(db,subject.wallet)
        for intent,_,_,_,a in entries:
            verify_ownership(a,intent,subject,owner,grant)
        used = sum((commitment(i,r,fills) for i,_,_,r,_ in entries),D(0))
        if activity:
            return activity_report(db,peer,subject,revision,owner,grant,paused,generation,stopped,entries,fills,used)
        confirmed = defaultdict(D)
        for lot in inventory_by_opening(entries,fills).values():
            if lot.purchased:
                confirmed[lot.asset] += lot.remaining
        return dict(wallet=subject.wallet,environment="isolated",mode="live",currency="pUSD",
                    revision=revision,generation=generation,paused=paused,stopped=stopped,
                    maximum=config["maximum"],account_usd=config["account_usd"],
                    committed=stamp(used),remaining=stamp(max(D(0),D(config["maximum"])-used)),
                    confirmed={k:stamp(v) for k,v in confirmed.items()},
                    orders=[dict(id=i,draft=key,status=status,reserve=stamp(r),approved=a)
                            for i,key,status,r,a in entries])


class Exercise(Strict):
    opening: Identifier | None = None
    subject: access.Subject
    draft: Identifier
    revision: SavedRevision
    terms_id: ObservationId
    operation: Identifier


class PositionBasis(Strict):
    acquired: access.Money
    cost: access.Money
    remaining: access.Money


class ProposedOrder(Exercise):
    position_id: Identifier
    position_before: PositionBasis | None
    basis: PriceBasis
    side: Literal["BUY","SELL"]
    exit_reason: str | None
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
    action: Literal["dispatch","reduce"]
    review: ObservationId


class Intervention(Strict):
    subject: access.Subject
    operation: Identifier
    control: SavedRevision
    action: Literal["pause","stop"]


class Outcome(ProposedOrder):
    trace: DecisionTrace
    holding: PositionBasis | None
    ioc_cancelled: bool
    cancelled_by: Identifier | None
    status: Literal["reserved","uncertain","partial","settling","closed","disputed","withheld"]
    reserve: access.Money
    fills: list[MatchedTrade]
    reason: str | None
    conflict: Identifier | None
    last_recheck: Identifier | None


class Activity(access.Subject):
    report_version: Literal[1]
    assets: ApprovedAssets
    can_cancel: bool
    can_reduce: bool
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
    engine_loaded: bool
    can_control: bool
    can_increase: bool
    can_reconcile: bool
    maximum: access.Money
    account_usd: access.Money | None
    committed: access.Money
    remaining: access.Money
    strategies: dict[Identifier, ObservationId]
    orders: list[Outcome]
    last_control: Identifier | None
    through: int


def proposal(lifetime, a):
    venue = a["venue"]
    return dict(position_id=a["position_id"],position_before=a["position_before"],
                basis=price_basis(a),opening=a.get("opening"),side=a["order"]["side"],exit_reason=a.get("exit_reason"),
                subject=a["subject"],draft=a["draft"],revision=a["revision"],terms_id=a["terms_id"],
                operation=a["order"]["id"],name=a["terms"]["name"],leader=a["terms"]["address"],
                asset=a["order"]["asset"],amount=a["reserve"],quantity=a["order"]["size"],
                limit=a["order"]["limit"],fee_ceiling=a["max_fee"],available=a["available"],
                minimum=venue["book"]["minimum"],source_ms=venue["signal"]["source_ms"],
                control=a["control"],expires_ms=min(venue["route_expires_ms"],venue["expires_ms"],
                                                     venue["restriction"]["observed_ms"]+1000*RESTRICTION_SECONDS),
                review=approval_stamp(lifetime, a))


def activity_report(db,peer,subject,revision,owner,grant,paused,generation,stopped,entries,fills,used):
    controls = db.execute("""SELECT reference FROM execution_events
        WHERE wallet=%s AND evidence->>'kind'='control' ORDER BY seq DESC LIMIT 1""",(subject.wallet,)).fetchone()
    through, = db.execute("SELECT max(seq) FROM execution_events WHERE wallet=%s",(subject.wallet,)).fetchone()
    rows = db.execute("""SELECT i.id::text, i.approved, i.status, i.reserve, e.evidence->>'reason',
        e.evidence->>'operation',COALESCE((n.evidence->>'cancelled')::boolean,false)
        FROM execution_intents i JOIN execution_events a ON a.intent=i.id AND a.evidence->>'kind'='approved'
        LEFT JOIN execution_events e ON e.intent=i.id AND e.evidence->>'kind'='withheld'
        LEFT JOIN execution_events n ON n.intent=i.id AND n.evidence->>'kind'='native'
        WHERE i.wallet=%s ORDER BY a.seq DESC""",(subject.wallet,)).fetchall()
    latest = {(intent, event["kind"]): event for intent, event in db.execute("""
        SELECT DISTINCT ON (e.intent,evidence->>'kind') e.intent::text,evidence - 'reported'
        FROM execution_events e WHERE wallet=%s AND evidence->>'kind' IN ('reconcile','conflict')
        ORDER BY e.intent,evidence->>'kind',seq DESC""",(subject.wallet,))}
    reports = traces(db,subject.wallet,rows,fills)
    results = []
    lots = inventory_by_opening(entries,fills)
    for identity,a,status,r,reason,cancelled_by,ioc_cancelled in rows:
        if status=="withheld":
            verify_ownership(a,identity,subject,owner,grant)
        held = latest.get((identity, "conflict")) if status == "disputed" else None
        if status == "disputed":
            require(held and held["reference"] and held["reason"], "Missing conflict evidence")
        results.append(dict(proposal(subject.lifetime, a),status=status,reserve=stamp(r),trace=reports[identity],
                       holding=lots[identity].basis() if identity in lots and lots[identity].purchased
                               and not lots[identity].pending else None,
                       ioc_cancelled=ioc_cancelled,cancelled_by=cancelled_by,
                       conflict=held and held["reference"],reason=held["reason"] if held else reason,
                       last_recheck=latest.get((identity, "reconcile"), {}).get("operation"),
                       fills=list(fills.get(identity, {}).values())))
    require(len(entries)==sum(r["status"]!="withheld" for r in results), "Missing intent receipt")
    control = peer.controls(subject)
    owns = peer.owns(grant)
    reconcile = owns and "reconcile" in grant.actions
    return Activity(**subject.model_dump(),report_version=1,environment="isolated",mode="live",currency="pUSD",
                    engine_loaded=matcher() is not None,can_control=control,can_reconcile=reconcile,
                    can_increase=reconcile and control and "increase" in grant.actions,
                    can_cancel=owns and control and not stopped and generation==grant.generation==peer.generation
                               and "cancel" in grant.actions,can_reduce=reconcile and "reduce" in grant.actions,
                    host_target=grant.reference if grant.host_intervention else None,
                    progress=progress(db,subject.wallet,entries,fills),
                    writer=not stopped and generation==grant.generation==peer.generation,
                    control=revision,generation=generation,paused=paused,stopped=stopped,maximum=grant.maximum,
                    account_usd=grant.account_usd,
                    committed=stamp(used),remaining=stamp(max(D(0),D(grant.maximum)-used)),
                    strategies=grant.strategies,assets=grant.assets,
                    orders=results,last_control=controls[0] if controls else None,through=through)


def preview(peer,request):
    require_nontrading()
    require(matcher() is not None, "Execution engine unavailable")
    subject = request.subject
    venue = opportunity(peer,request)
    private = facts(peer,subject)
    with connect() as db:
        try:
            a = calculate(db,peer,subject,request.draft,venue,private,identity=request.operation,opening=request.opening)
        except DeferredSale as deferred:
            # This verified leader observation changes the next fractional target. Preserve it
            # without creating an intent, granting authority, or retrying a refused sale.
            _,owner,grant = authorized_position(db,peer,subject)
            _,opened = original(db,subject,request.opening,authorization=(owner,grant))
            require((request.terms_id,request.revision)==(opened["terms_id"],opened["revision"]),"Saved strategy changed")
            check_private(peer,subject,private)
            reason = str(deferred)
            record(db,subject.wallet,"leader-sale:"+str(uuid4()),
                   dict(kind="leader_sale",signal=venue.signal.model_dump(exclude_unset=True),reason=reason),
                   request.opening)
        else:
            require((request.terms_id,request.revision)==(a["terms_id"],a["revision"]),"Saved strategy changed")
            return ProposedOrder(**proposal(subject.lifetime, a))
    raise Withheld(reason)


def exercise(peer,request):
    subject = request.subject
    if isinstance(request,Approval):
        venue = opportunity(peer,request)
        intent = reserve(peer,subject,request.draft,venue,review=request)
        try:
            dispatch(peer,subject,intent)
        except (Withheld,WorkspaceError) as error:
            # The reservation committed. A later denial cannot prove no effect.
            raise WorkspaceError(Failure.UNCERTAIN, "Check the original order.") from error
    elif isinstance(request,Cancel):
        cancel(peer,request)
    elif isinstance(request,Intervention):
        control(peer,subject,request.operation,request.control,request.action)
    else:
        reconcile(peer,subject,request.intent,operation=request.operation)
    try:
        return inspect(peer,subject,activity=True)
    except (Withheld,WorkspaceError) as error:
        raise WorkspaceError(Failure.UNCERTAIN, "Check the original request.") from error
