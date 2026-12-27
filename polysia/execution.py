"""Isolated Live qualification, including a network-disabled provider IOC exercise.

There is no signer, remote execution transport, permission upgrade or funded entry point.
The trusted peer provides synthetic observations, a distinct test mandate and an
independent account and order readback. A browser cannot create any of these.
"""
from collections import defaultdict
from dataclasses import dataclass
from decimal import Decimal as D
from operator import is_none
from time import time_ns
from typing import Annotated, Literal
from uuid import UUID, uuid4

from psycopg.types.json import Jsonb
from pydantic import Field, TypeAdapter

from polysia import account_access as access, pricing, strategy_policy as policy
from polysia.draft_records import reviewed_draft
from polysia.errors import Failure, WorkspaceError
from polysia import shadow_match_worker
from polysia.errors import EngineUnavailable
from polysia.foundation import connect, database_instance, installed_release, validate_mode
from polysia.lifetime import instance_stamp
from polysia.execution_evidence import RouteCheck, dispatch_deadline, valid_dispatch
from polysia.execution_report import (
    DecisionTrace, ExecutionProgress, PriceBasis, ShadowReference, price_basis, progress, traces,
)
from polysia.pricing import open_cost
from polysia.public_identity import outcome_key, condition_key, compatible_outcome, market_facts, same_condition, token_id
from polysia.public_http import RESTRICTION_SECONDS
from polysia.strategy_terms import terms_id
from polysia.strategy_models import DraftInput
from polysia.value_types import Address, Asset, Identifier, Name, ObservationId, SavedRevision, Strict
from polysia.shadow_evidence import SourceClock, SourceTrade, TwoSidedBook


class Withheld(ValueError):
    """No new isolated dispatch is permitted."""


def require(value, reason):
    if not value:
        raise Withheld(reason)


ApprovedAssets = Annotated[list[Asset], Field(min_length=1, max_length=64)]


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
    account_usd: access.Money | None = None
    fees: access.Money
    turnover: access.Money
    loss: access.Money
    strategies: dict[Identifier, ObservationId]
    assets: ApprovedAssets
    actions: list[Literal["increase","cancel","reduce","reconcile"]]


class Venue(Strict):
    shadow: ShadowReference | None = None
    environment: Literal["isolated"]
    route: Identifier
    generation: int
    restriction: RouteCheck
    route_expires_ms: int
    status: Literal["open","closed","cancel_only","post_only","unknown","suspended"]
    book: TwoSidedBook
    signal: SourceTrade | SourceClock
    fee_rate: access.Money | None
    cash_min: access.Money
    earliest_ms: int
    latest_ms: int
    expires_ms: int
    quantity_bound: bool


def stamp(value):
    return format(value,"f")


VenueHash = Annotated[str, Field(pattern="^0x[0-9a-f]{64}$")]


class PostedDebit(Strict):
    venue_order: Identifier | VenueHash
    trade: str
    amount: access.Money


class CashSnapshot(Strict):
    """Receiver-local version covers cash, all orders, positions and postings together."""
    subject: access.Subject
    revision: int
    complete: bool
    debited: Annotated[list[PostedDebit],Field(max_length=8192)]


def facts(peer, subject, *, corroboration=None):
    """The peer publishes immutable local versions. Only the reads can perform I/O."""
    before = CashSnapshot.model_validate(peer.account_snapshot(subject))
    require(before.complete and before.subject==subject, "Account coverage unavailable")
    opened = {}
    funds = access.read(peer,subject,"funds",identified=opened)
    positions = access.read(peer,subject,"positions")
    require(funds.coverage == positions.coverage == "complete" and funds.available is not None,
            "Incomplete funds, orders or positions")
    if corroboration is not None:
        def obligations(rows):
            return sorted((o.order_id, o.asset, o.side, D(o.original), D(o.matched), D(o.price))
                          for o in rows)
        require(access.collateral_verified(corroboration)
                and corroboration.orders is not None and fresh_provider_cash(corroboration, subject)
                and D(corroboration.source.cash)==D(funds.source.cash)
                and D(corroboration.source.reserved)==D(funds.source.reserved)
                and obligations(corroboration.orders)==obligations(funds.orders),
                "Provider and receiver commitments differ")
    require(peer.permitted(), "Account scope changed")
    return funds,positions,opened,before


def fresh_provider_cash(funds, subject):
    return (funds.section=="funds" and access.fresh(funds.observed)
            and all(getattr(funds,k)==v for k,v in subject.model_dump().items()))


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
        local = fills.get(identity, {}).values()
        if not local:
            continue
        venue = next(iter(local))["venue_order"]
        for fill in local:
            debit = posted.pop((venue,fill["trade"]),None)
            if debit is not None:
                require(a["order"]["side"]=="BUY" and fill["kind"]!="void" and D(fill["cost"])==debit,
                        "Conflicting posted debit")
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
    require(row is not None and row[0]==subject.lifetime==database_instance(db) and row[1]==peer.actor,
            "Unknown or restored execution account")
    return row[2:]


def authorized_position(db,peer,subject,*,lock=False):
    """Read the current permission after waiting. A replacement read grant cannot inherit the mandate."""
    if lock:
        intervention_lock(db)
    state = position(db,peer,subject,lock=lock)
    owner = authority(db,peer,subject)
    grant = Mandate.model_validate(state[1])
    require((grant.wallet,grant.session,grant.signer)==(owner.wallet,owner.session,owner.signer)
            and owner.operation and db.execute("""SELECT evidence->>'grant_revision' FROM execution_events
                WHERE wallet=%s AND reference=%s AND evidence->>'kind'='provision'""",
                (owner.wallet,grant.reference)).fetchone()==(owner.operation,), "Different account or grant")
    return state,owner,grant


def verify_ownership(a,identity,subject,owner,grant):
    """The original access revision stays part of the approval, even across a pause."""
    recorded = access.Subject.model_validate(a["subject"])
    require(recorded.model_copy(update={"revision":subject.revision})==subject
            and 0<recorded.revision<=subject.revision and a["wallet"]==subject.wallet
            and a["grant_revision"]==owner.operation and a["mandate"]==grant.reference
            and a["order"]["id"]==identity and a["order"]["asset"] in grant.assets,
            "Different account or grant")
    if isinstance(grant,ImmediateMandate):
        require(a.get("environment")=="provider" and a.get("run")==grant.run
                and a["generation"]==grant.generation, "Different account or grant")
        if a["origin"]=="manual":
            require(grant.manual and "draft" not in a, "Different account or grant")
            return
        require(a["origin"]=="copy", "Different account or grant")
    require(a["terms"]["id"]==a["draft"] and a["terms"]["revision"]==a["revision"]
            and terms_id(a["terms"])==a["terms_id"]==grant.strategies.get(a["draft"]),
            "Different account or grant")


def record(db, wallet, reference, evidence, intent=None):
    db.execute("""INSERT INTO execution_events(wallet,intent,reference,evidence) VALUES (%s,%s,%s,%s)""",
               (wallet,intent,reference,Jsonb(evidence)))


def replaceable_permission(db, peer, subject, row, maximum, mandate, run, next_generation, fees, entries):
    """Only a quiescent, owner-paused or expired run can retire. The wallet ledger stays cumulative."""
    revision, policy_data, paused, generation, stopped = position(db,peer,subject,lock=True)
    if stopped or policy_data.get("environment")!="provider":
        return None
    prior = ImmediateMandate.model_validate(policy_data)
    if (not paused and time_ns()//1_000_000 < prior.expires_ms
            or prior.session!=row.session or prior.signer!=row.signer or prior.wallet!=row.wallet
            or generation!=prior.generation or next_generation<=generation
            or run==prior.run or mandate==prior.reference
            or D(maximum)>D(prior.maximum)):
        return None
    history, fills = usage(db,row.wallet)
    if history:
        if (len(history)>=entries or entries>prior.entries or D(fees)>D(prior.fees)
                or any(state!="closed" or reserve or a["grant_revision"]!=row.operation
                       or a.get("environment")!="provider" for _,_,state,reserve,a in history)
                or turnover(history,fills)>=D(maximum)
                or sum(D(a["max_fee"]) for *_,a in history)>D(fees)):
            return None
    # A member or host hold must not be bypassed by granting a different run.
    events = db.execute("""SELECT reference,evidence FROM execution_events WHERE wallet=%s AND intent IS NULL
                        ORDER BY seq""",(row.wallet,)).fetchall()
    original = None
    for reference, event in events:
        if event["kind"]=="provision":
            if (not event.get("allocation") or event["grant_revision"]!=row.operation
                    or reference==mandate
                    or event["allocation"]["review"]["controlled"]["run"]==run):
                return None
            original = reference
        elif event["kind"] in ("refused","copy_skip"):
            continue
        elif (event["kind"]!="control" or event["request"]["action"]!="pause"
                or event["operator"]!=peer.actor):
            return None
    if original==prior.reference:
        return dict(mandate=prior.reference,revision=revision)
    return None


def provision(peer,subject,*,verify=None,replaces=None):
    validate_mode()
    supplied = peer.mandate(subject)
    # A peer may return a previously validated model with a mutated asset list.
    if isinstance(supplied, ImmediateMandate):
        grant = ImmediateMandate.model_validate(supplied.model_dump())
        require(peer.ready_for_dispatch(subject, grant, installed_release()), "Writer qualification required")
    else:
        grant = Mandate.model_validate(supplied.model_dump() if isinstance(supplied, Mandate) else supplied)
    require(all(map(token_id, grant.assets)), "Invalid asset in isolated mandate")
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
        effective = policy.account_ceiling(terms, D(grant.account_usd) if grant.account_usd is not None else None)
        if effective is not None:
            grant = grant.model_copy(update={"account_usd":stamp(effective)})
        if isinstance(grant, ImmediateMandate):
            frozen = {draft["id"]:draft for draft in terms}
            immediate_terms(db, grant, frozen=frozen)
            require(not grant.monitor or verify and grant.strategies, "Missing monitored allocation")
        if replaces:
            require(verify and isinstance(grant,ImmediateMandate), "New approval required")
            require(replaceable_permission(db,peer,subject,row,grant.maximum,grant.reference,
                                      grant.run,grant.generation,grant.fees,grant.entries)==replaces,
                    "Previous authority or exposure changed")
            revision, previous, _, _, _ = position(db,peer,subject)
            if previous.get("account_usd") is not None:
                require(grant.account_usd is not None and D(grant.account_usd)<=D(previous["account_usd"])
                        or D(grant.maximum)<=D(previous["account_usd"]), "Retain the account ceiling")
            receipt = verify(db, row, grant)
            db.execute("""UPDATE execution_accounts SET revision=revision+1, policy=%s, paused=false,
                       generation=%s WHERE wallet=%s""",(Jsonb(grant.model_dump()),grant.generation,row.wallet))
            record(db,row.wallet,grant.reference,dict(kind="provision",revision=revision+1,
                   grant_revision=row.operation, maximum=grant.maximum,account_usd=grant.account_usd,
                   terms=frozen,allocation=receipt,previous=previous))
            return
        # Provider and chain are fixed. A new session cannot reset this wallet.
        receipt = verify(db, row, grant) if verify else None
        created = db.execute("""INSERT INTO execution_accounts
            VALUES (%s,%s,%s,1,%s,false,%s,false) ON CONFLICT(wallet) DO NOTHING""",
            (row.wallet,subject.lifetime,peer.actor,Jsonb(grant.model_dump()),grant.generation))
        if created.rowcount:
            evidence = dict(kind="provision",revision=1,grant_revision=row.operation,
                            maximum=grant.maximum,account_usd=grant.account_usd)
            if isinstance(grant, ImmediateMandate):
                evidence["terms"] = frozen
            if verify:
                evidence["allocation"] = receipt
            record(db,row.wallet,grant.reference,evidence)
        elif isinstance(grant, ImmediateMandate):
            # Confirmations must match the committed review even if two distinct
            # proposals happen to produce identical policy fields.
            require(not verify and position(db,peer,subject)[1] == grant.model_dump(),
                    "Resolve the existing allowance first")
        else:
            require(authorized_position(db,peer,subject)[2]==grant, "Resolve the existing allowance first")


def draft_terms(db, key):
    row = reviewed_draft(db, key)
    require(row, "Missing reviewed strategy")
    digest = row.pop("terms_id")
    draft = DraftInput.model_validate({k: v for k, v in row.items() if v is not None}).model_dump(exclude_unset=True)
    require(terms_id(draft) == digest, "Reviewed terms changed")
    return draft, digest


def usage(db,wallet):
    rows = db.execute("""SELECT id::text, draft::text, status, reserve, approved FROM execution_intents
                         WHERE wallet=%s AND status<>'withheld' ORDER BY id""",(wallet,)).fetchall()
    return rows, postings(db, wallet)


def postings(db, wallet, intent=None):
    """Last posting wins within the original intent and trade, in journal order."""
    query = """SELECT intent::text,reference,evidence,
                    (SELECT i.approved->>'environment' FROM execution_intents i WHERE i.id=e.intent)
               FROM execution_events e
               WHERE wallet=%s AND intent IS NOT NULL AND evidence->>'kind' IN ('fill','settled','void')"""
    params = (wallet,)
    if intent is not None:
        query += " AND intent=%s"
        params = (wallet, intent)
    fills = defaultdict(dict)
    for key, reference, event, environment in db.execute(query + " ORDER BY seq", params):
        require(reference == posting_reference(event,provider=environment=="provider"), "Invalid posting reference")
        fills[key][event["trade"]] = event
    return fills


def commitment(intent,reserve,fills):
    return reserve + sum((D(f["cost"]) for f in fills.get(intent, {}).values()
                          if f["kind"] != "void" and f["side"] == "BUY"), D(0))


def uncommitted_cash(private, entries, fills):
    """Debit headroom. Wallet orders and posted debits already reduce the external cash."""
    used = sum((commitment(i,r,fills) for i,_,_,r,_ in entries),D(0))
    included = reflected(private,entries,fills)
    require(0 <= included <= used, "Unreconciled account postings")
    return used, included, D(private[0].available) - (used - included)


@dataclass(frozen=True)
class Headroom:
    """One wallet decision for presentation, review and final admission."""
    available: D
    unposted: D
    debit: D
    fee: D
    remaining: int
    sale: D

    def check(self, sale, amount, fee):
        require(self.remaining>0, "Unresolved or exhausted wallet allowance")
        require(fee<=self.fee, "Fee allowance")
        if sale:
            require(amount<=self.sale, "Reduction would exceed approved turnover")
        else:
            require(amount<=self.available, "Insufficient verified spendable cash or instruction ceiling")
            require(amount<=self.debit, "Intersecting account limit")


def headroom(grant, entries, fills, *, used, available, unposted):
    """A closed BUY still counts toward cumulative spend. A sale never refills its mandate."""
    remaining = grant.entries-len(entries)
    turnover_left = D(grant.turnover)-turnover(entries,fills)
    single = min(D(grant.per_order),turnover_left)
    cap = min(D(grant.maximum),D(grant.loss))
    if grant.account_usd is not None:
        cap = min(cap,D(grant.account_usd))
    fees = D(grant.fees)-sum((D(a["max_fee"]) for *_,a in entries),D(0))
    require(remaining>=0 and min(available,unposted,fees)>=0,"Unreconciled wallet capacity")
    return Headroom(available,unposted,max(D(0),min(available,single,cap-used)) if remaining else D(0),
                    fees,remaining,max(D(0),single))


def wallet_headroom(private, grant, entries, fills):
    used, included, available = uncommitted_cash(private,entries,fills)
    return headroom(grant,entries,fills,used=used,available=available,unposted=used-included)


@dataclass
class Holding:
    """One reviewed position. Only additions before its first reduction share this basis."""
    approval: dict
    purchased: D = D(0)
    cost: D = D(0)
    sold: D = D(0)
    committed: D = D(0)
    pending: bool = False
    reducing: bool = False
    last_source: int = 0

    def basis(self):
        return dict(acquired=stamp(self.purchased),cost=stamp(self.cost),remaining=stamp(self.remaining))

    @property
    def remaining(self):
        return self.purchased-self.sold

    @property
    def asset(self):
        return self.approval["order"]["asset"]

    @property
    def exposure(self):
        if self.pending or not self.sold:
            return self.committed
        return open_cost(dict(acquired_shares=self.purchased,shares=self.remaining,cost_basis_usd=self.cost))


def inventory_by_opening(entries,fills):
    """Fold verified postings once. Closed lots remain attributable without claiming new inventory."""
    require(all(a.get("position_id") and a.get("draft")==draft and a["order"].get("id")==key
                and a["subject"]["wallet"]==a["wallet"] and outcome_key(a["venue"]["signal"])
                and a["order"]["asset"]==a["venue"]["signal"]["asset"]
                and same_condition(a["venue"]["signal"]["condition"],a["condition"])
                for key,draft,_,_,a in entries),"Missing or conflicting inventory evidence")
    lots = {key:Holding(a) for key,_,_,_,a in entries if a["position_id"]==key}
    for key,_,status,reserve,a in entries:
        lot = lots.get(a["position_id"])
        sale = a["order"]["side"]=="SELL"
        require(lot and lot.approval["order"]["side"]=="BUY" and lot.asset==a["order"]["asset"]
                and all(a[k]==lot.approval[k] for k in ("grant_revision","mandate","draft","revision","terms_id","condition"))
                and lot.approval["subject"]["revision"]<=a["subject"]["revision"]
                and dict(lot.approval["subject"],revision=a["subject"]["revision"])==a["subject"]
                and outcome_key(a["venue"]["signal"])==outcome_key(lot.approval["venue"]["signal"])
                and ((a.get("opening")==a["position_id"]) if sale else not a.get("opening")),
                "Ambiguous inventory ownership")
        lot.pending |= status!="closed"
        lot.reducing |= sale
        if not sale:
            signal = a["venue"]["signal"]
            lot.last_source = max(lot.last_source,signal.get("source_until_ms",signal["source_ms"]))
            lot.committed += reserve
        for fill in fills.get(key, {}).values():
            if fill["kind"] == "void":
                continue
            if not sale:
                lot.committed += D(fill["cost"])
            if fill["kind"]!="settled":
                lot.pending = True
            elif sale:
                lot.sold += D(fill["quantity"])
            else:
                lot.purchased += D(fill["quantity"])
                lot.cost += D(fill["cost"])
    require(all(lot.remaining>=0 for lot in lots.values()),"Negative attributed inventory")
    return lots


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


class DeferredSale(Withheld):
    """Verified source change without an executable order. No reservation or future authority."""


def claim_source(claims, event, others):
    """Outcome ownership spans the wallet. Source claims belong to one draft."""
    require(compatible_outcome(event, ((a["order"]["asset"], a["venue"]["signal"])
                                       for *_, a in others)), "Ambiguous outcome identity or conflicting market identity")
    keys = policy.action_keys(event)
    require(claims.isdisjoint(keys), "Source fill already claimed")
    claims.update(keys)


class SaleHistory:
    """One opening's contiguous source reductions, including deferred observations."""

    def __init__(self):
        self.last = self.initial = self.remaining = None

    def add(self, event, acquired):
        require(event.get("contiguous") and event.get("before_shares")
                and (self.last is None or self.last < event["source_ms"]), "Unknown or discontinuous leader inventory")
        before = D(event["before_shares"])
        try:
            sold = policy.source_terms(event)[0]
            # Consecutive fractions telescope. Preserve the exact opening and
            # residual quantities, then round the cumulative target only once.
            prior = [] if self.initial is None else [(self.initial - self.remaining, self.initial)]
            target = policy.reduction_target(acquired, [*prior, (sold, before)], pricing.CENT)
        except ValueError as exc:
            raise Withheld(str(exc)) from exc
        self.initial = self.initial or before
        self.remaining = before - sold
        self.last = event.get("source_until_ms", event["source_ms"])
        return target


def retained_reduction(approval):
    """Withholding releases the order, never an observed fraction or protection."""
    return bool(approval.get("opening") and (
        approval["protective"] or approval["terms"].get("rules", {}).get("fraction_sold")))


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


def reduction_lot(lots, opening, draft_id, event):
    """A deferred observation and an order both need settled inventory now."""
    lot = lots.get(opening)
    require(lot and lot.asset==event["asset"] and lot.approval["draft"]==draft_id,"No attributed opening")
    require(not any(item.pending for item in lots.values() if item.asset==lot.asset),
            "Reconcile every outstanding order on this position")
    require(lot.remaining>0,"No remaining attributed inventory")
    opened = lot.approval
    original = opened["venue"]["signal"]
    sale = event["side"]=="SELL"
    require((sale or event["side"]=="TICK" and not any(k in event for k in ("price","shares","payout")))
            and not event.get("unsupported") and not event.get("book_issue")
            and event["source_ms"]<=event["received_ms"] and event["leader"]==original["leader"]
            and outcome_key(event)==outcome_key(original)
            and event["source_ms"]>lot.last_source,"Unverified exit source")
    if sale:
        try:
            policy.source_terms(event)
        except ValueError as exc:
            raise Withheld(str(exc)) from exc
    return lot


def reduction_cost(lot, event, book, venue, prior_trigger, target, prior=None):
    """Apply the same execution floor, minimums and proportional target at each admission."""
    require(venue.latest_ms-event["source_ms"]<=pricing.MAX_DELAY_MS,"Unverified exit source")
    draft = lot.approval["terms"]
    rules = draft.get("rules",{})
    bid = D(book["bid"])
    if prior_trigger:
        trigger, trigger_bid = prior_trigger
    else:
        trigger = policy.trigger(rules,lot.cost,lot.purchased,bid)
        trigger_bid = book["bid"] if trigger else None
    copied = event["side"]=="SELL" and draft["policy"]==policy.EXIT_ON_LATER_SALE
    require(trigger or copied,"No authorized reduction trigger")
    size = lot.remaining
    if not trigger and rules.get("fraction_sold"):
        size = min(size, target() - lot.sold)
    limit,issue = pricing.executable_price(dict(event,side="SELL",received_ms=venue.latest_ms),book,
                                           one_sided=True,rules=rules,trigger_bid=trigger_bid,copied=copied)
    if not trigger and rules.get("fraction_sold") and (issue or size<D(book["minimum"])
            or bid<limit or size*limit<D(venue.cash_min)):
        raise DeferredSale(issue or "Price, precision or minimum leaves an unsold remainder")
    require(not issue,str(issue))
    if prior:
        limit = max(limit,D(prior["order"]["limit"]))
    require(bid>=limit and size>=D(book["minimum"]) and size*limit>=D(venue.cash_min)
            and size==size.quantize(pricing.CENT),"Price, precision or minimum leaves an unsold remainder")
    size = size.quantize(pricing.CENT)
    charge = maximum_fee(size, limit, D(venue.fee_rate), True)
    return size, limit, charge, trigger, trigger_bid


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


def turnover(entries,fills):
    total = D(0)
    for i,_,state,r,a in entries:
        if a["order"]["side"]=="BUY":
            total += commitment(i,r,fills)
        elif state!="closed":
            total += D(a["order"]["size"])
        else:
            total += sum(D(f["quantity"])*D(f["price"]) for f in fills.get(i, {}).values() if f["kind"]!="void")
    return total


def matcher():
    """Only the isolated order path needs the native engine. Recovery remains independent."""
    try:
        shadow_match_worker.capability()
        return shadow_match_worker.exercise
    except EngineUnavailable:
        return None


def check_matching(approved):
    require(approved["order"]["book_model"] == "L2_MBP" and
            approved.get("matching") == shadow_match_worker.binding(dict(mode="live", book_model="L2_MBP")),
            "Execution engine unavailable or incompatible")
    match = matcher()
    require(match is not None, "Execution engine unavailable")
    return match


def check_action(grant, opening, paused, stopped):
    require(not stopped and ("reduce" in grant.actions if opening else not paused and "increase" in grant.actions),
            "Action paused or not authorized")
    require("reconcile" in grant.actions, "Reconciliation permission required before dispatch")


def check_order_permission(peer, subject, grant, opening, paused, stopped):
    check_action(grant, opening, paused, stopped)
    if not opening:
        require(peer.controls(subject), "Intervention permission required before new exposure")


def reduction_control(db, wallet, revision, prior):
    """Keep the original review only across an uninterrupted series of entry pauses."""
    if not prior or prior["control"]==revision:
        return revision
    before = prior["control"]
    require(prior.get("opening") and prior["order"]["side"]=="SELL" and before<revision,
            "Changed reduction control")
    changes = db.execute("""SELECT evidence FROM execution_events
        WHERE wallet=%s AND evidence->>'kind'='control' AND (evidence->>'revision')::int>%s
        ORDER BY seq""",(wallet,before)).fetchall()
    require(len(changes)==revision-before and all(
        e.get("entry_only") is True and e["request"]["action"]=="pause"
        and e["request"]["revision"]==n and e["revision"]==n+1
        and e["request"]["session"]==prior["subject"]["session"]
        and e["paused"] and not e["stopped"] and prior["order"]["id"] not in e["withheld"]
        for n,(e,) in enumerate(changes,before)), "Reduction control changed")
    return before


def opportunity(peer,request):
    # Check before asking the peer, then repeat against the locked financial state in calculate.
    subject = request.subject
    with connect() as db:
        (_,_,paused,generation,stopped),_,grant = authorized_position(db,peer,subject)
        check_order_permission(peer,subject,grant,request.opening,paused,stopped)
        require(peer.owns(grant) and generation==grant.generation==peer.generation
                and grant.strategies.get(request.draft)==request.terms_id, "Saved strategy or mandate changed")
    return Venue.model_validate(peer.opportunity(subject,request.draft))


def check_venue(grant, venue):
    require(venue.generation == grant.generation, "Expired permission or writer")
    check = venue.restriction
    require(venue.route==grant.route==check.route and check.subject=="executor_egress" and not check.blocked
            and 0<check.observed_ms<=venue.earliest_ms and venue.status=="open",
            "Executor route unverified or market unavailable")
    require(venue.quantity_bound, "Venue does not enforce the quantity bound")
    require(venue.fee_rate is not None and D(venue.fee_rate)<=1,"Verified taker fee required")
    require(0 < venue.earliest_ms <= venue.latest_ms < min(venue.expires_ms,venue.route_expires_ms,grant.expires_ms,
                                                       check.observed_ms+1000*RESTRICTION_SECONDS),
            "Evidence expired or dispatch time uncertain")
    event = venue.signal.model_dump(exclude_unset=True)
    book = venue.book.model_dump(exclude_unset=True)
    asset = event["asset"]
    require(asset in grant.assets and token_id(asset) and condition_key(event.get("condition"))
            and event.get("outcome_index") in (0,1), "Strategy or source identity changed")
    require(event["received_ms"]<=venue.earliest_ms and book["received_ms"]<=venue.earliest_ms
            and 0<=venue.latest_ms-book["source_ms"]<=pricing.MAX_DELAY_MS, "Book clock or signal unavailable")
    return event, book


def check_dispatch(expected, earliest, at, check):
    require(valid_dispatch(expected, earliest, at, check),
            "Invalid dispatch evidence: approved route expired or moved backwards")


def maximum_fee(size, limit, rate, sale):
    # A symmetric fee can peak at 0.50 even on a price improvement.
    peak = D("0.5") if sale else min(limit, D("0.5"))
    return (size * peak * (1-peak) * rate).quantize(pricing.MICRO, rounding="ROUND_CEILING")


def check_limits(grant, sale, amount, charge, *, used, traded, fees):
    if sale:
        require(amount <= D(grant.per_order) and traded + amount <= D(grant.turnover),
                "Reduction would exceed approved turnover")
    else:
        require(amount <= D(grant.per_order) and used + amount <= min(D(grant.maximum), D(grant.loss))
                and traded + amount <= D(grant.turnover), "Intersecting account limit")
    require(fees + charge <= D(grant.fees), "Fee allowance")


def entry_cost(grant, draft, venue, others, fills, lots, uncommitted, used, prior=None, *,
               closed_turnover=D(0), closed_fees=D(0)):
    """Price the original commitment against spend and open exposure at this decision."""
    draft_id = draft["id"]
    event = venue.signal.model_dump(exclude_unset=True)
    book = venue.book.model_dump(exclude_unset=True)
    asset = event["asset"]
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
    require(not any(s in ("uncertain","disputed") for _,_,s,_,_ in others),"Unresolved spending capacity")
    require(sum(a["order"]["side"]=="BUY" for *_,a in others)<grant.entries,"Account entry allowance consumed")
    exposure = [(lot.approval["condition"],lot.asset,lot.exposure) for lot in lots.values()]
    run = [r for r in others if r[1]==draft_id and r[-1]["order"]["side"]=="BUY"]
    spent = sum((commitment(i,reserve,fills) for i,_,_,reserve,_ in run),D(0))
    require(rules.get("repeat") or not any(a["order"]["asset"]==asset for *_,a in run),
            "First entry already consumed")
    cap = D(draft["entry_usd"])
    remaining = min(uncommitted,D(draft["budget_usd"])-spent)
    rate = D(venue.fee_rate)*(1-limit)
    size, debit, issue = pricing.entry_target(draft.get("sizing"),cap,limit,D(book["minimum"]),
        event["shares"],remaining,rate=rate,cash_min=D(venue.cash_min))
    require(not issue, issue)
    charge = maximum_fee(size, limit, D(venue.fee_rate), False)
    check_limits(grant, False, debit, charge, used=used, traded=closed_turnover + turnover(others, fills),
                 fees=closed_fees + sum(D(row[-1]["max_fee"]) for row in others))
    if grant.account_usd is not None:
        rules = dict(rules,account_usd=grant.account_usd)
    issue = policy.capacity_issue(rules,event["condition"],asset,debit,len(run),exposure,spent=spent)
    issue = issue or policy.protection_issue(rules,debit,size,D(book["tick"]))
    require(not issue,issue)
    window, _ = policy.entry_window(rules, event, venue.earliest_ms, venue.latest_ms)
    return size, limit, debit, charge, window


def entry_opening(lots, asset, draft, digest, retained):
    """A later purchase cannot enlarge the basis of an observed reduction."""
    active = [(key,lot) for key,lot in lots.items() if lot.asset==asset and lot.approval["draft"]==draft["id"]
              and (lot.remaining or lot.pending)]
    require(len(active)<=1,"Ambiguous active inventory")
    if not active:
        return None, None
    key,lot = active[0]
    require(not lot.pending and not lot.reducing and lot.approval["terms_id"]==digest
            and lot.approval["revision"]==draft["revision"] and key not in retained,
            "Reconcile prior reductions or uncertain inventory before adding")
    return key, lot.basis()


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


class ImmediateMandate(Mandate):
    """Separate permission for spend-limited buys, never derived from account read access."""
    environment: Literal["provider"]
    revision: Annotated[str, Field(pattern="^[0-9a-f]{40}$")]
    run: Identifier
    manual: bool
    activation_ms: int
    weights: dict[Identifier, access.Money]
    monitor: Identifier | None = Field(default=None, exclude_if=is_none)
    groups: dict[Identifier,Identifier] | None = Field(default=None, exclude_if=is_none)

    def strategy_run(self, draft):
        if not self.groups:
            return self.run
        group = self.groups[draft]
        digest = instance_stamp(self.run,"strategy-run-v1",self.reference,group)
        return str(UUID(digest[:32],version=4))


class ManualBuy(Strict):
    id: Identifier
    wallet: Address
    asset: Asset
    limit: access.Money
    nominal: access.Money
    maximum: access.Money


class CopyBuy(Strict):
    draft: Identifier
    signal: SourceTrade | SourceClock


class ImmediateQuote(Strict):
    environment: Literal["provider"]
    route: Identifier
    generation: int
    restriction: RouteCheck
    route_expires_ms: int
    expires_ms: int
    earliest_ms: int
    latest_ms: int
    status: Literal["open"]
    book: TwoSidedBook
    fee_rate: access.Money
    cash_min: access.Money
    condition: str
    asset: Asset
    outcome_index: Literal[0, 1]
    protocol: Literal["v2"]
    neg_risk: bool
    quantity_bound: Literal[False]


class ReviewTime(Strict):
    earliest_ms: int
    latest_ms: int
    observed_ms: int

    @classmethod
    def from_venue(cls, venue):
        return cls(earliest_ms=venue["earliest_ms"], latest_ms=venue["latest_ms"],
                   observed_ms=venue["restriction"]["observed_ms"])

    def at(self, venue):
        return dict(venue, earliest_ms=self.earliest_ms, latest_ms=self.latest_ms,
                    restriction=dict(venue["restriction"], observed_ms=self.observed_ms))


def reviewed_stamp(lifetime, approval, clock):
    """Reconstruct the original preview. Only verified observation times may advance."""
    current = approval["venue"]
    reviewed = clock.at(current)
    check_dispatch(reviewed, current["earliest_ms"], current["latest_ms"],
                   RouteCheck.model_validate(current["restriction"]))
    require(dispatch_deadline(current) <= dispatch_deadline(reviewed), "Review cannot extend a deadline")
    return approval_stamp(lifetime, dict(approval, venue=reviewed))


def copy_allocation(db, *, strategies, wallet, signer, maximum, weights, frozen=None, reductions=False):
    """Apply identical saved terms and rounding to planning and order admission."""
    terms = {}
    for key, digest in sorted(strategies.items()):
        if frozen is None:
            draft, current = draft_terms(db, key)
        else:
            draft = frozen[key]
            current = terms_id(draft)
        require(current == digest, "Saved strategy changed")
        require(draft["address"] not in (signer, wallet), "Cannot follow your own account")
        require(reductions or draft["policy"] == policy.HOLD_TO_RESOLUTION and not policy.protective(draft.get("rules", {})),
                "Exits require a qualified reduction route")
        require(not draft.get("sizing") or draft["sizing"]["mode"] == "fixed",
                "This copy size requires a hard quantity bound")
        terms[key] = draft
    shares = policy.weighted_budgets(maximum, {k:dict(leader=r["address"]) for k,r in terms.items()}, weights)
    require(all(0 < shares[k] <= D(r["budget_usd"]) for k,r in terms.items()), "Invalid member allocation")
    return terms, shares


def verified_terms(grant, frozen, receipts):
    require(isinstance(frozen,dict) and set(frozen)==set(grant.strategies), "Missing approved member")
    for key,raw in frozen.items():
        draft = DraftInput.model_validate(raw)
        require(draft.id==key and terms_id(raw)==grant.strategies[key]==receipts.get((key,draft.revision)),
                "Unverified member revision")
    ceiling = policy.account_ceiling(frozen.values())
    require(ceiling is None or grant.account_usd is not None and D(grant.account_usd)<=ceiling,
            "Unverified account limit")


def immediate_terms(db, grant, *, frozen=None):
    require(grant.groups is None or grant.monitor and grant.groups and
            grant.groups.keys()==grant.strategies.keys() and
            all(grant.groups.get(k)==k for k in grant.groups.values()), "Invalid strategy partition")
    if not grant.strategies:
        require(grant.manual and not grant.weights, "A manual instruction requires separate authority")
        return {}, {}
    if frozen is None:
        row = db.execute("""SELECT evidence FROM execution_events WHERE wallet=%s AND reference=%s
            AND evidence->>'kind'='provision'""",(grant.wallet,grant.reference)).fetchone()
        require(row, "Missing original member terms")
        # Older snapshots lack the full revision. They may use only the exact
        # receipted draft and must never adopt the latest revision by default.
        if "terms" in row[0]:
            frozen = row[0]["terms"]
            require(isinstance(frozen,dict) and set(frozen)==set(grant.strategies), "Missing approved terms")
            versions = {k:DraftInput.model_validate(d).revision for k,d in frozen.items()}
            receipts = {(k,r):t for k,r,t in db.execute("""SELECT draft_id::text,revision,terms_id
                FROM draft_receipts JOIN unnest(%s::uuid[],%s::int[]) v(id,rev)
                    ON draft_id=v.id AND revision=v.rev""",(list(versions),list(versions.values())))}
            verified_terms(grant,frozen,receipts)
        elif "allocation" in row[0]:
            # Legacy evidence names the exact approved revisions, even for edits with equal digests.
            members = row[0]["allocation"]["review"]["plan"]["members"]
            frozen = {m["draft"]:draft_terms(db,m["draft"])[0] for m in members}
            require(set(frozen)==set(grant.strategies)
                    and all(frozen[m["draft"]]["revision"]==m["revision"] for m in members),
                    "Original member revision unavailable")
    return copy_allocation(db, strategies=grant.strategies, wallet=grant.wallet, signer=grant.signer,
                           maximum=grant.maximum, weights=grant.weights,frozen=frozen,
                           reductions=grant.monitor and "reduce" in grant.actions)


def journal_grants(db,subject,owner,grant):
    """Old permissions identify receipts only. They are never selected for admission."""
    grants = {grant.reference:grant}
    for previous, in db.execute("""SELECT evidence->'previous' FROM execution_events
            WHERE wallet=%s AND evidence->>'kind'='provision' AND evidence->>'grant_revision'=%s
            AND evidence ? 'previous' ORDER BY seq DESC""",(subject.wallet,owner.operation)):
        earlier = ImmediateMandate.model_validate(previous)
        require(earlier.reference not in grants and earlier.generation<grant.generation and
                (earlier.wallet,earlier.session,earlier.signer)==(owner.wallet,owner.session,owner.signer),
                "Unverified previous permission")
        grants[earlier.reference] = earlier
        grant = earlier
    return grants


def verify_ledger(db,subject,owner,grant,entries,writer):
    grants = journal_grants(db,subject,owner,grant)
    for key,_,status,_,a in entries:
        require(a.get("mandate") in grants and
                (status=="closed" or status=="reserved" and a.get("writer")==writer and
                 a["mandate"]==grant.reference), "Unresolved wallet order")
        verify_ownership(a,key,subject,owner,grants[a["mandate"]])


def immediate_state(db, peer, subject):
    intervention_lock(db)
    state = position(db, peer, subject, lock=True)
    owner = authority(db, peer, subject)
    grant = ImmediateMandate.model_validate(state[1])
    require(peer.owns(grant)
            and (owner.wallet, owner.signer, owner.session) == (grant.wallet, grant.signer, grant.session)
            and db.execute("""SELECT evidence->>'grant_revision' FROM execution_events
                WHERE wallet=%s AND reference=%s AND evidence->>'kind'='provision'""",
                (subject.wallet,grant.reference)).fetchone() == (owner.operation,),
            "Changed wallet or permission")
    return state, owner, grant


def hold_copy(peer, subject, reference, run, *, member=None, stop=False, mandate=None, strategy=None):
    """Monotonic intervention. A new review is required to resume any held member."""
    with connect() as db:
        _, _, grant = immediate_state(db, peer, subject)
        require(mandate is None or mandate == grant.reference, "Permission changed")
        require(peer.controls(subject) and canonical_id(reference) and grant.run == run
                and grant.strategies and (member is None or member in grant.strategies),
                "Unknown run, member or permission")
        request = dict(kind="hold_copy", mandate=grant.reference, run=run, member=member,
                       action="stop" if stop else "pause")
        if strategy:
            require(not member and grant.groups and strategy in {grant.strategy_run(k) for k in grant.strategies},
                    "Unknown strategy run")
            request["strategy"] = strategy
        prior = db.execute("SELECT evidence FROM execution_events WHERE wallet=%s AND reference=%s",
                           (subject.wallet, reference)).fetchone()
        if prior:
            require(prior[0].get("strategy")==strategy and all(prior[0].get(k)==v for k,v in request.items()),
                    "Different control at this reference")
            return prior[0]
        rows = db.execute("""UPDATE execution_intents SET status='withheld',reserve=0
            WHERE wallet=%s AND approved->>'mandate'=%s AND approved->>'run'=%s
            AND approved->>'origin'='copy' AND (%s::uuid IS NULL OR draft=%s)
            AND (%s::text IS NULL OR approved->>'strategy_run'=%s)
            AND status='reserved' RETURNING id::text""",
            (subject.wallet, grant.reference, run, member, member, strategy, strategy))
        receipt = dict(request, withheld=sorted(row[0] for row in rows))
        require(peer.controls(subject), "Operator access expired")
        record(db, subject.wallet, reference, receipt)
        return receipt


def copy_identity(subject, grant, draft, signal):
    """A redelivery or price correction cannot become a new economic decision."""
    return occurrence_id(subject,grant,draft,signal.leader,signal.id)


def occurrence_id(subject,grant,draft,leader,action):
    digest = instance_stamp(subject.lifetime,"automatic-copy-v1",subject.wallet,
                            [grant.reference,grant.run,draft,leader,action])
    return str(UUID(digest[:32],version=4))


def copy_lots(entries,fills):
    """Keep earlier immediate purchases as separate lots, never as new exit permissions."""
    rows = [(i,d,s,r,dict(a,position_id=a.get("position_id",i))) for i,d,s,r,a in entries
            if a["origin"]=="copy"]
    return inventory_by_opening(rows,fills)


def exit_terms(entries, fills, grant, key, signal, quote, prior=None):
    """Compute one attributable reduction from settled lots in this reviewed run only."""
    require(grant.monitor and "reduce" in grant.actions and not signal.get("payout")
            and all(s=="closed" or a["order"]["asset"]!=signal["asset"] for _,_,s,_,a in entries),
            "Reconcile pending orders before reducing inventory")
    lots = copy_lots(entries,fills)
    eligible = [i for i,lot in lots.items() if lot.remaining and lot.asset==signal["asset"]
                and lot.approval["draft"]==key and lot.approval["mandate"]==grant.reference]
    require(len(eligible)==1,"No unique settled opening in this run")
    opening, = eligible
    lot = reduction_lot(lots,opening,key,signal)
    def target():
        history = SaleHistory()
        sales = [a["venue"]["signal"] for *_,a in entries if a.get("opening")==opening]
        for action in sorted(sales,key=lambda a:a["source_ms"]):
            history.add(action,lot.purchased)
        return history.add(signal,lot.purchased)
    book = quote.book.model_dump(exclude_unset=True)
    size,limit,fee,trigger,bid = reduction_cost(lot,signal,book,quote,None,target,prior)
    return size,limit,fee,dict(opening=opening,position_id=opening,position_before=lot.basis(),
            protective=bool(trigger),trigger_bid=bid,exit_reason=trigger or "later leader sale")


def immediate_approval(db, peer, subject, instruction, identity, private, *, prior=None, authorization=None):
    """Rebuild the reviewed facts after the wallet lock. Only local attestations inside this lock."""
    (revision, _, paused, generation, stopped), owner, grant = authorization or immediate_state(db,peer,subject)
    sale = isinstance(instruction,CopyBuy) and instruction.signal.side!="BUY"
    check_order_permission(peer, subject, grant, sale, paused, stopped)
    require(grant.generation == generation == peer.generation, "Changed writer")
    release = installed_release()
    writer = peer.writer_session()
    require(grant.revision == release["source_revision"] and all(release["packages"].values())
            and canonical_id(writer) and peer.ready_for_dispatch(subject, grant, release),
            "Unqualified route or artifact")
    require(not grant.monitor or grant.monitor==writer, "Monitor requires a new writer review")
    require(not prior or prior.get("writer")==writer, "Previous writer requires reconciliation")
    quote = ImmediateQuote.model_validate(peer.admission_snapshot(identity))
    venue = quote.model_dump(exclude_unset=True)
    book = venue["book"]
    asset, condition = quote.asset, condition_key(quote.condition)
    require(asset in grant.assets and token_id(asset) and condition and quote.route == grant.route
            and quote.generation == generation and 0 < grant.activation_ms <= quote.earliest_ms
            and 0 < quote.restriction.observed_ms <= quote.earliest_ms <= quote.latest_ms
            and quote.restriction.route == grant.route
            and 0 <= D(quote.fee_rate) <= 1 and D(quote.cash_min) > 0,
            "Unverified venue, time or fee")
    if prior:
        original_quote = prior["venue"]
        require(prior["mandate"] == grant.reference and prior["mandate_expires_ms"] == grant.expires_ms
                and prior["grant_revision"] == owner.operation and prior["run"] == grant.run
                and prior["generation"] == generation and prior["release"] == release
                and original_quote["route"] == quote.route and original_quote["asset"] == asset
                and original_quote["restriction"]["observed_ms"] <= quote.restriction.observed_ms,
                "Changed approval scope")
        # A clock interval straddling a deadline can block dispatch but cannot retire the claim.
        if quote.earliest_ms >= min(grant.expires_ms, dispatch_deadline(original_quote)):
            return None
        check_dispatch(original_quote, quote.earliest_ms, quote.latest_ms, quote.restriction)
    require(quote.latest_ms < grant.expires_ms, "Unverified venue, time or fee")
    check_dispatch(venue, quote.earliest_ms, quote.latest_ms, quote.restriction)
    require(book["source_ms"] <= book["received_ms"] <= quote.earliest_ms
            and quote.latest_ms - book["source_ms"] <= pricing.MAX_DELAY_MS, "Stale book")
    prices, issue = pricing.book_prices(book, one_sided=False)
    require(not issue, str(issue))
    check_private(peer, subject, private)
    funds, positions, _, snapshot = private
    entries, fills = usage(db, subject.wallet)
    others = [r for r in entries if not prior or r[0] != identity]
    require(len(others)<grant.entries,"Unresolved or exhausted wallet allowance")
    verify_ledger(db,subject,owner,grant,others,writer)
    require(compatible_outcome(venue, [(a["order"]["asset"],a["venue"]) for *_,a in others]),
            "Ambiguous market identity")
    # Leave unrelated positions alone. Never infer ownership of matching outside inventory.
    owned = sum(((1 if a["order"]["side"]=="BUY" else -1)*D(f["quantity"])
                 for i,_,_,_,a in others if a["order"]["asset"] == asset
                 for f in fills.get(i,{}).values() if f["kind"] == "settled"), D(0))
    observed = sum((D(h.shares) for h in positions.holdings if h.asset == asset), D(0))
    require(0<=owned==observed and not D(funds.sell_commitments.get(asset, "0")), "Unverified position")
    require(not any(a.get("opening") and s!="closed" and a["order"]["asset"]==asset
                    for _,_,s,_,a in others),"Pending reduction")
    exposure = [(a["condition"],a["order"]["asset"],commitment(i,r,fills)) for i,_,_,r,a in others]
    room = wallet_headroom(private,grant,others,fills)
    available = room.available
    fields, rules, spent, count = {}, {}, D(0), 0
    if isinstance(instruction, ManualBuy):
        require(grant.manual and instruction.wallet == subject.wallet and instruction.asset == asset,
                "Manual action outside permission")
        size = pricing.number(instruction.nominal, places=2)
        limit = pricing.number(instruction.limit, places=4)
        cap = D(instruction.maximum)
        fields.update(origin="manual", instruction=instruction.model_dump(), source_action=instruction.id)
    else:
        terms, allocations = immediate_terms(db, grant)
        require(isinstance(instruction, CopyBuy) and instruction.draft in terms, "Unapproved member")
        key = instruction.draft
        if grant.monitor:
            require((prior or authorization) and identity==copy_identity(subject,grant,key,instruction.signal)
                    and peer.opportunity(subject,key)==instruction.signal,
                    "Unverified monitored action")
        require(not db.execute("""SELECT 1 FROM execution_events WHERE wallet=%s AND evidence->>'kind'='hold_copy'
            AND evidence->>'mandate'=%s AND evidence->>'run'=%s AND
            (evidence->>'member' IS NULL OR evidence->>'member'=%s)
            AND (evidence->>'strategy' IS NULL OR evidence->>'strategy'=%s) LIMIT 1""",
            (subject.wallet,grant.reference,grant.run,key,grant.strategy_run(key))).fetchone(),
            "Copy decisions held for this member")
        if grant.groups:
            fields["strategy_run"] = grant.strategy_run(key)
        draft = terms[key]
        rules = draft.get("rules", {})
        signal = instruction.signal.model_dump(exclude_unset=True)
        require((signal.get("complete") is True or signal["side"]=="TICK") and signal["leader"] == draft["address"]
                and signal["asset"] == asset and outcome_key(signal) == outcome_key(venue)
                and grant.activation_ms < signal["source_ms"] <= signal["received_ms"] <= quote.earliest_ms,
                "Missing, historical or mismatched leader action")
        claim = policy.action_keys(signal)
        for _,_,_,_,a in others:
            if a["origin"] == "copy":
                require(claim.isdisjoint(policy.action_keys(a["venue"]["signal"])), "Leader action already claimed")
        if sale:
            size,limit,fee,exit_data = exit_terms(others,fills,grant,key,signal,quote,prior)
            revision = reduction_control(db,subject.wallet,revision,prior)
            fields.update(exit_data)
        else:
            issue = policy.entry_issue(rules or {"age_seconds":30}, signal, quote.earliest_ms, quote.latest_ms)
            require(not issue, issue)
            limit, issue = pricing.executable_price(dict(signal,received_ms=quote.latest_ms),book,
                                                    one_sided=False,rules=rules)
            require(not issue, str(issue))
            member = [(i,r,a) for i,d,_,r,a in others if d == key and a["order"]["side"]=="BUY"]
            count = len(member)
            spent = sum((commitment(i,r,fills) for i,r,_ in member),D(0))
            require(rules.get("repeat") or all(a["order"]["asset"] != asset for _,_,a in member),
                    "First entry already consumed")
            cap = D(draft["entry_usd"])
            require(cap <= allocations[key] - spent, "Member allowance exhausted")
            size, _ = pricing.fixed_entry(cap, limit, rate=D(quote.fee_rate))
            if "reduce" in grant.actions:
                lots = {i:lot for i,lot in copy_lots(others,fills).items()
                        if lot.approval["mandate"]==grant.reference}
                opening,basis = entry_opening(lots,asset,draft,grant.strategies[key],set())
                fields.update(position_id=opening or identity,position_before=basis)
        venue["signal"] = signal
        fields.update(origin="copy", draft=key, revision=draft["revision"], terms=draft,
                      terms_id=grant.strategies[key], source_action=signal["id"], allocation=stamp(allocations[key]))
    require((0<limit<=prices["bid"] if sale else prices["ask"]<=limit<1) and limit % D(book["tick"]) == 0
            and size >= D(book["minimum"]), "Invalid reviewed price, increment or minimum")
    if sale:
        principal,debit = size,D(0)
    else:
        principal = pricing.immediate_spend(size, limit)
        # A better price can fill more shares. Bound fees by principal × rate.
        fee = (principal * D(quote.fee_rate)).quantize(pricing.MICRO, rounding="ROUND_CEILING")
        debit = principal + fee
        require(debit <= min(cap, available), "Insufficient verified spendable cash or instruction ceiling")
        if grant.account_usd is not None:
            rules = dict(rules,account_usd=grant.account_usd)
        issue = policy.capacity_issue(rules,condition,asset,debit,count,exposure,spent=spent)
        require(not issue,issue)
        issue = policy.protection_issue(rules,debit,size,D(book["tick"]))
        require(not issue,issue)
    room.check(sale,size if sale else debit,fee)
    order = dict(id=identity,asset=asset,side="SELL" if sale else "BUY",size=stamp(size),limit=stamp(limit),book=book,
                 condition=condition,tick=book["tick"],minimum=book["minimum"],neg_risk=quote.neg_risk,
                 protocol=quote.protocol,fee_rate=quote.fee_rate,time_in_force="IOC",
                 signed=dict(unit="shares" if sale else "pUSD",amount=stamp(principal)))
    approved = dict(fields, mode="live", environment="provider", subject=subject.model_dump(), wallet=subject.wallet,
                    run=grant.run, grant_revision=owner.operation, mandate=grant.reference, control=revision,
                    mandate_expires_ms=grant.expires_ms, writer=writer,
                    generation=generation, release=release, venue=venue, condition=condition, order=order,
                    available=stamp(available), account_version=snapshot.revision, reserve=stamp(debit),
                    max_fee=stamp(fee), currency="pUSD")
    signed_quantity(approved)
    if prior and "observed_orders" in prior:
        approved["observed_orders"] = prior["observed_orders"]
    return approved


def review_immediate(peer, subject, instruction, identity, *, review=None, clock=None, active=None, mandate=None,
                     observed_orders=None, corroboration=None):
    """Only a separately provisioned execution peer can request or accept a review."""
    validate_mode()
    require(canonical_id(identity), "Invalid client order identity")
    private = facts(peer, subject, corroboration=corroboration)
    with connect() as db:
        approval = immediate_approval(db, peer, subject, instruction, identity, private)
        require(corroboration is None or fresh_provider_cash(corroboration,subject), "Stale account check")
        require(mandate is None or approval["mandate"] == mandate, "Permission changed")
        # A browser decision must include every previous intent, even a closed
        # one. Count the append-only wallet history under the admission lock.
        if observed_orders is not None:
            require(db.execute("SELECT count(*) FROM execution_intents WHERE wallet=%s",
                               (subject.wallet,)).fetchone()==(observed_orders,), "Refresh original orders")
            approval["observed_orders"] = observed_orders
        require(not db.execute("SELECT 1 FROM execution_events WHERE wallet=%s AND reference=%s",
                               (subject.wallet,"refused:"+identity)).fetchone(), "Original decision was refused")
        proof = approval_stamp(subject.lifetime, approval)
        if review is not None:
            preview = reviewed_stamp(subject.lifetime, approval, clock) if clock else proof
            require(review == preview, "Review expired. Check current costs and permission.")
            if active is not None:
                require(active(), "Owner access expired")
            require(peer.writer_session()==approval["writer"], "Writer no longer qualified")
            store_reservation(db, approval, proof)
        return approval, proof


class ImmediateAdmission:
    """Final admission for the provider IOC writer, including controlled transport qualification."""
    def __init__(self, peer, subject, instruction, approved):
        self.peer, self.subject, self.instruction = peer, subject, instruction
        self.approved, self.accepted = approved, False

    def authorize(self, intent, client_id, size, price, *, native_client=False):
        def receive():
            private = facts(self.peer, self.subject)
            with connect() as db:
                fresh = immediate_approval(db, self.peer, self.subject, self.instruction,
                                           client_id, private, prior=self.approved)
                # The original observation stays in the review. Unlike the signed limits,
                # spendable headroom can grow when a different queued claim is withheld.
                # immediate_approval has already enforced all current limits under the lock.
                stored = verified_reservation(db,self.peer,self.subject,client_id,self.approved)
                refusal = None
                if fresh is None:
                    refusal = "Unsent order expired before dispatch"
                else:
                    clock = ReviewTime.from_venue(stored["venue"])
                    comparable = dict(fresh, available=stored["available"], venue=clock.at(fresh["venue"]))
                    if D(fresh["available"]) < D(stored["available"]) or comparable != stored:
                        refusal = "Final evidence differs from the reserved intent"
                if refusal:
                    withhold_unsent(db, self.subject, client_id, refusal)
                else:
                    commit_dispatch(db, stored, intent, client_id, size, price,
                        dict(client_id=client_id, signed=intent["signed"], session=self.subject.session,
                             native_client=native_client, cash=private[0].source.cash,
                             shares=stamp(sum((D(h.shares) for h in private[1].holdings
                                               if h.asset==intent["asset"]),D(0))),
                             available=fresh["available"],writer=stored["writer"],
                             grant_revision=stored["grant_revision"], at=fresh["venue"]["latest_ms"],
                             earliest=fresh["venue"]["earliest_ms"], route_check=fresh["venue"]["restriction"]))
            require(not refusal, refusal)
            self.accepted = True
        require(not self.accepted, "Dispatch already consumed")
        self.peer.accepts(self.subject,client_id,self.approved["generation"],receive)
        require(self.accepted, "Receiver rejected the expired writer")
        return True


def verified_reservation(db,peer,subject,identity,approved,*,authorization=None):
    status, stored = original(db,subject,identity,authorization=authorization)
    require(status=="reserved" and stored==approved,"Final evidence differs from the reserved intent")
    expected = approval_stamp(subject.lifetime,stored)
    require(db.execute("""SELECT evidence->>'review' FROM execution_events
                         WHERE wallet=%s AND intent=%s AND reference=%s""",
                       (subject.wallet,identity,"approved:"+identity)).fetchone()==(expected,),
            "Missing approval receipt")
    require(canonical_id(stored["writer"]) and peer.writer_session()==stored["writer"],
            "Writer no longer qualified")
    return stored


def withhold_unsent(db, subject, identity, reason):
    changed = db.execute("""UPDATE execution_intents i SET status='withheld',reserve=0
        WHERE wallet=%s AND id=%s AND status='reserved' AND reserve=(approved->>'reserve')::numeric
        AND NOT EXISTS (SELECT 1 FROM execution_events e WHERE e.intent=i.id AND e.evidence->>'kind'='dispatch')
        """,(subject.wallet,identity))
    require(changed.rowcount == 1, "Order already claimed")
    record(db,subject.wallet,"withheld:"+identity,dict(kind="withheld",reason=reason),identity)


def approval_stamp(lifetime, approval):
    domain = "provider-entry-v1" if approval.get("environment") == "provider" else "isolated-entry-v1"
    return instance_stamp(lifetime, domain, approval["wallet"], approval)


def store_reservation(db, approval, proof):
    identity, wallet = approval["order"]["id"], approval["wallet"]
    inserted = db.execute("""INSERT INTO execution_intents
        (id, wallet, draft, source_action, status, reserve, approved)
        VALUES (%s,%s,%s,%s,'reserved',%s,%s)
        ON CONFLICT(wallet,claim_scope,source_action) DO NOTHING""",
        (identity,wallet,approval.get("draft"),approval["source_action"],approval["reserve"],Jsonb(approval)))
    require(inserted.rowcount==1, "Original economic action already recorded")
    record(db,wallet,"approved:"+identity,dict(kind="approved",control=approval["control"],review=proof),identity)


def reserve(peer,subject,draft_id,venue,*,review=None):
    validate_mode()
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


def original(db,subject,identity,*,authorization=None):
    row = db.execute("""SELECT status,approved FROM execution_intents WHERE wallet=%s AND id=%s
                     AND draft::text IS NOT DISTINCT FROM approved->>'draft' AND source_action=approved->>'source_action'
                     AND id::text=approved->'order'->>'id' FOR UPDATE""",(subject.wallet,identity)).fetchone()
    require(row,"Missing original order")
    if authorization:
        verify_ownership(row[1],identity,subject,*authorization)
    else:
        # Submission and restored readback stay pinned to the original subject.
        require(row[1]["subject"]==subject.model_dump(), "Different account or grant")
    return row


def commit_dispatch(db, approved, intent, client_id, size, price, evidence):
    """Spend the reservation's single send opportunity before releasing the writer to I/O."""
    require(approved["order"] == intent and intent["id"] == client_id
            and D(intent["size"]) == D(size) and D(intent["limit"]) == D(price),
            "Final order differs from reviewed intent")
    signed_quantity(approved)
    changed = db.execute("""UPDATE execution_intents SET status='uncertain'
        WHERE wallet=%s AND id=%s AND status='reserved' AND reserve=%s AND approved=%s""",
        (approved["wallet"], client_id, approved["reserve"], Jsonb(approved)))
    require(changed.rowcount == 1, "Read back this intent before another command")
    record(db,approved["wallet"],"dispatch:"+client_id,dict(evidence, kind="dispatch",
           generation=approved["generation"],quantity=size,price=price),client_id)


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
    validate_mode()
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



TradeId = Annotated[str, Field(pattern=r"^[a-zA-Z0-9._:-]{1,120}$")]
_trade = TypeAdapter(TradeId)
_identifier = TypeAdapter(Identifier)


def canonical_id(value):
    try:
        return _identifier.validate_python(value) == value
    except ValueError:
        return False


def posting_reference(row, *, provider=False):
    # Trade IDs may contain colons. Reconstruct the whole key without splitting it.
    venue = row["venue_order"]
    if provider:
        TypeAdapter(VenueHash).validate_python(venue)
    else:
        require(canonical_id(venue), "Invalid venue order")
    try:
        trade = _trade.validate_python(row["trade"])
    except ValueError as exc:
        raise Withheld("Invalid posting reference") from exc
    return f"{row['kind']}:{venue}:{trade}"


class NativeFill(Strict):
    trade_id: TradeId
    size: access.Money
    price: access.Money
    fee: access.Money


class Fill(Strict):
    trade: TradeId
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

    @property
    def scope(self):
        return self.wallet, self.session, self.identity

    @property
    def conclusive(self):
        return self.authoritative and self.complete


class ProviderReadback(Readback):
    venue_order: VenueHash


def check_conflict(entry, approval):
    """A stored flag cannot downgrade a complete authoritative contradiction."""
    require(canonical_id(entry["reference"]) and isinstance(entry["reason"], str)
            and entry["reason"].strip(), "Invalid conflict evidence")
    if entry["reported"] is None:
        # A foreign report is never persisted. Keep only its two coverage facts.
        flags = entry.get("coverage")
        require(isinstance(flags, list) and len(flags) == 2 and all(type(v) is bool for v in flags),
                "Missing redacted coverage")
        hard = all(flags)
    else:
        model = ProviderReadback if approval.get("environment")=="provider" else Readback
        report = model.model_validate(entry["reported"])
        require(report.scope == (approval["wallet"], approval["subject"]["session"], approval["order"]["id"])
                and "coverage" not in entry, "Wrong conflict subject")
        if "native" in entry:
            require(isinstance(report,ProviderReadback), "Wrong conflict channel")
            check_native_link(entry["native"],approval,report.venue_order)
        changed = entry.get("changed_link", False)
        require(type(changed) is bool and (not changed or "native" in entry), "Missing changed receipt")
        hard = report.conclusive or changed
    require(entry["requires_resolution"] is hard, "Contradictory conflict classification")
    return hard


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


def rechecked(db,subject,identity,operation):
    seen = db.execute("""SELECT intent::text FROM execution_events WHERE wallet=%s AND reference=%s""",
                      (subject.wallet,"reconcile:"+operation)).fetchone()
    require(not seen or seen[0]==identity, "Reconciliation reference belongs to another order")
    return bool(seen)


def check_native_link(native, approved, venue):
    require(native["intent"] == approved["order"]["id"] and native["wallet"] == approved["wallet"]
            and native["grant_revision"] == approved["grant_revision"] and native["venue_order"] == venue
            and native["review"] == approval_stamp(approved["subject"]["lifetime"], approved),
            "Unverified native order link")


def acknowledgment(db, subject, identity):
    row = db.execute("""SELECT evidence-'kind' FROM execution_events
        WHERE wallet=%s AND intent=%s AND reference=%s""",
        (subject.wallet,identity,"acknowledged:"+identity)).fetchone()
    return row[0] if row else None


def captured_link(db, subject, identity):
    dispatch = db.execute("""SELECT evidence->'native_client' FROM execution_events
        WHERE wallet=%s AND intent=%s AND reference=%s""",
        (subject.wallet,identity,"dispatch:"+identity)).fetchone()
    if dispatch and dispatch[0]:
        ack = acknowledgment(db,subject,identity)
        link = latest_link(db,subject,identity)
        require(ack and link and all(link.get(k)==v for k,v in ack.items()), "Native result still pending")
        return link


def latest_link(db, subject, identity):
    prior = db.execute("""SELECT evidence FROM execution_events WHERE wallet=%s AND intent=%s
        AND evidence->>'kind' IN ('native','native_correction') ORDER BY seq DESC LIMIT 1""",
        (subject.wallet,identity)).fetchone()
    if prior:
        return {k:v for k,v in prior[0].items() if k not in ("kind","conflict")}


def receive_link(db, subject, identity, approved, reply, native, hold, previous):
    """Keep the original immutable. Only a scoped, final resolution can supersede it."""
    check_native_link(native, approved, reply.venue_order)
    captured = captured_link(db,subject,identity)
    require(not captured or native==captured, "Native receipt does not match the admitted writer")
    if hold and "native" in hold:
        require(hold["native"]["venue_order"] == reply.venue_order,"Different physical order")
    if previous is None:
        native_fills(approved,native)
        record(db,subject.wallet,"native:"+identity,dict(kind="native",**native),identity)
        return False
    if previous == native:
        return False
    require(hold and reply.resolves==hold["reference"] and reply.conclusive and reply.terminal
            and previous["venue_order"]==reply.venue_order
            and all(f.state=="failed" or f.state=="confirmed" and f.balance_verified for f in reply.fills),
            "Inconsistent native linkage")
    record(db,subject.wallet,"native-correction:"+reply.resolves,
           dict(kind="native_correction",conflict=reply.resolves,**native),identity)
    return True


def post_readback(db,subject,identity,original_order,reply,operation=None,*,native=None,transactions=None):
    """The wallet lock serializes first venue ownership and postings, including after restore.

    Return refusal as data until the outer transaction commits the hold.
    """
    status,approved = original(db,subject,identity)
    require(approved==original_order,"Intent changed")
    hold = conflict(db,identity) if status=="disputed" else None
    if operation and rechecked(db,subject,identity,operation):
        return dict(status=status)
    hard = hold and check_conflict(hold, approved)
    if hold and (hard or reply.resolves) and reply.resolves!=hold["reference"]:
        return Withheld("An authoritative resolution of the original conflict is required")
    previous = latest_link(db,subject,identity) if native is not None else None
    changed = previous is not None and previous!=native
    try:
        with db.transaction():
            corrected = native is not None and receive_link(db,subject,identity,approved,reply,native,hold,previous)
            result = apply_readback(db,subject,identity,approved,reply, resolving=bool(hold),corrected=corrected)
            if hold:
                resolution = dict(kind="resolution",conflict=hold["reference"])
                if native is not None:
                    resolution["reported"] = reply.model_dump()
                record(db,subject.wallet,"resolved:"+hold["reference"],
                       resolution,identity)
            if operation:
                observation = dict(kind="reconcile",operation=operation)
                if transactions:
                    prior = db.execute("""SELECT evidence->'transactions' FROM execution_events
                        WHERE wallet=%s AND intent=%s AND evidence ? 'transactions'""",
                        (subject.wallet,identity)).fetchall()
                    require(all(transactions.get(k)==v for known, in prior for k,v in known.items()),
                            "Settlement transaction changed")
                    observation.update(transactions=transactions,venue_order=reply.venue_order)
                record(db,subject.wallet,"reconcile:"+operation,
                       observation,identity)
            return result
    except Withheld as error:
        # A failed correction must not replace the original hard dispute.
        if hard:
            return error
        scoped = reply.scope == (subject.wallet, subject.session, identity)
        evidence = dict(kind="conflict", reason=str(error),
                        requires_resolution=reply.conclusive or changed,
                        reported=reply.model_dump() if scoped else None)
        if not scoped:
            evidence["coverage"] = [reply.authoritative, reply.complete]
        elif native is not None:
            evidence["native"] = native
            if changed:
                evidence["changed_link"] = True
        if not hold or any(hold.get(k) != v for k, v in evidence.items()):
            evidence["reference"] = str(uuid4())
            record(db,subject.wallet,"conflict:"+evidence["reference"],evidence,identity)
        db.execute("UPDATE execution_intents SET status='disputed' WHERE id=%s",(identity,))
        return error


def conflict(db,identity):
    row = db.execute("""SELECT reference,evidence FROM execution_events WHERE intent=%s
                        AND evidence->>'kind'='conflict' ORDER BY seq DESC LIMIT 1""",(identity,)).fetchone()
    require(row and row[0] == "conflict:" + row[1]["reference"], "Missing conflict evidence")
    return row[1]


def trade_cost(order, quantity, price, charge):
    sale = order["side"]=="SELL"
    require(quantity>0 and 0<price<1 and
            (price>=D(order["limit"]) if sale else price<=D(order["limit"])) and
            price % D(order["book"]["tick"]) == 0,"Invalid trade economics")
    debit = quantity*price-charge if sale else quantity*price+charge
    require(debit>=0,"Negative proceeds require reconciliation")
    require(debit == debit.quantize(pricing.MICRO), "Unsupported settlement precision")
    return debit.quantize(pricing.MICRO)


def signed_quantity(approved):
    """Return the unit and bound guaranteed by the reviewed route, never a receipt hint."""
    order = approved["order"]
    quantity = D(order["size"])
    if approved.get("environment") != "provider":
        require("signed" not in order, "Isolated orders require the original share bound")
        return "shares", quantity
    require(approved["venue"]["environment"] == "provider"
            and order.get("time_in_force") == "IOC" and order["side"] in ("BUY", "SELL"),
            "Unverified venue or order type")
    quote = order["side"] == "BUY"
    if quote:
        require(approved["venue"].get("quantity_bound") is False,
                "A hard quantity cap cannot be guaranteed on an immediate buy")
        amount = pricing.immediate_spend(quantity, D(order["limit"]))
        require(amount > 0 and amount >= D(approved["venue"]["cash_min"])
                and amount + D(approved["max_fee"]) <= D(approved["reserve"]),
                "Signed spend and fee exceed the approved debit or miss the minimum")
    else:
        amount = quantity
    unit = "pUSD" if quote else "shares"
    require(order.get("signed") == {"unit":unit, "amount":stamp(amount)},
            "Signed amount differs from the original review")
    return unit, amount


def remaining_signed(approved, trades):
    unit, amount = signed_quantity(approved)
    used = sum((q*p if unit == "pUSD" else q for q, p, _ in trades.values()), D(0))
    require(used <= amount, "Execution exceeds the signed amount")
    return amount - used


def native_fills(approved, receipt):
    """Check normalized IOC units and events. Completion is not a settlement receipt."""
    order = approved["order"]
    try:
        result = receipt["result"]
        events = result["events"]
        if not isinstance(events, list) or not isinstance(result["fills"], list):
            raise Withheld("Invalid native receipt")
        fills = [NativeFill.model_validate(f) for f in result["fills"]]
    except (KeyError, TypeError, ValueError) as error:
        raise Withheld("Invalid native receipt") from error
    trades = {f.trade_id: (D(f.size), D(f.price), D(f.fee)) for f in fills}
    cancelled = remaining_signed(approved, trades) > 0
    expected = ["OrderSubmitted"]
    if events[:1] == ["OrderInitialized"]:
        expected.insert(0, "OrderInitialized")
    if events[len(expected):len(expected)+1] == ["OrderAccepted"]:
        expected.append("OrderAccepted")
    expected.extend(["OrderFilled"] * len(fills))
    if cancelled:
        expected.append("OrderCanceled")
    require(len(trades) == len(fills)
            and sum(fee for _, _, fee in trades.values()) <= D(approved["max_fee"])
            and events == expected and receipt.get("cancelled") is cancelled
            and result.get("status") == ("CANCELED" if cancelled else "FILLED"),
            "Inconsistent native IOC receipt")
    for values in trades.values():
        trade_cost(order, *values)
    return trades


def verify_coverage(native, posted, terminal):
    """An observed trade must cover a whole native fill, possibly in exact parts.

    A split retains its original ID on one part. Additional keys must have one
    unambiguous parent at that price and the same fee per unit. A nonterminal
    observation may omit whole fills. Settlement state is checked separately.
    """
    reason = "Posted trades differ from native evidence"
    require(native is not None and (not terminal or native.keys() <= posted.keys()), reason)
    remaining = {}
    for key in native.keys() & posted.keys():
        size, price, fee = native[key]
        quantity, actual, charge = posted[key]
        require(actual == price and quantity <= size and charge * size == fee * quantity, reason)
        if quantity < size:
            require(price not in remaining, "Ambiguous split of native fills")
            remaining[price] = key, size - quantity
    for key in posted.keys() - native.keys():
        quantity, price, charge = posted[key]
        require(price in remaining, reason)
        parent, left = remaining[price]
        size, _, fee = native[parent]
        require(charge * size == fee * quantity, reason)
        remaining[price] = parent, left - quantity
    require(all(left == 0 for _, left in remaining.values())
            and sum(fee for _, _, fee in posted.values()) ==
            sum(native[k][2] for k in native.keys() & posted.keys()), reason)


def readback_balance(approved, cost, terminal, matched, awaiting):
    sale = approved["order"]["side"]=="SELL"
    remainder = D(0) if sale else D(approved["reserve"])-cost
    reserve_left = D(0) if terminal else remainder
    next_status = ("settling" if terminal and awaiting else "closed" if terminal
                   else "partial" if matched else "uncertain")
    return next_status, reserve_left


def apply_readback(db,subject,identity,approved,reply,*,resolving=False,corrected=False):
    order = approved["order"]
    provider = approved.get("environment") == "provider"
    require(provider == isinstance(reply,ProviderReadback), "Wrong venue scope")
    require(same_condition(reply.condition,approved["condition"]) and
            (reply.wallet,reply.session,reply.identity,reply.asset)==(
            subject.wallet,subject.session,identity,order["asset"]),
            "Wrong order scope")
    require(reply.conclusive and len({f.trade for f in reply.fills})==len(reply.fills)
            and sum((D(f.size) for f in reply.fills),D(0))==D(reply.cumulative),
            "Order or trade coverage incomplete")
    owner = db.execute("""SELECT intent::text FROM execution_events WHERE wallet=%s
        AND evidence->>'kind'='order' AND evidence->>'venue_order'=%s AND intent<>%s LIMIT 1""",
        (subject.wallet,reply.venue_order,identity)).fetchone()
    require(not owner,"Venue order already owned by another intent")
    previous = postings(db, subject.wallet, identity).get(identity, {})
    require(previous.keys() <= {f.trade for f in reply.fills}, "Missing previously matched trade")
    # A repeated observation can name an already resolved dispute on this intent.
    prior_resolution = "resolved:"+reply.resolves if reply.resolves and not resolving else None
    known = native = None
    for reference, event in db.execute("""
            SELECT reference,evidence FROM execution_events
            WHERE wallet=%s AND intent=%s AND (evidence->>'kind' IN ('native','native_correction','order')
                OR reference=%s) ORDER BY seq""", (subject.wallet, identity, prior_resolution)):
        if event["kind"] == "native":
            require(native is None and reference == "native:"+identity, "Conflicting native receipt")
            if provider:
                require(event.get("venue_order")==reply.venue_order, "Different physical order")
            native = native_fills(approved, event)
        elif event["kind"] == "native_correction":
            require(provider and native is not None and reference=="native-correction:"+event["conflict"],
                    "Unverified correction")
            check_native_link(event,approved,reply.venue_order)
            native = native_fills(approved, event)
        elif event["kind"] == "order":
            known = event
        elif event["kind"] == "resolution" and event["conflict"] == reply.resolves:
            prior_resolution = None
    require(prior_resolution is None, "Unknown dispute resolution")
    if known:
        require(known["venue_order"]==reply.venue_order,"Order identity changed")
        require(corrected or not known["terminal"] or (reply.terminal and
                D(known["cumulative"])==D(reply.cumulative)), "Terminal order evidence changed")
    posted = {f.trade: (D(f.size), D(f.price), D(f.fee)) for f in reply.fills}
    remaining_signed(approved, posted)
    costs = {key: trade_cost(order, *values) for key, values in posted.items()}
    verify_coverage(native, posted, reply.terminal)
    cost = sum(costs.values(), D(0))
    require(order["side"] == "SELL" or cost <= D(approved["reserve"]), "Excess charge requires review")
    awaiting = False
    for fill in reply.fills:
        debit = costs[fill.trade]
        row = dict(kind="fill",side=order["side"],trade=fill.trade,cost=stamp(debit),quantity=fill.size,
                   price=fill.price,fee=fill.fee,venue_order=reply.venue_order)
        prior = previous.get(fill.trade)
        if prior:
            require(prior["venue_order"]==reply.venue_order and
                    all(D(prior[k])==D(row[k]) for k in ("cost","quantity","price","fee")),
                    "Conflicting fill attribution")
            row = dict(prior,kind="fill")
        else:
            record(db,subject.wallet,posting_reference(row,provider=provider),row,identity)
        conclusive = fill.state=="failed" or fill.state=="confirmed" and fill.balance_verified
        if not conclusive and (not prior or prior["kind"]=="fill"):
            awaiting = True
        if fill.state in ("confirmed","failed"):
            kind = "settled" if fill.state=="confirmed" else "void"
            require(not prior or prior["kind"] in ("fill",kind),"Contradictory final trade state")
            if kind=="settled" and not fill.balance_verified:
                continue
            if not prior or prior["kind"]!=kind:
                final = dict(row,kind=kind)
                record(db,subject.wallet,posting_reference(final,provider=provider),final,identity)
    if not known or known["terminal"] != reply.terminal or D(known["cumulative"]) != D(reply.cumulative):
        record(db,subject.wallet,"order:"+str(uuid4()),
               dict(kind="order",terminal=reply.terminal,cumulative=reply.cumulative,
                    venue_order=reply.venue_order),identity)
    next_status,reserve_left = readback_balance(approved,cost,reply.terminal,reply.fills,awaiting)
    db.execute("UPDATE execution_intents SET status=%s,reserve=%s WHERE id=%s",
               (next_status,reserve_left,identity))
    return dict(status=next_status,reserved=stamp(reserve_left),matched=reply.cumulative)


def restrict_connection(db, peer, subject, action, active):
    """Run inside the same admission lock as access removal, even after read expiry."""
    intervention_lock(db)
    if not db.execute("SELECT 1 FROM execution_accounts WHERE wallet=%s", (subject.wallet,)).fetchone():
        return
    state = position(db, peer, subject, lock=True)
    revision, config, _, _, stopped = state
    if stopped:
        return
    if config["session"] != subject.session or config["environment"] != "provider":
        access.conflict()
    intervene(db, subject.wallet, state, str(uuid4()), revision, action, None, peer.actor, active,
              suspend_access=True)


def control(peer,subject,reference,revision,action,*,maximum=None):
    """Use the same locked transition for the authorized account and protected host."""
    with connect() as db:
        state,_,_ = authorized_position(db,peer,subject,lock=True)
        return intervene(db,subject.wallet,state,reference,revision,action,maximum,
                         peer.actor,lambda:peer.controls(subject))


def intervention_lock(db):
    db.execute("SELECT pg_advisory_xact_lock(81074039)")
    require(db.execute("SELECT held FROM read_policy").fetchone()==(False,), "Installation sealed")


def check_control(reference, action, maximum, previous):
    require(canonical_id(reference) and action in ("pause", "stop", "tighten", "handover"), "Unknown control")
    if action == "tighten":
        require(isinstance(maximum, str) and pricing.number(maximum, places=6) <= D(previous),
                "A wider limit needs fresh authorization")
    else:
        require(maximum is None, "Unexpected control limit")


def intervene(db,wallet,state,reference,revision,action,maximum,operator,authorized,*,suspend_access=False):
    rev,config,paused,generation,stopped = state
    require(authorized(),"Operator permission required")
    request = dict(action=action,revision=revision,maximum=maximum,session=config["session"])
    prior = db.execute("SELECT evidence FROM execution_events WHERE wallet=%s AND reference=%s",
                       (wallet,reference)).fetchone()
    if prior:
        require(prior[0].get("request")==request and prior[0].get("operator")==operator,
                "Different control at this reference")
        return prior[0]
    require(revision==rev,"Stale control revision")
    check_control(reference, action, maximum, config["maximum"])
    if action=="tighten":
        config["maximum"] = maximum
    else:
        paused = True
        if action in ("stop","handover"):
            stopped = True
            generation += 1
    db.execute("""UPDATE execution_accounts SET paused=%s,stopped=%s,generation=%s,revision=revision+1,policy=%s
                  WHERE wallet=%s""",(paused,stopped,generation,Jsonb(config),wallet))
    # A connection hold suspends all authority. An entry pause preserves eligible exits only.
    entry_only = action=="pause" and not suspend_access
    changed = db.execute("""UPDATE execution_intents SET status='withheld',reserve=0
        WHERE wallet=%s AND status='reserved' AND
        (NOT %s OR approved->>'opening' IS NULL OR approved#>>'{order,side}' IS DISTINCT FROM 'SELL')
        RETURNING id::text""",(wallet,entry_only))
    result = dict(kind="control",request=request,operator=operator,revision=rev+1,paused=paused,stopped=stopped,
                  withheld=sorted(r[0] for r in changed))
    if entry_only:
        result["entry_only"] = True
    require(authorized(),"Operator access expired")
    record(db,wallet,reference,result)
    return result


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


CANCEL_REASON = "Cancelled before dispatch"


class Cancel(Strict):
    subject: access.Subject
    operation: Identifier
    intent: Identifier
    control: SavedRevision
    action: Literal["cancel"]


def cancel(peer,request,*,active=None):
    """Cancel a queued claim. An already dispatched IOC has no resting cancel route."""
    subject = request.subject
    with connect() as db:
        if active:
            (revision,_,_,generation,stopped),owner,grant = immediate_state(db,peer,subject)
            require(active() and grant.reference==request.mandate,"Permission changed")
        else:
            (revision,_,_,generation,stopped),owner,grant = authorized_position(db,peer,subject,lock=True)
        require(peer.controls(subject) and "cancel" in grant.actions,
                "No cancellation permission")
        status,approved = original(db,subject,request.intent,authorization=(owner,grant))
        prior = db.execute("SELECT intent::text,evidence FROM execution_events WHERE wallet=%s AND reference=%s",
                           (subject.wallet,"cancel:"+request.operation)).fetchone()
        if prior:
            require(prior[0]==request.intent and prior[1]["control"]==request.control,"Another cancellation")
            return
        require(status=="reserved" and approved["order"]["side"]=="BUY",
                "No queued entry. Reconcile the original IOC including late fills.")
        require(not stopped and generation==grant.generation==peer.generation
                and revision==request.control and peer.owns(grant),
                "Cancellation authority changed")
        if active:
            verified_reservation(db,peer,subject,request.intent,approved,authorization=(owner,grant))
            require(active(),"Owner access expired")
        db.execute("UPDATE execution_intents SET status='withheld',reserve=0 WHERE id=%s",(request.intent,))
        record(db,subject.wallet,"cancel:"+request.operation,dict(kind="withheld",reason=CANCEL_REASON,
               operation=request.operation,control=revision),request.intent)


class Recheck(Strict):
    operation: Identifier
    subject: access.Subject
    intent: Identifier
    action: Literal["reconcile"]


class MatchedTrade(Strict):
    side: Literal["BUY","SELL"]
    trade: str
    quantity: access.Money
    price: access.Money
    fee: access.Money
    cost: access.Money
    kind: Literal["fill","settled","void"]
    venue_order: Identifier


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
    validate_mode()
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
