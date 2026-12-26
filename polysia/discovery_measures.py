"""Bounded, supplied Predictions research. No account reads or simulation dispatch.

The issuer attests the opportunity manifest, matched peer contrasts and post-cost
contributions. Derive only what the receipts support. All cash and quantities
are integer millionths. The wire exposes the exact ratio operands, never floats.
"""
from collections import Counter
from datetime import UTC, datetime, timedelta
from hashlib import sha256
import os
from pathlib import Path
from operator import is_none
from typing import Annotated, Literal

from pydantic import ConfigDict, Field, ValidationError, WrapValidator

from polysia.errors import WorkspaceError, decode
from polysia.public_identity import token_id
from polysia.value_types import Address, Asset, ObservationId, Strict


type Key = Annotated[str, Field(pattern=r"^[a-zA-Z0-9._-]{1,64}$")]
type Condition = Annotated[str, Field(pattern=r"^0x[0-9a-f]{64}$")]
type Millis = Annotated[int, Field(gt=0, le=4102444800000)]
type Micro = Annotated[int, Field(ge=-10**18, le=10**18)]
type Units = Annotated[int, Field(ge=0, le=10**18)]
type Signed = Annotated[str, Field(pattern=r"^-?[0-9]{1,28}$")]
type Count = Annotated[int, Field(ge=0, le=512)]


def optional_evidence(value, validate):
    """Quarantine an invalid component, never trim it into a complete sample."""
    try:
        return validate(value)
    except ValidationError:
        return None


type Pair[T] = Annotated[list[T], Field(min_length=2, max_length=2)]
type Evidence[T] = Annotated[T | None, WrapValidator(optional_evidence)]


class Basis(Strict):
    start_ms: Millis
    end_ms: Millis
    terms: Key
    capital: Units
    currency: Literal["USD"]
    fees: Literal["net"]


class Contrast(Strict):
    event: Key
    excess: Micro  # Equal-event, matched difference per share, before ranking.


class Peer(Strict):
    events: Annotated[list[Contrast], Field(max_length=512)]
    lower: Micro  # Supplied lower bound from the same frozen comparison.


class Fill(Strict):
    id: Key
    asset: Asset
    side: Literal["BUY", "SELL"]
    at_ms: Millis
    order: Count
    quantity: Units
    principal: Units
    fee: Units
    rebate: Units
    transfers: Annotated[list[Micro], Field(min_length=1, max_length=16)]


class Market(Strict):
    condition: Condition
    # Incomplete histories still occupy their slot. Never assume a flat opening.
    outcomes: Pair[Asset] | None
    opening: Pair[Units] | None
    closing: Pair[Units] | None
    fills: Annotated[list[Fill], Field(min_length=1, max_length=512)]
    complete: bool


class WalletFills(Strict):
    address: Address
    markets: Evidence[Annotated[list[Market], Field(min_length=1,max_length=512)]]


class FillBatch(Strict):
    """Raw custody and transfer observations. No performance estimates or account balances in dollars."""
    method: Literal["predictions-fills.v1"]
    start_ms: Millis
    end_ms: Millis
    known_ms: Millis
    wallets: Annotated[list[WalletFills], Field(min_length=1,max_length=128)]


class Opportunity(Strict):
    decision: Key
    condition: Condition
    first_ms: Millis
    order: Count


class Contribution(Strict):
    decision: Key
    condition: Condition
    net: Micro | None
    # The follower issuer accounts for refusals as zero and discloses missed size.
    execution: Micro | None
    missed: Units


class UnverifiedDecision(Strict):
    # Identity is independent of the financial claim. A rejected payload
    # occupies the decision's slot, including for duplicate detection.
    model_config = ConfigDict(strict=True, extra="ignore")
    decision: Key


type Entry = Annotated[Contribution | UnverifiedDecision, Field(union_mode="left_to_right")]


class Account(Strict):
    id: Key
    address: Address
    basis: Basis
    # Reconciled contributions include attributed costs and terminal marks.
    entries: Annotated[list[Entry], Field(max_length=512)]
    # Independently proven opening balances and funding continuity by window.
    full_opening: bool
    recent_opening: bool


class Comparison(Strict):
    opportunities: Annotated[list[Opportunity], Field(min_length=1, max_length=512)]
    reference: Evidence[Account] = None
    follower: Evidence[Account] = None
    error_bound: Evidence[Units] = None


class Subject(Strict):
    address: Address
    peer: Evidence[Peer] = None
    markets: Evidence[Annotated[list[Market], Field(max_length=512)]] = None
    comparison: Evidence[Comparison] = None


class Study(Strict):
    method: Literal["predictions-replay.v1"]
    context: Key
    known_ms: Millis
    basis: Basis
    subjects: Annotated[list[Evidence[Subject]], Field(min_length=1, max_length=128)]


# One compact projection travels with the buyer through paging, lookup and saving.
class Percentage(Strict):
    numerator: Signed
    denominator: Signed


def percent(n, d):
    if n is not None and d is not None and int(d) > 0:
        return Percentage(numerator=str(int(n) * 100), denominator=str(d))


class PeerRank(Strict):
    score: Percentage
    below: Count
    tied: Count
    peers: Count
    events: Count
    survives: bool
    lower: Signed
    without_best: Signed


class Gap(Strict):
    rate: Percentage | None
    reference_id: Key | None
    follower_id: Key | None
    reference_capital: Signed | None
    follower_capital: Signed | None
    total: Count
    paired: Count
    reference: Signed | None
    follower: Signed | None
    difference: Signed | None
    execution: Signed | None
    missed: Signed | None
    floor: Signed | None
    status: Literal["matched", "basis", "opening", "coverage", "floor"]


class Inventory(Strict):
    efficiency: Percentage | None
    exposure: Percentage | None
    minimum: Percentage
    maximum: Percentage
    total: Count
    classified: Count
    overlapping: Count
    duration_ms: Annotated[int, Field(ge=0, le=512 * 4102444800000)]
    turnover: Signed | None
    net: Signed | None


class Qualification(Strict):
    state: Literal["waiting", "unknown", "confirmed", "failed", "expired"]
    reason: str
    selected_ms: Millis | None
    expires_ms: Millis | None
    events: Count
    delayed_net: Signed | None


class WalletInventory(Strict):
    address: Address
    source: ObservationId
    start_ms: Millis
    end_ms: Millis
    known_ms: Millis
    result: Inventory
    rebates: Signed | None = Field(default=None, exclude_if=is_none)
    gross_buys: Signed | None = Field(default=None, exclude_if=is_none)
    purchased_markets: Count | None = Field(default=None, exclude_if=is_none)


class Measures(Strict):
    method: Literal["predictions-replay.v1"]
    address: Address
    source: ObservationId
    context: Key
    terms: Key
    capital: Signed
    start_ms: Millis
    end_ms: Millis
    known_ms: Millis
    priority: PeerRank | None
    full: Gap | None
    recent: Gap | None
    inventory: Inventory | None


def rankings(subjects):
    """Rank the frozen cohort once, before identity tie-break or sample paging."""
    keys = {}
    residuals = {}
    for subject in subjects:
        peer = subject.peer
        if not peer or len(peer.events) < 2:
            continue
        values = [e.excess for e in peer.events]
        count = len(values)
        if len({e.event for e in peer.events}) != count or peer.lower * count > sum(values):
            continue
        residual = sum(values) - max(values)
        residuals[subject.address] = residual
        keys[subject.address] = (residual > 0, peer.lower, count)
    if len(keys) < 2:
        return {}
    below, seen = {}, 0
    ties = Counter(keys.values())
    for key in sorted(ties):
        below[key] = seen
        seen += ties[key]
    return {
        address: PeerRank(
            score=percent(2 * below[key] + ties[key] - 1, 2 * (seen - 1)),
            below=below[key], tied=ties[key], peers=seen, events=key[2],
            survives=key[0], lower=str(key[1]), without_best=str(residuals[address]),
        )
        for address, key in keys.items()
    }


def inventory(markets, basis, *, cash_known=True, unobserved=0):
    if not markets and not unobserved:
        return
    cash_known = cash_known and not unobserved
    classified = overlaps = duration = turnover = net = 0
    identities = Counter(fill.id for market in markets for fill in market.fills)
    conditions = Counter(m.condition for m in markets)
    assets = Counter(a for m in markets if m.outcomes for a in m.outcomes)
    for market in markets:
        pair = market.outcomes
        if (not market.complete or not market.opening or not market.closing or not pair
                or conditions[market.condition] != 1
                or any(not token_id(a) or assets[a] != 1 for a in pair)):
            cash_known = False
            continue
        held = list(market.opening)
        last = basis.start_ms
        elapsed = 0
        previous = None
        for fill in market.fills:
            position = (fill.at_ms, fill.order)
            if (not basis.start_ms <= fill.at_ms < basis.end_ms or not fill.quantity
                    or fill.asset not in pair or identities[fill.id] != 1
                    or previous is not None and position <= previous):
                cash_known = False
                break
            if all(held):
                elapsed += fill.at_ms - last
            last, previous = fill.at_ms, position
            i = pair.index(fill.asset)
            side = 1 if fill.side == "BUY" else -1
            held[i] += side * fill.quantity
            if held[i] < 0:
                cash_known = False
                break
            cash = sum(fill.transfers)
            if (cash != -side * fill.principal - fill.fee + fill.rebate
                    or fill.principal > fill.quantity):
                cash_known = False
            turnover += fill.principal
            net += cash
        else:
            if held != market.closing:
                cash_known = False
                continue
            if any(market.opening) or any(held):
                cash_known = False  # Unmarked boundary, not a return.
            if all(held):
                elapsed += basis.end_ms - last
            classified += 1
            overlaps += int(elapsed > 0)
            duration += elapsed
    total = len(conditions) + unobserved
    return Inventory(efficiency=percent(net, turnover) if cash_known else None,
                     exposure=percent(overlaps, classified), minimum=percent(overlaps, total),
                     maximum=percent(overlaps + total - classified, total),
                     total=total, classified=classified, overlapping=overlaps,
                     duration_ms=duration, turnover=str(turnover) if cash_known else None,
                     net=str(net) if cash_known else None)


def recent_markets(entries):
    first = {}
    for market, when, order in entries:
        stamp = when, order
        first[market] = min(first.get(market, stamp), stamp)
    return set(sorted(first, key=lambda k: (-first[k][0], first[k][1], k))[:20])


def gaps(subject, basis):
    """Use the first buy per condition, not the last fill or last profitable exit."""
    pair = subject.comparison
    if not pair:
        return None, None
    entries = pair.opportunities
    ids = {e.decision: e.condition for e in entries}
    if (len(ids) != len(entries) or not basis.capital
            or any(not basis.start_ms <= e.first_ms < basis.end_ms for e in entries)):
        return None, None
    recent = recent_markets((e.condition,e.first_ms,e.order) for e in entries)
    floor = None if pair.error_bound is None else str(max(1, pair.error_bound))

    def index(account):
        if (not account or account.address != subject.address or not account.basis.capital
                or account.basis.model_copy(update={"capital": basis.capital}) != basis):
            return None
        # Join by manifest identity before either window is evaluated.
        # Unknown keys cannot be localized. Known slots never borrow evidence.
        verified = {}
        for row in account.entries:
            key = row.decision
            if key not in ids:
                return None
            if (key in verified or not isinstance(row, Contribution)
                    or row.condition != ids[key] or row.net is None):
                verified[key] = None
            else:
                verified[key] = row
        return verified

    reference, follower = index(pair.reference), index(pair.follower)
    distinct = pair.reference and pair.follower and pair.reference.id != pair.follower.id

    def window(markets, opening):
        selected = [k for k, condition in ids.items() if condition in markets]

        def covered(rows, k):
            return rows is not None and rows.get(k) is not None

        def total(rows, account, key):
            if (not account or not getattr(account, opening)
                    or any(not covered(rows, k) or getattr(rows[k], key) is None for k in selected)):
                return None
            return str(sum(getattr(rows[k], key) for k in selected))

        a = total(reference, pair.reference, "net")
        c = total(follower, pair.follower, "net")
        comparable = (distinct and reference is not None and follower is not None
                      and pair.reference.basis == basis and pair.follower.basis == basis)
        paired = len(markets - {ids[k] for k in selected
                                if not covered(reference, k) or not covered(follower, k)}) if comparable else 0
        difference = None
        if not comparable:
            status = "basis"
        elif not getattr(pair.reference, opening) or not getattr(pair.follower, opening):
            status = "opening"
        elif a is None or c is None:
            status = "coverage"
        else:
            difference = str(int(a) - int(c))
            status = "matched" if floor and int(a) > int(floor) else "floor"
        return Gap(rate=percent(difference, a) if status == "matched" else None,
                   reference_id=pair.reference.id if reference is not None else None,
                   follower_id=pair.follower.id if follower is not None else None,
                   reference_capital=str(pair.reference.basis.capital) if reference is not None else None,
                   follower_capital=str(pair.follower.basis.capital) if follower is not None else None,
                   total=len(markets), paired=paired, reference=a, follower=c, difference=difference,
                   floor=floor, status=status,
                   execution=total(follower, pair.follower, "execution") if difference is not None else None,
                   missed=total(follower, pair.follower, "missed") if difference is not None else None)

    markets = set(ids.values())
    full = window(markets, "full_opening")
    if markets == recent and all(
        not account or account.full_opening == account.recent_opening
        for account in (pair.reference, pair.follower)
    ):
        return full, full
    return full, window(recent, "recent_opening")


def project(study, observed_ms, addresses):
    """A later correction cannot revise an earlier observation."""
    basis = study.basis
    if not basis.start_ms < basis.end_ms <= study.known_ms <= observed_ms:
        return {}
    counts = Counter(s.address for s in study.subjects if s)
    unique = [s for s in study.subjects if s and counts[s.address] == 1]
    order = rankings(unique)
    source = sha256(study.model_dump_json().encode()).hexdigest()
    results = {}
    for subject in unique:
        address = subject.address
        if address not in addresses:
            continue
        full, recent = gaps(subject, basis)
        result = Measures(method=study.method, address=address, source=source, context=study.context,
                          terms=basis.terms, capital=str(basis.capital), start_ms=basis.start_ms,
                          end_ms=basis.end_ms, known_ms=study.known_ms, priority=order.get(address),
                          full=full, recent=recent, inventory=inventory(subject.markets, basis))
        results[address] = result.model_dump()
    return results


def with_study(page):
    """Optional operator-supplied offline replay. Never mutate the shared provider cache."""
    name = os.environ.get("POLYSIA_DISCOVERY_STUDY")
    if not name or page["stale"]:
        return page
    path = Path(name)
    try:
        if not path.is_absolute() or not path.is_file():
            return page
        with path.open("rb") as stream:
            raw = stream.read(524289)
        if len(raw) > 524288:
            return page
        payload = decode(raw.decode("utf-8"))
        cutoff = datetime.fromisoformat(page["observed_at"])
        if cutoff.tzinfo is None:
            return page
        elapsed = cutoff - datetime(1970, 1, 1, tzinfo=UTC)
        observed = elapsed // timedelta(milliseconds=1)
        buyers = {r["address"] for r in page["rows"] if r["side"] == "BUY"}
        if isinstance(payload,dict) and payload.get("method")=="predictions-fills.v1":
            batch=FillBatch.model_validate(payload)
            if not batch.start_ms < batch.end_ms <= batch.known_ms <= observed:
                return page
            identities=Counter(w.address for w in batch.wallets)
            receipts={}
            for w in batch.wallets:
                if w.address in buyers and identities[w.address]==1 and w.markets:
                    result = inventory(w.markets, batch)
                    rebates = sum(f.rebate for m in w.markets for f in m.fills) if result.net is not None else None
                    receipts[w.address]=WalletInventory(address=w.address,source=sha256(raw).hexdigest(),
                        start_ms=batch.start_ms,end_ms=batch.end_ms,known_ms=batch.known_ms,
                        rebates=str(rebates) if rebates is not None else None, result=result).model_dump()
            return dict(page,wallet_receipts=receipts) if receipts else page
        results = project(Study.model_validate(payload), observed, buyers)
    except (OSError, ValidationError, ValueError, WorkspaceError):
        return page
    return dict(page, studies=results) if results else page
