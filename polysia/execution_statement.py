"""Bounded read-side projections. Never infer a submission channel from a wallet event."""
from collections import Counter, defaultdict
from dataclasses import dataclass
from uuid import uuid4
from datetime import UTC, datetime
from decimal import Decimal, localcontext
from hashlib import sha256
import json
from typing import Annotated, Literal

from psycopg.types.json import Jsonb
from pydantic import Field, PrivateAttr, ValidationError

from polysia.errors import Failure, WorkspaceError
from polysia.execution_evidence import VenueHash, Withheld, RouteCheck, valid_dispatch, postings, require
from polysia.foundation import connect
from polysia.public_sdk import PolymarketError, RequestRejectedError, activity_pages
from polysia.lifetime import instance_stamp
from polysia.strategy_terms import terms_id
from polysia.value_types import Address, Asset, Identifier, SavedRevision, Strict

Text = Annotated[str, Field(min_length=1, max_length=512)]
Instant = Annotated[str, Field(json_schema_extra={"format": "date-time"})]
Exact = Annotated[str, Field(pattern=r"^-?[0-9]{1,20}(?:\.[0-9]{1,18})?$")]


class PositionLine(Strict):
    asset: Asset
    condition: Text
    market: Text | None
    outcome: Text | None
    state: Literal["OPEN", "REDEEMABLE", "CLOSED"]
    shares: Exact
    average: Exact
    entry_cost: Exact
    entry_fees: Exact
    current_value: Exact
    mark: Exact
    realized: Exact
    unrealized: Exact
    archived: bool


class Movement(Strict):
    reference: Annotated[str, Field(pattern="^[0-9a-f]{64}$")]
    transaction: Text
    occurred: Instant
    kind: Text
    market: Text | None
    condition: Text | None
    asset: Asset | None
    outcome: Text | None
    side: Literal["BUY", "SELL"] | None
    amount_usdc: Exact | None
    shares: Exact | None
    price: Exact | None


class Revision(Strict):
    observed: Instant
    prior: Movement
    current: Movement


Reason = Literal["terminal", "continuing", "interrupted", "ambiguous", "capacity"]
PAGE = 100


class HistoryPage(Strict):
    snapshot: Identifier
    index: Annotated[int, Field(ge=0, le=21474836)]


class Coverage(HistoryPage):
    through: Instant
    reason: Reason
    records: Annotated[int, Field(ge=0)]
    corrections: Annotated[int, Field(ge=0)]
    changes: Annotated[list[Revision], Field(max_length=PAGE)]


class Checkpoint(Strict):
    """Private scan metadata. Event bodies and revisions live in the indexed journal."""
    wallet: Address
    origin: Identifier
    snapshot: Identifier
    scan: Identifier
    start: int
    end: int
    observed: Instant
    cursor: Annotated[str, Field(min_length=1, max_length=4096)] | None
    visited: Annotated[list[str], Field(max_length=128)]
    fingerprint: str = ""
    witness: str | None = None
    reason: Reason
    records: int
    corrections: int


@dataclass
class Batch:
    state: Checkpoint
    rows: list[Movement]
    recent: list[Movement]
    resumed: bool
    paginated: bool = False
    head_cursor: str | None = None


def page_key(cursor):
    if cursor and len(cursor) <= 4096 and cursor.isprintable():
        return sha256(cursor.encode()).hexdigest()


def extend_fingerprint(digest, rows):
    for row in rows:
        digest = sha256((digest + row.reference).encode()).hexdigest()
    return digest


def epoch(value):
    instant = datetime.fromisoformat(value)
    if instant.tzinfo is None:
        reject()
    return int(instant.timestamp())


def decode_page(page, wallet, start, end):
    rows = []
    for item in page.items:
        if not item.wallet or item.wallet.lower() != wallet:
            reject()
        row = movement(item)
        if not row or not start <= epoch(row.occurred) <= end:
            return None
        rows.append(row)
    if len(rows) > PAGE or len({r.reference for r in rows}) != len(rows):
        return None
    return rows


async def catch_up(client, wallet, previous, observed, check, operation):
    """Budget four pages. During backfill reserve one for the independently advancing head."""
    now = epoch(observed)
    if previous:
        if (previous.wallet != wallet or not 1 <= previous.start <= previous.end <= now
                or epoch(previous.observed) > now):
            reject()
        state = previous.model_copy(deep=True)
        if not state.cursor:
            state.start = max(1, state.end - 86400) if state.reason == "terminal" else state.start
            if not state.witness:
                state.end = now
            state.visited, state.scan, state.fingerprint = [], str(uuid4()), ""
        state.observed = observed
    else:
        state = Checkpoint(wallet=wallet, origin=operation, snapshot=str(uuid4()), scan=str(uuid4()),
            start=1, end=now, observed=observed, cursor=None, visited=[], reason="interrupted",
            records=0, corrections=0)
    batch = Batch(state, [], [], bool(state.cursor))
    state.reason = "interrupted"
    head = now == state.end
    budget = 4
    if not head:
        budget -= 1
        try:
            async for page in activity_pages(client, wallet, state.end+1, now, None):
                check()
                rows = decode_page(page, wallet, state.end+1, now)
                batch.recent = rows or []
                head = (rows is not None and not page.limit_reached
                        and not page.has_more and page.next_cursor is None)
                if rows is not None and not page.limit_reached and page.has_more and page_key(page.next_cursor):
                    batch.head_cursor = page.next_cursor
                break
        except RequestRejectedError as error:
            if error.status in (401,403):
                raise
        except (TimeoutError, ConnectionError, PolymarketError):
            pass
    try:
        async for page in activity_pages(client, wallet, state.start, state.end, state.cursor):
            check()
            if page.limit_reached:
                state.reason = "capacity"
                break
            rows = decode_page(page, wallet, state.start, state.end)
            if rows is None:
                state.reason = "ambiguous"
                break
            cursor = page.next_cursor
            if not page.has_more:
                if cursor is not None:
                    state.reason = "ambiguous"
                    break
                batch.rows.extend(rows)
                state.cursor, state.visited = None, []
                state.reason = "terminal" if head else "continuing"
                break
            key = page_key(cursor)
            if not key or key in state.visited:
                state.reason = "ambiguous"
                break
            batch.rows.extend(rows)
            # Bound cursor metadata independently of the journal. Earlier economic
            # rows are still checked against the scan by their durable reference.
            state.visited = [*state.visited[-127:], key]
            state.cursor = cursor
            batch.paginated = True
            budget -= 1
            if not budget:
                state.reason = "continuing"
                break
    except RequestRejectedError as error:
        if error.status in (401,403):
            raise
        if error.status == 400:
            state.cursor, state.visited = None, []
    except (TimeoutError, ConnectionError, PolymarketError):
        pass
    return batch


def movement_key(wallet, transaction, kind, condition, asset, side, index=None):
    identity = (wallet.lower(), transaction.lower(), kind, condition, asset, side)
    if index is not None:
        identity += (index,)
    return sha256(json.dumps(identity, default=str).encode()).hexdigest()


def journal_rows(db, state, rows):
    """Keep earlier single-outcome references without booking an indexed copy."""
    keys = {row.reference for row in rows}
    families = defaultdict(list)
    for row in rows:
        if row.kind == "REDEEM":
            refs = tuple(movement_key(state.wallet, row.transaction, row.kind, row.condition,
                                      None, None, index) for index in (None, 0, 1))
            keys.update(refs)
            families[refs].append(row)
    prior = {ref:(event, version, scan) for ref,event,version,scan in db.execute(
        """SELECT reference,event,version,scan::text FROM account_history
           WHERE origin=%s AND current AND reference=ANY(%s)""", (state.origin, list(keys)))}
    blocked = set()
    for (legacy, left, right), group in families.items():
        incoming = {row.reference for row in group}
        if len(incoming) != len(group):
            blocked.update(incoming)
        elif legacy in incoming:
            # Losing an index cannot create another payment or overwrite a known leg.
            if (len(incoming) > 1 or left in prior or right in prior
                    or (legacy in prior and prior[legacy][0]["outcome"] != group[0].outcome)):
                blocked.update(incoming)
        elif legacy in prior:
            # A pre-index journal has at most one payment for this transaction
            # and condition. Only an unambiguous matching outcome can reuse it.
            event = prior[legacy][0]
            new = [row for row in group if row.reference not in prior]
            matches = [row for row in group if row.outcome and row.outcome == event["outcome"]
                       and row.occurred == event["occurred"]]
            if len(matches) == 1 and matches[0].reference not in prior:
                matches[0].reference = legacy
            elif new:
                blocked.update(incoming)
    return prior, blocked


def apply_batch(db, batch):
    """Publish a bounded batch and its cursor atomically under the account lock."""
    state = batch.state
    rows = batch.rows + batch.recent
    prior, collisions = journal_rows(db, state, rows)
    old = {row.reference for row in batch.rows}
    incoming = {}
    for row in rows:
        if row.reference in incoming:
            collisions.add(row.reference)
        incoming[row.reference] = row
    additions, unchanged, superseded = [], [], []
    for ref, row in incoming.items():
        event, version, scan = prior.get(ref, (None, 0, None))
        if (ref in collisions or (ref in old and scan == state.scan)
                or (event and event["occurred"] != row.occurred)):
            state.reason = "ambiguous"
            continue
        data = row.model_dump()
        if event == data:
            if ref in old and (state.cursor or batch.resumed):
                unchanged.append(ref)
            continue
        if event:
            superseded.append(ref)
        additions.append((state.origin,ref,version+1,epoch(row.occurred),state.observed,
                          Jsonb(data),state.scan if ref in old else None))
    if unchanged:
        db.execute("""UPDATE account_history SET scan=%s WHERE origin=%s AND current
                      AND reference=ANY(%s)""", (state.scan,state.origin,unchanged))
    if superseded:
        db.execute("""UPDATE account_history SET current=false WHERE origin=%s AND current
                      AND reference=ANY(%s)""", (state.origin,superseded))
    if additions:
        with db.cursor() as cursor:
            cursor.executemany("""INSERT INTO account_history
                (origin,reference,version,occurred,observed,event,scan,current)
                VALUES (%s,%s,%s,%s,%s,%s,%s,true)""", additions)
        state.snapshot = str(uuid4())
        state.records += len(additions)-len(superseded)
        state.corrections += len(superseded)
    # Cursors need not describe an immutable snapshot. Compare the ordered
    # identities across two bounded passes when collection spans pages.
    state.fingerprint = extend_fingerprint(state.fingerprint, batch.rows)
    if not state.cursor and state.reason in ("terminal","continuing"):
        # A multi-page head must not invalidate an independent archive pass.
        # Only a complete head may extend the archive's coverage in this transaction.
        through = epoch(state.observed) if state.reason == "terminal" else state.end
        if db.execute("""SELECT 1 FROM account_history WHERE origin=%s AND current AND
                occurred BETWEEN %s AND %s AND (occurred>%s OR scan IS DISTINCT FROM %s)
                AND reference<>ALL(%s) LIMIT 1""",
                (state.origin,state.start,through,state.end,state.scan,list(incoming))).fetchone():
            state.reason = "ambiguous"
        elif (batch.paginated or batch.resumed or state.witness) and state.witness != state.fingerprint:
            state.witness, state.reason = state.fingerprint, "continuing"
        elif state.reason == "continuing":
            # The archive is verified. Pin the next disjoint interval and reuse
            # its first page, including its identities for the independent pass.
            state.start, state.end = state.end+1, epoch(state.observed)
            state.scan, state.witness = str(uuid4()), None
            state.cursor = batch.head_cursor
            state.fingerprint = ""
            if state.cursor:
                state.visited = [page_key(state.cursor)]
                state.fingerprint = extend_fingerprint("", batch.recent)
                db.execute("""UPDATE account_history SET scan=%s WHERE origin=%s AND current
                              AND reference=ANY(%s)""",(state.scan,state.origin,[r.reference for r in batch.recent]))
        else:
            state.end, state.witness = through, None
    elif not state.cursor:
        state.witness = None
    if state.reason in ("ambiguous","capacity"):
        # Never silently step across an unverified interval.
        state.cursor, state.visited, state.witness = None, [], None


class PeriodRequest(Strict):
    operation: Identifier
    snapshot: Identifier
    start: Annotated[int, Field(ge=1,le=253402300799)]
    end: Annotated[int, Field(ge=2,le=253402300799)]
    search: Annotated[str, Field(max_length=64)]


class PeriodEntry(Strict):
    version: Annotated[int, Field(ge=1)]
    observed: Instant
    current: bool
    event: Movement


class ActivityTotal(Strict):
    kind: Text
    side: Literal["BUY","SELL"] | None
    records: int
    amount_usdc: Exact | None


class CashPeriod(Strict):
    """Only cash movements in a terminal, bounded provider ledger without inventory events."""
    basis: Literal["reported_cash_only"]
    opening_usdc: Exact
    closing_usdc: Exact
    external_usdc: Exact
    change_usdc: Exact
    income_usdc: Exact
    opening_records: int


class MarkedHolding(Strict):
    asset: Asset
    condition: Text
    shares: Exact
    entry_cost_usdc: Exact
    entry_fees_usdc: Exact
    opening_price: Exact
    closing_price: Exact


class MarkedPeriod(Strict):
    """The reported USDC ledger, never a mark of the owner's entire wallet."""
    basis: Literal["unchanged_open_inventory"]
    opening_records: int
    opening_cash_usdc: Exact
    closing_cash_usdc: Exact
    opening_usdc: Exact
    closing_usdc: Exact
    external_usdc: Exact
    income_usdc: Exact
    unrealized_change_usdc: Exact
    net_usdc: Exact
    holdings: Annotated[list[MarkedHolding], Field(min_length=1, max_length=4)]


@dataclass
class InventoryBasis:
    cash: CashPeriod
    buys: dict[str, list[Movement]]


def period_basis(db, state, interval, entries, trades):
    # The only eligible inventory is already open at the first boundary, with
    # every acquisition in the same journal. Never impute proceeds or average fees.
    if state.reason!="terminal" or interval.search.strip() or not 0<state.records<=512:
        return None
    prior = db.execute("""SELECT event FROM account_history
        WHERE origin=%s AND current AND occurred<%s
        ORDER BY occurred,reference LIMIT 513""",(state.origin,interval.start)).fetchall()
    if not prior or len(prior)>512:
        return None
    rows = [Movement.model_validate(event) for event, in prior]
    if rows[0].kind!="DEPOSIT":
        return None
    buys = defaultdict(list)
    opening = external = income = balance = Decimal(0)
    current = [e.event for e in reversed(entries) if e.current]
    if len(rows)+len(current)>state.records:
        return None
    if interval.end==state.end+1 and len(rows)+len(current)!=state.records:
        return None
    for i, event in enumerate(rows+current):
        if event.amount_usdc is None:
            return None
        amount = Decimal(event.amount_usdc)
        if event.kind=="TRADE":
            if (i>=len(rows) or event.side!="BUY" or not event.asset or not event.condition
                    or not event.shares or not event.price or Decimal(event.shares)<=0
                    or not 0<Decimal(event.price)<=1 or amount<=0):
                return None
            buys[event.asset].append(event)
            amount = -amount
        elif (event.side or event.asset or event.shares is not None or event.condition
              or event.price is not None or amount<0 or event.kind not in (
                  "DEPOSIT","WITHDRAWAL","REWARD","YIELD","MAKER_REBATE","TAKER_REBATE","REFERRAL_REWARD")):
            return None
        if event.kind=="WITHDRAWAL":
            amount = -amount
        balance += amount
        if not 0<=balance<10**20:
            return None
        if i<len(rows):
            opening = balance
        elif event.kind in ("DEPOSIT","WITHDRAWAL"):
            external += amount
        else:
            income += amount
    if balance-opening-external!=income or max(abs(external),income)>=10**20:
        return None
    if trades and not buys:
        return None
    if buys:
        if (len(buys)>4 or interval.end!=state.end+1 or interval.operation!=state.origin
                or state.cursor or state.witness or state.corrections):
            return None
        # A signer may account for only a subset of the wallet. Every signer
        # fill needs a distinct acquisition, even within a shared transaction.
        def purchase(row):
            return (row.transaction.lower(), row.asset, row.condition,
                    Decimal(row.shares), Decimal(row.price))

        remaining = Counter(purchase(event) for events in buys.values() for event in events)
        for leg in trades:
            if (leg.state!="CONFIRMED" or not leg.transaction or leg.side!="BUY"
                    or epoch(leg.matched)>=interval.start):
                return None
            key = purchase(leg)
            if not remaining[key]:
                return None
            remaining[key] -= 1
    cash = CashPeriod(basis="reported_cash_only",opening_usdc=exact(opening),closing_usdc=exact(balance),
        external_usdc=exact(external),change_usdc=exact(balance-opening),income_usdc=exact(income),
        opening_records=len(prior))
    return InventoryBasis(cash,dict(buys)) if buys else cash


def marked_period(basis, holdings):
    """Validate the join before valuing either boundary. All amounts are USDC."""
    if len(holdings)!=len(basis.buys) or {h.asset for h in holdings}!=basis.buys.keys():
        return None
    cash = basis.cash
    opening,closing = Decimal(cash.opening_usdc),Decimal(cash.closing_usdc)
    for h in holdings:
        rows = basis.buys[h.asset]
        size = Decimal(h.shares)
        cost,fees = Decimal(h.entry_cost_usdc),Decimal(h.entry_fees_usdc)
        if (any(r.condition!=h.condition for r in rows) or fees<0 or cost<=0
                or sum(Decimal(r.shares) for r in rows)!=size
                or sum(Decimal(r.shares)*Decimal(r.price) for r in rows)!=cost
                or sum(Decimal(r.amount_usdc) for r in rows)!=cost+fees
                or not 0<=Decimal(h.opening_price)<=1 or not 0<=Decimal(h.closing_price)<=1):
            return None
        # Acquisition cash already includes the disclosed fee. No second charge.
        opening += size*Decimal(h.opening_price)
        closing += size*Decimal(h.closing_price)
    net = closing-opening-Decimal(cash.external_usdc)
    change = net-Decimal(cash.income_usdc)
    return MarkedPeriod(basis="unchanged_open_inventory",opening_records=cash.opening_records,
        opening_cash_usdc=cash.opening_usdc,closing_cash_usdc=cash.closing_usdc,
        opening_usdc=exact(opening),closing_usdc=exact(closing),external_usdc=cash.external_usdc,
        income_usdc=cash.income_usdc,unrealized_change_usdc=exact(change),net_usdc=exact(net),
        holdings=holdings)


class ActivityPeriod(Strict):
    valuation: MarkedPeriod | None = None
    cash: CashPeriod | None = None
    interval: PeriodRequest
    through: Instant
    observed: Instant
    reason: Reason
    complete: bool
    records: int
    corrections: int
    entries: Annotated[list[PeriodEntry], Field(max_length=512)]
    totals: list[ActivityTotal]


def prepare_valuation(db, state, report, trades):
    with localcontext() as precision:
        precision.prec = 84
        basis = period_basis(db,state,report.interval,report.entries,trades)
    if isinstance(basis,InventoryBasis):
        return basis
    report.cash = basis
    return None


def period_report(db, state, interval, *, current_operation=None):
    """One indexed grant and cutoff. Never join signer trades or sum superseded versions."""
    # A renewed grant may own the retained public checkpoint. Only the authenticated
    # access reader can supply that grant. Storage always uses the checkpoint's origin.
    grant = state.origin if current_operation is None else current_operation
    if (interval.operation!=grant or interval.snapshot!=state.snapshot
            or not 0 < interval.end-interval.start <= 31*86400 or interval.end>state.end+1):
        reject()
    # Use history_page for the interval, then the primary key for those revisions only.
    # Bound materialization before fetching event bodies, including superseded evidence.
    heads = db.execute("""SELECT reference,version FROM account_history
        WHERE origin=%s AND current AND occurred>=%s AND occurred<%s
        ORDER BY occurred DESC,reference LIMIT 513""",
        (state.origin,interval.start,interval.end)).fetchall()
    expected = sum(version for _,version in heads)
    if expected>512:
        raise WorkspaceError(Failure.CONFLICT, "More than 512 activity versions. Choose a shorter period.")
    rows = db.execute("""SELECT reference,version,observed,current,event FROM account_history
        WHERE origin=%s AND reference=ANY(%s)
        ORDER BY occurred DESC,reference,version DESC LIMIT 513""",
        (state.origin,[ref for ref,_ in heads])).fetchall() if heads else []
    if len(rows)!=expected:
        reject()
    versions, entries, matched = {}, [], set()
    groups = defaultdict(list)
    needle = interval.search.strip().casefold()
    for reference, version, observed, current, raw in rows:
        event = Movement.model_validate(raw)
        if (reference!=event.reference or not interval.start<=epoch(event.occurred)<interval.end
                or current!=(reference not in versions) or versions.get(reference,version)!=version):
            reject()
        versions[reference]=version-1
        if current and any(needle in (value or "").casefold() for value in (
                event.market,event.kind,event.asset,event.side,event.transaction,event.condition,
                event.outcome,event.occurred)):
            matched.add(reference)
            groups[event.kind,event.side].append(event.amount_usdc)
        if reference in matched:
            entries.append(PeriodEntry(version=version,observed=stamp(observed),current=current,event=event))
    if any(versions.values()):
        reject()
    totals = []
    with localcontext() as precision:
        precision.prec = 48
        for (kind,side),values in groups.items():
            total = None if None in values else exact(sum(map(Decimal,values),Decimal(0)))
            totals.append(ActivityTotal(kind=kind,side=side,records=len(values),amount_usdc=total))
    return ActivityPeriod(interval=interval,through=stamp(datetime.fromtimestamp(state.end,UTC)),
        observed=state.observed,reason=state.reason,complete=state.reason=="terminal",
        records=len(matched),corrections=len(entries)-len(matched),entries=entries,totals=totals)


def history_page(db, state, result, index=0):
    offset = PAGE*index
    if offset and offset >= max(state.records,state.corrections):
        reject()
    rows = db.execute("""SELECT event FROM account_history WHERE origin=%s AND current
        ORDER BY occurred DESC,reference LIMIT %s OFFSET %s""",(state.origin,PAGE,offset)).fetchall()
    changes = db.execute("""SELECT c.observed,p.event,c.event FROM account_history c
        JOIN account_history p ON p.origin=c.origin AND p.reference=c.reference AND p.version=c.version-1
        WHERE c.origin=%s AND c.version>1 ORDER BY c.observed DESC,c.reference LIMIT %s OFFSET %s""",
        (state.origin,PAGE,offset)).fetchall()
    if (len(rows)!=min(PAGE,max(0,state.records-offset))
            or len(changes)!=min(PAGE,max(0,state.corrections-offset))):
        reject()
    result.update(movements=[Movement.model_validate(row[0]) for row in rows],
        activity_window=Coverage(through=datetime.fromtimestamp(state.end,UTC).isoformat(),
            reason=state.reason, snapshot=state.snapshot, index=index,
            records=state.records, corrections=state.corrections, changes=[
                Revision(observed=t.isoformat(),prior=a,current=b) for t,a,b in changes]))
    if state.reason=="terminal":
        result.update(coverage="complete", history_count=state.records)


class CopyLink(Strict):
    execution: Literal["isolated","live"] = "isolated"
    origin: Literal["copy"]
    opening: Identifier = None
    intent: Identifier
    draft: Identifier
    revision: SavedRevision
    leader: Address
    occurrence: Text
    run: Identifier
    fee: Exact


class ManualLink(Strict):
    execution: Literal["isolated","live"] = "isolated"
    origin: Literal["manual"]
    opening: Identifier = None
    run: Identifier = None
    intent: Identifier
    instruction: Identifier
    fee: Exact


class MakerExecution(Strict):
    order: VenueHash
    asset: Asset
    side: Literal["BUY", "SELL"]
    quantity: Exact
    price: Exact

    def effective(self, asset):
        return Decimal(self.price) if self.asset == asset else 1 - Decimal(self.price)


Components = Annotated[list[MakerExecution], Field(min_length=1, max_length=128)]


class TradeLeg(Strict):
    # Private counterparty evidence goes to reconciliation, never the wallet API.
    _components: list[MakerExecution] | None = PrivateAttr(default=None)

    trade: Text
    order: Text
    transaction: Text | None
    role: Literal["MAKER", "TAKER"]
    state: Text
    asset: Asset
    side: Literal["BUY", "SELL"]
    price: Exact
    shares: Exact
    matched: Instant
    updated: Instant
    fee_rate_bps: Exact | None
    receipt: CopyLink | ManualLink | None = None
    condition: Text | None = None
    outside: Literal["resting_maker"] | None = None


def resting_maker(leg, order, grant):
    """A separately authenticated resting maker order cannot be this IOC-only writer."""
    return (leg.role=="MAKER" and leg.state=="CONFIRMED" and leg.transaction
            and order.id==leg.order and order.order_type in ("GTC","GTD")
            and order.owner==grant.credentials.key and order.maker_address.lower()==grant.wallet
            and order.status in ("LIVE","MATCHED","CANCELED")
            and str(order.asset_id)==leg.asset and str(order.condition_id)==leg.condition
            and order.side==leg.side and order.price==Decimal(leg.price)
            and Decimal(leg.shares)<=order.size_matched<=order.original_size
            and order.created_at<=datetime.fromisoformat(leg.matched)<=datetime.fromisoformat(leg.updated))


def compatible_components(posting, asset, parts):
    """Old single-price postings can be corroborated without rewriting history."""
    if "components" in posting:
        return bool(parts) and posting["components"] == [p.model_dump() for p in parts]
    return not parts or all(p.asset == asset and p.effective(asset) == Decimal(posting["price"]) for p in parts)


def settlement_key(wallet, trade, order, asset, transaction, side, quantity, price, components=None):
    """Compare exact provider evidence to the current posting without caching another ledger."""
    if not transaction:
        reject()
    fields = [wallet, trade, order, asset, transaction, side,
              str(Decimal(quantity).normalize()), str(Decimal(price).normalize())]
    if components:
        fields.append(components)
    return sha256(json.dumps(fields, sort_keys=True, separators=(",",":")).encode()).hexdigest()


def settled_evidence(wallet):
    """Recompute the proof obligation from the same journal before giving a debit credit."""
    with connect() as db:
        history = postings(db,wallet)
        if not history:
            return {}
        transactions = {key:(asset,mapping) for key,asset,mapping in db.execute("""
            SELECT e.intent::text,i.approved#>>'{order,asset}',e.evidence->'transactions'
            FROM execution_events e JOIN execution_intents i ON i.id=e.intent AND i.wallet=e.wallet
            WHERE e.wallet=%s AND e.evidence->>'kind'='reconcile' AND e.evidence ? 'transactions'
            ORDER BY e.seq""",(wallet,))}
    result = {}
    for identity,rows in history.items():
        for trade,fill in rows.items():
            if fill["kind"]!="settled":
                continue
            asset,tx = transactions.get(identity,(None,{}))
            order = fill["venue_order"]
            require(asset and tx.get(trade) and (trade,order) not in result, "Settlement identity unavailable")
            digest = settlement_key(wallet,trade,order,asset,tx[trade],fill["side"],
                                                  fill["quantity"],fill["price"],fill.get("components"))
            result[trade,order] = digest,fill
    return result


def within_dispatch(leg, approved, dispatch):
    order = approved["order"]
    # A second-resolution match can overlap the dispatch millisecond.
    # A later settlement update cannot move the actual match into the window.
    venue = approved["venue"]
    match = datetime.fromisoformat(leg.matched)
    updated = datetime.fromisoformat(leg.updated)
    if match.tzinfo is None or updated.tzinfo is None or updated < match:
        return False
    matched_ms = epoch(leg.matched)*1000 + match.microsecond//1000
    last_ms = matched_ms if match.microsecond else matched_ms+999
    # Admission revalidates the route after the reservation. Its clock
    # advances independently of the immutable reviewed quote.
    route = RouteCheck.model_validate(dispatch["route_check"])
    if (order["time_in_force"]!="IOC" or leg.role!="TAKER"
            or not valid_dispatch(venue, dispatch["earliest"], dispatch["at"], route)
            or dispatch["writer"] != approved["writer"]
            or dispatch["at"] > last_ms or dispatch["at"] >= approved["mandate_expires_ms"]
            or matched_ms >= min(venue["expires_ms"],venue["route_expires_ms"],approved["mandate_expires_ms"])):
        return False
    return True


def receipt_for(leg, wallet, lifetime, evidence):
    """Only a unique settled posting and a matching original submission can name an origin."""
    if leg.state != "CONFIRMED" or not leg.transaction or len(evidence) != 1:
        return None
    identity, approved, events = evidence[0]
    try:
        subject, order = approved["subject"], approved["order"]
        if (approved["environment"] != "provider" or approved["wallet"] != wallet
                or subject["lifetime"] != lifetime or subject["wallet"] != wallet
                or order["id"] != identity or order["asset"] != leg.asset or order["side"] != leg.side):
            return None
        review, dispatch, settlement = events
        if not within_dispatch(leg,approved,dispatch):
            return None
        if (review["review"] != instance_stamp(lifetime, "provider-entry-v1", wallet, approved)
                or dispatch["client_id"] != identity or dispatch["generation"] != approved["generation"]
                or dispatch["grant_revision"] != approved["grant_revision"]
                or dispatch["signed"] != order["signed"] or dispatch["session"] != subject["session"]
                or settlement["kind"] != "settled" or settlement["side"] != leg.side
                or settlement["venue_order"] != leg.order or settlement["trade"] != leg.trade
                or settlement["transaction"] != leg.transaction
                or not compatible_components(settlement, leg.asset, leg._components)
                or Decimal(settlement["quantity"]) != Decimal(leg.shares)
                or Decimal(settlement["price"]) != Decimal(leg.price)):
            return None
        fee = Decimal(settlement["fee"])
        gross = Decimal(leg.shares)*Decimal(leg.price)
        if fee < 0 or Decimal(settlement["cost"]) != (gross+fee if leg.side == "BUY" else gross-fee):
            return None
        action = approved["source_action"]
        execution = "live" if approved.get("live") is True else "isolated"
        if approved["origin"] == "manual":
            instruction = approved["instruction"]
            if (instruction["id"] == action and instruction["wallet"] == wallet
                    and "draft" not in approved and "signal" not in approved["venue"]
                    and bool(instruction.get("opening"))==(leg.side=="SELL")):
                if leg.side=="SELL" and (order["signed"].get("unit")!="shares"
                        or instruction["opening"]==identity or not approved.get("run")):
                    return None
                return ManualLink(origin="manual",execution=execution,intent=identity,instruction=action,fee=exact(fee),
                    **({"opening":instruction.get("opening",identity),"run":approved["run"]}
                       if approved.get("run") else {}))
        elif approved["origin"] == "copy":
            draft, signal = approved["terms"], approved["venue"]["signal"]
            if leg.side=="SELL" and (not approved.get("opening") or
                    approved["opening"]!=approved.get("position_id") or order["signed"].get("unit")!="shares"):
                return None
            if (signal["id"] == action and signal["leader"] == draft["address"]
                    and draft["id"] == approved["draft"] and draft["revision"] == approved["revision"]
                    and terms_id(draft) == approved["terms_id"]):
                return CopyLink(origin="copy",execution=execution,intent=identity,draft=draft["id"],revision=draft["revision"],
                                **({"opening":approved["position_id"]} if approved.get("position_id") else {}),
                                leader=draft["address"], occurrence=action,
                                run=approved.get("strategy_run",approved["run"]), fee=exact(fee))
    except (KeyError, TypeError, ValueError, ArithmeticError, OSError, ValidationError, WorkspaceError):
        return None


def trace(db, wallet, lifetime, trades):
    if not trades:
        return
    keys = list({line.order for line in trades})
    # One snapshot. Ignore ambiguous, disputed or superseded legs, including a later void.
    rows = db.execute("""
        SELECT i.id::text, i.approved, a.evidence, d.evidence, f.evidence, proof.tx
        FROM execution_intents i
        JOIN execution_events a ON a.intent=i.id AND a.wallet=i.wallet AND a.reference='approved:'||i.id::text
        JOIN execution_events d ON d.intent=i.id AND d.wallet=i.wallet AND d.reference='dispatch:'||i.id::text
        JOIN execution_events f ON f.intent=i.id AND f.wallet=i.wallet AND f.evidence->>'kind'='settled'
        JOIN LATERAL (
            SELECT min(e.evidence#>>ARRAY['transactions',f.evidence->>'trade']) AS tx
            FROM execution_events e WHERE e.wallet=i.wallet AND e.intent=i.id AND e.seq>f.seq
              AND e.evidence->>'kind'='reconcile'
              AND e.evidence->>'venue_order'=f.evidence->>'venue_order'
            HAVING count(DISTINCT e.evidence#>>ARRAY['transactions',f.evidence->>'trade'])=1
        ) proof ON true
        WHERE i.wallet=%s AND i.approved#>>'{subject,lifetime}'=%s AND i.status='closed'
          AND i.approved->>'environment'='provider' AND f.evidence->>'venue_order'=ANY(%s)
          AND a.seq<d.seq AND d.seq<f.seq AND d.evidence->'native_client'='true'::jsonb
          AND EXISTS (SELECT FROM execution_events n WHERE n.intent=i.id AND n.wallet=i.wallet
            AND n.reference='acknowledged:'||i.id::text AND n.seq>d.seq AND n.seq<f.seq
            AND n.evidence->>'venue_order'=f.evidence->>'venue_order')
          AND EXISTS (SELECT FROM execution_events o WHERE o.intent=i.id AND o.wallet=i.wallet
            AND o.seq>d.seq AND o.evidence->>'kind'='order' AND o.evidence->>'terminal'='true'
            AND o.evidence->>'venue_order'=f.evidence->>'venue_order')
          AND NOT EXISTS (SELECT FROM execution_events n WHERE n.intent=i.id AND n.seq>f.seq
            AND n.evidence->>'trade'=f.evidence->>'trade'
            AND n.evidence->>'kind' IN ('void','fill','settled'))
    """, (wallet, lifetime, keys))
    indexed = defaultdict(list)
    for identity, approved, review, dispatch, settlement, transaction in rows:
        settlement["transaction"] = transaction
        indexed[settlement["venue_order"], settlement["trade"]].append(
            (identity, approved, [review, dispatch, settlement]))
    resting = [line.order for line in trades if line.outside]
    disputed = {row[0] for row in db.execute("""SELECT evidence->>'venue_order' FROM execution_events
        WHERE wallet=%s AND evidence->>'venue_order'=ANY(%s)""",(wallet,resting))} if resting else set()
    for line in trades:
        line.receipt = receipt_for(line, wallet, lifetime, indexed[line.order, line.trade])
        if line.outside and (line.order in disputed or line.receipt):
            line.outside = None


def reject():
    raise WorkspaceError(Failure.CONFLICT, "The statement could not be tied to the selected wallet.")


def exact(value: Decimal):
    if not value.is_finite() or abs(value) >= 10**20 or value.as_tuple().exponent < -18:
        raise WorkspaceError(Failure.UNAVAILABLE, "Unverified statement units.")
    return format(value, "f")


def stamp(value):
    if value.tzinfo is None:
        reject()
    return value.astimezone(UTC).isoformat()


def position(item):
    if item.current_size < 0:
        reject()
    return PositionLine(asset=str(item.asset_id), condition=str(item.condition_id), market=item.title,
                        outcome=item.outcome, state=item.status, shares=exact(item.current_size),
                        average=exact(item.avg_price), mark=exact(item.current_price),
                        entry_cost=exact(item.entry_cost_usdc), entry_fees=exact(item.entry_fees_usdc),
                        current_value=exact(item.current_value),
                        realized=exact(item.realized_pnl), unrealized=exact(item.unrealized_pnl),
                        archived=item.archived)


def movement(item):
    # The activity feed has no order ID or log index. A collision is a gap,
    # never evidence that two similar legs are one fill.
    def amount(name):
        value = getattr(item, name, None)
        return None if value is None else exact(value)

    if not item.timestamp or not item.transaction_hash or hasattr(item, "raw"):
        return None
    kind = str(item.type)
    asset = getattr(item, "asset_id", None)
    side = getattr(item, "side", None)
    condition = getattr(item, "condition_id", None)
    # A single redemption can pay several outcomes of the same condition.
    # The SDK exposes their indices, but no asset or order ID on these rows.
    index = getattr(item, "outcome_index", None) if kind == "REDEEM" else None
    if index not in (None, 0, 1):
        return None
    return Movement(reference=movement_key(item.wallet, item.transaction_hash, kind, condition, asset, side, index),
                    occurred=stamp(item.timestamp), transaction=item.transaction_hash, kind=kind,
                    market=getattr(item, "title", None), condition=condition,
                    asset=str(asset) if asset is not None else None, side=side,
                    outcome=getattr(item, "outcome", None), amount_usdc=amount("amount"),
                    shares=amount("shares"), price=amount("price"))


def component_value(value):
    # Decimal.normalize() applies the ambient precision before stripping zeros.
    require(value.is_finite() and value.as_tuple().exponent >= -18 and value < 10**20,
            "Unsupported maker precision")
    text = exact(value)
    return text.rstrip("0").rstrip(".") if "." in text else text


def taker_components(item, grant):
    """Project one authenticated binary trade before discarding counterparty details."""
    makers = getattr(item, "maker_orders", ())
    require(0 < len(makers) <= 128 and item.size > 0 and item.outcome.strip(), "Invalid maker coverage")
    asset = str(item.asset_id)
    parts = {}
    complement = None
    for maker in makers:
        same = str(maker.asset_id) == asset
        require(maker.order_id != item.taker_order_id and maker.order_id not in parts
                and maker.owner.strip() and maker.owner != grant.credentials.key
                and maker.maker_address.lower() != grant.wallet and maker.outcome.strip()
                and same == (maker.outcome == item.outcome) and same == (maker.side != item.side)
                and 0 < maker.price < 1 and maker.matched_amount > 0, "Inconsistent maker evidence")
        if not same:
            pair = str(maker.asset_id), maker.outcome
            require(complement is None or complement == pair, "Conflicting binary outcomes")
            complement = pair
        parts[maker.order_id] = MakerExecution(order=maker.order_id, asset=str(maker.asset_id),
            side=maker.side, quantity=component_value(maker.matched_amount), price=component_value(maker.price))
    components = [parts[key] for key in sorted(parts)]
    with localcontext() as context:
        context.prec = 84
        size = sum(Decimal(part.quantity) for part in components)
        require(size == item.size, "Incomplete maker coverage")
        gross = sum(Decimal(part.quantity) * part.effective(asset) for part in components)
        price = (gross / size).quantize(Decimal("0.000001"))
        # No rounded mean may establish a different settlement (e.g. 61/150).
        require(price * size == gross, "Unrepresentable weighted execution price")
    return price.normalize(), components


def legs(item, grant, *, venue_order=None, terminal_scan=False):
    components = None
    if item.trader_side == "TAKER":
        if item.owner != grant.credentials.key or item.maker_address.lower() != grant.wallet:
            reject()
        # Identify the wallet first. An unrelated taker's price is neither
        # evidence for this order nor an independently verifiable maker offset.
        if venue_order is not None and item.taker_order_id != venue_order:
            return
        # A failed trade has no debit. Keep its identity and terminal state
        # for duplicate and local confirmation checks without valuing it.
        # Retain aggregate activity for inspection. It cannot authorize a posting.
        if getattr(item, "maker_orders", ()) and not (terminal_scan and item.status == "FAILED"):
            price, components = taker_components(item, grant)
        rows = [(item.taker_order_id, item, item.size)]
    else:
        rows = [(leg.order_id, leg, leg.matched_amount) for leg in item.maker_orders
                if leg.maker_address.lower() == grant.wallet and leg.owner == grant.credentials.key]
        if not rows:
            reject()
    for order, leg, size in rows:
        rate = leg.fee_rate_bps
        if not 0 < leg.price < 1 or size <= 0 or (rate is not None and rate < 0):
            reject()
        result = TradeLeg(trade=item.id, order=order, transaction=item.transaction_hash, role=item.trader_side,
                       condition=str(item.condition_id) if getattr(item,"condition_id",None) else None,
                       state=item.status, asset=str(leg.asset_id), side=leg.side, price=exact(price if components else leg.price),
                       shares=exact(size), matched=stamp(item.matched_at), updated=stamp(item.updated_at),
                       fee_rate_bps=exact(rate) if rate is not None else None)
        result._components = components
        yield result


def statement_legs(item, grant):
    """A missing breakdown affects this trade and coverage, not adjacent rows."""
    try:
        yield from legs(item, grant)
    except Withheld:
        yield None


Feed = Literal["OPEN","REDEEMABLE","CLOSED","trades"]


class Continuation(Strict):
    feed: Feed
    token: Identifier
    index: Annotated[int, Field(ge=1)]


@dataclass(frozen=True)
class Window:
    """No client credentials or SDK objects. Resume after an entire physical page."""
    cursor: str | None = None
    cursors: frozenset = frozenset()
    seen: frozenset = frozenset()
    remainder: tuple = ()
    gaps: bool = False


async def collect(pages, check, project, identity, limit, prior=None, *, fingerprint=False, propagate=False):
    """Bound each visit, including when a single maker trade spans the display boundary."""
    window = prior or Window()
    rows = list(window.remainder)
    seen, cursors = set(window.seen), set(window.cursors)
    gaps, cursor = window.gaps, window.cursor
    if (limit is None or len(rows)<limit) and (cursor or not prior):
        try:
            async for page in pages:
                check()
                if page.limit_reached:
                    return rows[:limit], False, None
                for item in page.items:
                    for line in project(item):
                        key = identity(line) if line is not None else None
                        if key is None or key in seen:
                            gaps = True
                            continue
                        seen.add(key)
                        rows.append(line)
                cursor = page.next_cursor
                if not page.has_more:
                    gaps |= cursor is not None
                    cursor = None
                    break
                token = page_key(cursor) if fingerprint else cursor
                if not token or token in cursors:
                    gaps, cursor = True, None
                    break
                cursors.add(token)
                if (limit is not None and len(rows)>=limit) or len(cursors)-len(window.cursors)>=8:
                    break
            else:
                gaps, cursor = True, None
        except RequestRejectedError as error:
            if propagate or error.status in (401,403):
                raise
            if fingerprint and prior and error.status in (400,409,410,422):
                # Restart a rejected cursor without advancing the verified lower bound.
                return [],False,None
            if prior and (fingerprint or not rows):
                raise
            gaps = True
        except (TimeoutError,ConnectionError,PolymarketError):
            if propagate or prior and (fingerprint or not rows):
                raise
            gaps = True
    follow = None
    if cursor or limit is not None and len(rows)>limit:
        follow = Window(cursor,frozenset(cursors),frozenset(seen),tuple(rows[limit:]) if limit else (),gaps)
    return rows[:limit], not gaps and not follow, follow


async def wallet_pages(pages, check, wallet, *, state=None, prior=None, inventory=False):
    def checked(item):
        if not item.wallet or item.wallet.lower() != wallet:
            reject()
        # OPEN is a superset. Its redeemable rows belong to their own
        # independently paged view and cannot count again as open inventory.
        if state == "OPEN" and item.status == "REDEEMABLE":
            return
        if state and item.status != state:
            reject()
        yield position(item) if state else movement(item)

    rows, complete, follow = await collect(pages, check, checked,
        lambda row: row.asset if state else row.reference, None if inventory else 100 if state else 800, prior)
    return (rows,complete,follow) if state else (rows,complete)
