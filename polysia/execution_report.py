"""One read-only view over the account journal and explicitly linked simulation receipts."""
from collections import defaultdict
from decimal import Decimal
from typing import Annotated, Literal

from pydantic import WithJsonSchema

from polysia.account_access import Money, Time
from polysia.public_identity import market_facts, same_condition
from polysia.value_types import Identifier, ObservationId, Strict


class ExecutionProgress(Strict):
    outstanding: int
    oldest: Time | None
    latest: Time | None


def progress(db,wallet,entries,fills):
    pending = {key for key,_,status,_,_ in entries if status!="closed"}
    pending.update(i for i, trades in fills.items() if any(f["kind"] == "fill" for f in trades.values()))
    oldest,latest = db.execute("""SELECT
        min(booked_at) FILTER(WHERE evidence->>'kind'='approved' AND intent=ANY(%s::uuid[])),
        max(booked_at) FILTER(WHERE evidence->>'kind' IN ('order','reconcile','settled','void'))
        FROM execution_events WHERE wallet=%s""",(sorted(pending),wallet)).fetchone()
    return ExecutionProgress(outstanding=len(pending),oldest=oldest.isoformat() if oldest else None,
                    latest=latest.isoformat() if latest else None)


class ShadowReference(Strict):
    account: Identifier
    snapshot: ObservationId
    intent: Identifier


# Producers are closed over known causes. Older clients must still be able to
# verify the account envelope when a newer producer adds a comparison reason.
DifferenceCode = Annotated[
    Literal["capital", "currency", "fees", "timing", "reference_identity", "unverified_result",
            "depth_differs", "book_differs", "target_differs"],
    WithJsonSchema({"type":"string", "pattern":"^[a-z][a-z0-9_]{0,47}$"}),
]


class FillComparison(ShadowReference):
    engine: str
    fee_model: str
    quantity: Money
    matched: Money
    gross: Money
    fee: Money
    depth: Money
    at_ms: int
    difference_codes: list[DifferenceCode]


class DispatchWindow(Strict):
    earliest_ms: int
    latest_ms: int
    generation: int


class RevisionLink(Strict):
    posting: int
    reference: str
    change: Literal["resolution", "void"]


class PriceBasis(Strict):
    source_kind: Literal["BUY","SELL","TICK"]
    source_gross: str | None
    source_shares: str | None
    reference: Money
    book_ms: int
    tick: Money
    adverse_cents: str | None
    slippage_cents: str
    taker_rate: Money
    trigger_bid: Money | None


def price_basis(approval):
    from polysia.strategy_policy import source_terms
    venue = approval["venue"]
    signal,book = venue["signal"],venue["book"]
    rules = approval["terms"].get("rules",{})
    side = approval["order"]["side"]
    gross = shares = None
    if signal["side"]!="TICK":
        size,value = source_terms(signal)
        gross,shares = format(value,"f"),format(size,"f")
    copied = side=="BUY" or signal["side"]=="SELL" and approval["terms"]["policy"]=="exit_on_later_sale"
    return PriceBasis(source_kind=signal["side"],source_gross=gross,source_shares=shares,
                      reference=book["ask" if side=="BUY" else "bid"],book_ms=book["source_ms"],
                      tick=book["tick"],adverse_cents=rules.get("adverse_cents","0") if copied else None,
                      slippage_cents=rules.get("slippage_cents","0"),taker_rate=venue["fee_rate"],
                      trigger_bid=approval.get("trigger_bid"))


class SkippedSale(Strict):
    posting: int
    source_ms: int
    action: str
    sold: str
    before: str
    reason: str


class DecisionTrace(Strict):
    skipped_sales: list[SkippedSale]
    condition: str
    outcome_index: int
    source_action: str
    clock: str
    received_ms: int
    earliest_ms: int
    latest_ms: int
    depth: Money
    attempts: int
    admitted: DispatchWindow | None
    checked_at: Time | None
    corrections: list[RevisionLink]
    comparison: FillComparison | None
    reference_missing: bool


def observed_difference(left, right):
    """Second minus first for comparable covered results, otherwise name each blocker."""
    basis = ("subject", "period", "clock", "policy", "capital", "currency", "fees",
             "liquidity", "timing", "coverage")
    differences = [key for key in basis if left.get(key) is None or left[key]!=right.get(key)]
    if not left.get("revision") or not right.get("revision") or left["revision"]==right["revision"]:
        differences.append("reference_identity")
    if not all(item.get("complete") is True and item.get("value") is not None for item in (left,right)):
        differences.append("unverified_result")
    if differences:
        return None, differences
    return Decimal(right["value"]) - Decimal(left["value"]), []


def index_reference(request, config, state):
    """Verify one optional simulation and retain ambiguity for each journal key."""
    from polysia.joint_identity import snapshot_digest

    try:
        if snapshot_digest(request, config) != config.get("snapshot_sha256"):
            return None
        postings = {}
        for event in state["journal"]:
            kind = event["kind"]
            if kind not in ("approved", "matched"):
                continue
            intent = event["intent_id"] if kind == "approved" else event["order"]["id"]
            if isinstance(intent, str):
                key = kind, intent
                postings[key] = None if key in postings else event
        return request, config, postings
    except (KeyError, ValueError, TypeError, ArithmeticError, AttributeError):
        return None


def reference(approved, run, link, dispatch, settled):
    """Never infer a pair from a similar name, a wallet or the most recent run."""
    if not run:
        return None
    request, config, postings = run
    draft = approved["draft"]
    member = config["members"].get(draft)
    terms = approved["terms"]
    venue = approved["venue"]
    signal = venue["signal"]
    if (not member or config.get("snapshot_sha256")!=link["snapshot"]
            or member["revision"]!=approved["revision"] or member["leader"]!=terms["address"]
            or any(member.get(k)!=terms.get(k) for k in ("name","rules","sizing","entry_usd","budget_usd","policy"))):
        return None
    first = postings.get(("approved", link["intent"]))
    result = postings.get(("matched", link["intent"]))
    if not first or not result:
        return None
    index = first.get("event_index")
    events = request.get("events",[])
    if type(index) is not int or not 0<=index<len(events) or market_facts(events[index])!=market_facts(signal):
        return None
    order = result["order"]
    if (any(e["member"]!=draft or e["source_id"]!=signal["id"] for e in (first,result))
            or result["source_ms"]!=signal["source_ms"] or result["received_ms"]!=signal["received_ms"]
            or not same_condition(result["condition"],approved["condition"])
            or result["outcome_index"]!=signal["outcome_index"] or order["asset"]!=signal["asset"]
            or order["side"]!=signal["side"] or order["size"]!=first["size"]):
        return None
    fills = result["result"]["fills"]
    matched = sum((Decimal(f["size"]) for f in fills),Decimal(0))
    gross = sum((Decimal(f["size"])*Decimal(f["price"]) for f in fills),Decimal(0))
    if (result["booked_ms"] < signal["source_ms"]
            or matched>Decimal(order["size"]) or gross!=Decimal(result["gross_usd"])
            or Decimal(result["fee_usd"])<0):
        return None
    side = "ask" if order["side"]=="BUY" else "bid"
    book = order["book"]
    depth = book[side+"_size"]
    # Keep model and settlement P&L distinct. The unit and cash sources below
    # differ even if both fills have the same size, gross and numeric fee.
    basis = dict(subject=(draft,signal["id"]),period=signal["source_ms"],clock=signal.get("clock","recorded"),
                 policy=approved["terms_id"],coverage="single observed action")
    shadow = dict(basis,revision=link["intent"],liquidity=book,timing=(result["booked_ms"],)*2,
                  currency="simulated USD",capital=link["account"],fees=config["fee_model"],
                  complete=True,value=result["gross_usd"])
    live = dict(basis,revision=approved["order"]["id"],liquidity=venue["book"],
                timing=(dispatch.earliest_ms,dispatch.latest_ms) if dispatch else None,
                currency=approved["currency"],capital=approved["wallet"],fees=venue["fee_rate"],
                complete=settled is not None,value=settled)
    _, blocked = observed_difference(shadow,live)
    book_code = "depth_differs" if Decimal(depth)!=Decimal(venue["book"][side+"_size"]) else "book_differs"
    codes = [book_code if key=="liquidity" else key for key in blocked]
    if Decimal(order["size"])!=Decimal(approved["order"]["size"]):
        codes.append("target_differs")
    return FillComparison(**link,engine=config["engine"],fee_model=config["fee_model"],
        quantity=order["size"],matched=format(matched,"f"),gross=result["gross_usd"],
        fee=result["fee_usd"],depth=depth,at_ms=result["booked_ms"],difference_codes=codes)


def traces(db,wallet,rows,fills):
    """Batch by account. No provider, activation, engine work or per-row history queries."""
    history = defaultdict(list)
    for identity,seq,at,event in db.execute("""SELECT intent::text,seq,booked_at,evidence
           FROM execution_events WHERE wallet=%s AND intent IS NOT NULL AND evidence->>'kind' IN
           ('dispatch','reconcile','resolution','void','order','leader_sale') ORDER BY seq""",(wallet,)):
        history[identity].append((seq,at,event))
    links = {}
    for identity, approved, *_ in rows:
        raw = approved["venue"].get("shadow")
        if raw is not None:
            try:
                links[identity] = ShadowReference.model_validate(raw).model_dump()
            except ValueError:
                continue
    keys = {link["account"] for link in links.values()}
    runs = {key:index_reference(*run) for key,*run in db.execute("""SELECT id::text,request,config,state
        FROM shadow_shared_accounts WHERE id=ANY(%s::uuid[])""",(sorted(keys),))} if keys else {}
    output = {}
    for identity,approved,status,*_ in rows:
        venue = approved["venue"]
        signal = venue["signal"]
        link = links.get(identity)
        checks, sends, changes, skipped = [], [], [], []
        for seq,at,event in history[identity]:
            kind = event["kind"]
            if kind=="dispatch":
                sends.append(DispatchWindow(earliest_ms=event["earliest"],latest_ms=event["at"],
                                            generation=event["generation"]))
            elif kind=="leader_sale":
                source = event["signal"]
                skipped.append(SkippedSale(posting=seq,source_ms=source["source_ms"],action=source["id"],
                                          sold=source["shares"],before=source["before_shares"],reason=event["reason"]))
            elif kind in ("order","reconcile"):
                checks.append(at.isoformat())
            else:
                changes.append(RevisionLink(posting=seq,reference=event["conflict"] if kind=="resolution"
                                            else event["trade"],change=kind))
        pair = None
        if link:
            receipts = fills.get(identity, {}).values()
            settled = None
            if status=="closed" and all(row["kind"]!="fill" for row in receipts):
                settled = sum((Decimal(row["quantity"])*Decimal(row["price"])
                               for row in receipts if row["kind"]=="settled"),Decimal(0))
            try:
                pair = reference(approved,runs.get(link["account"]),link,sends[0] if sends else None,settled)
            except (KeyError,ValueError,TypeError,ArithmeticError,AttributeError):
                # A damaged optional simulation cannot conceal the account or its stop controls.
                pair = None
        output[identity] = DecisionTrace(condition=approved["condition"],outcome_index=signal["outcome_index"],
            source_action=signal["id"],clock=signal.get("clock","recorded"),received_ms=signal["received_ms"],
            earliest_ms=venue["earliest_ms"],latest_ms=venue["latest_ms"],
            depth=venue["book"]["ask_size" if signal["side"]=="BUY" else "bid_size"],
            attempts=len(sends),admitted=sends[0] if sends else None,checked_at=checks[-1] if checks else None,
            corrections=changes,skipped_sales=skipped,comparison=pair,
            reference_missing=venue.get("shadow") is not None and pair is None)
    return output
