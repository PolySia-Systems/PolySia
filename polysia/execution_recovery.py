"""Private stopped-source receipts. Only the operator's recovery transaction imports them."""
from collections import defaultdict
from decimal import Decimal as D
from uuid import UUID

from psycopg import Error as DatabaseError
from psycopg.types.json import Jsonb

from polysia import execution as orders, execution_orders as desk, read_limits
from polysia.account_access import Access, Subject
from polysia.execution import require


def ledger(db, *, lock=True, wallet=None):
    suffix = " FOR UPDATE" if lock else ""
    where, params = (" WHERE wallet=%s",(wallet,)) if wallet else ("",())
    accounts = [row for row, in db.execute(
        "SELECT to_jsonb(a) FROM execution_accounts a" + where + " ORDER BY wallet" + suffix,params)]
    intents = [row for row, in db.execute("""
        SELECT (to_jsonb(i) - 'claim_scope') || jsonb_build_object('reserve',reserve::text)
        FROM execution_intents i""" + where + " ORDER BY id" + suffix,params)]
    events = [row for row, in db.execute("SELECT to_jsonb(e) FROM execution_events e" + where + " ORDER BY seq",params)]
    return dict(accounts=accounts, intents=intents, events=events)


def maintenance_receipt(db, actor, subject):
    """Disconnect always wins. Only replayed, settled, flat accounts earn maintenance clearance."""
    try:
        with db.transaction():
            _prove_flat(db,actor,subject)
    except (DatabaseError,ValueError,TypeError,KeyError,AttributeError,ArithmeticError,IndexError):
        # A failed proof leaves the host and application maintenance gates closed.
        return


def _prove_flat(db, actor, subject):
    data = ledger(db,wallet=subject.wallet)
    if not data["accounts"]:
        return
    account, = data["accounts"]
    policy = account["policy"]
    if (policy.get("environment")!="provider" or not account["stopped"] or account["owner_ref"]!=actor
            or account["lifetime"]!=subject.lifetime or not data["events"]
            or data["events"][-1]["evidence"]["kind"]=="flat"):
        return
    grants = {op:(actor,raw) for op,raw in db.execute("""SELECT operation::text,evidence FROM account_access
        WHERE wallet=%s AND actor=%s AND lifetime=%s""",(subject.wallet,actor,subject.lifetime))}
    last = data["events"][-1]["seq"]
    evidence = dict(kind="flat",mandate=policy["reference"],revision=account["revision"],after=last)
    reference = "flat:"+str(last)
    data["events"].append(dict(wallet=subject.wallet,seq=last+1,reference=reference,intent=None,evidence=evidence))
    verify(db,data,subject.lifetime,0,grants)
    orders.record(db,subject.wallet,reference,evidence)


def commitment(row, events, venues):
    """Derive the balance from the dispatch and absolute venue evidence, never the saved status."""
    approval = row["approved"]
    order = approval["order"]
    key = row["id"]
    provider = approval.get("environment")=="provider"
    binding = ack = None
    dispatched = native = latest = conflict = None
    correcting = corrected_native = False
    fills, posted, transactions = {}, {}, {}
    first_transactions = {}
    resolution_operation = None
    for entry in events:
        kind = entry["kind"]
        if resolution_operation:
            require(kind == "reconcile" and entry["operation"] == resolution_operation
                    and all(entry.get("transactions", {}).get(k) == tx for k, tx in first_transactions.items()),
                    "Missing correction transaction")
            first_transactions.clear()
            resolution_operation = None
        if kind == "dispatch":
            route = entry["route_check"]
            require(not dispatched and entry["generation"] == approval["generation"]
                    and D(entry["quantity"]) == D(order["size"]) and D(entry["price"]) == D(order["limit"])
                    and not route["blocked"] and route["route"] == approval["venue"]["route"],
                    "Dispatch differs from the original order.")
            if entry.get("native_client"):
                require(provider and D(entry["cash"])>=0 and D(entry["shares"])>=0
                        and D(entry["cash"])>=D(entry["available"]),
                        "Unverified dispatch balance")
            dispatched = entry
            continue
        require(dispatched, "Missing dispatch.")
        if conflict and kind in ("fill", "settled", "void", "order"):
            correcting = True
        if kind == "acknowledged":
            require(provider and dispatched.get("native_client") is True and ack is None and native is None,
                    "Duplicate or late native identity")
            ack = desk.NativeAcknowledgment.model_validate({k:v for k,v in entry.items() if k!="kind"})
            orders.check_native_link(entry,approval,ack.venue_order)
        elif kind in ("native","native_correction"):
            if kind == "native_correction":
                require(provider and binding and conflict and not corrected_native
                        and entry["conflict"]==conflict["reference"] and binding.venue_order==entry["venue_order"],
                        "Unverified native correction")
                correcting = corrected_native = True
            else:
                require(native is None, "Duplicate native receipt.")
            if provider:
                binding = desk.NativeLink.model_validate({k:v for k,v in entry.items() if k not in ("kind","conflict")})
                orders.check_native_link(entry,approval,binding.venue_order)
                require(not dispatched.get("native_client") or ack and ack.venue_order==binding.venue_order,
                        "Native order identity missing or changed")
                if binding.result.recovered:
                    require(ack and dispatched.get("native_client") and (kind=="native" or
                            corrected_native and conflict["native"]==binding.model_dump()),
                            "Missing original adapter acceptance")
            native = orders.native_fills(approval, entry)
        elif kind in ("fill", "settled", "void"):
            trade = entry["trade"]
            if "correction" in entry:
                prior = fills.get(trade)
                require(provider and kind == "settled" and corrected_native and binding.result.recovered
                        and conflict["reference"] == entry["correction"] and prior
                        and prior["kind"] in ("fill", "settled")
                        and entry["venue_order"] == prior["venue_order"] == binding.venue_order
                        and D(entry["quantity"]) == D(prior["quantity"]) and entry.get("components")
                        and prior.get("correction") != entry["correction"]
                        and (trade in transactions) == (prior["kind"] == "settled"),
                        "Unverified settlement correction")
                if prior["kind"] == "fill":
                    tx = conflict.get("reported_transactions", {}).get(trade)
                    require(tx and trade not in first_transactions, "Missing first settlement transaction")
                    first_transactions[trade] = tx
            if kind == "fill" or "correction" in entry:
                fill = (desk.StoredExecution if provider else orders.MatchedTrade).model_validate(entry)
                values = D(fill.quantity), D(fill.price), D(fill.fee)
                require(native is not None and ("correction" in entry or trade not in fills)
                        and fill.side == order["side"]
                        and orders.trade_cost(order, *values, components=fill.components if provider else None)
                        == D(fill.cost), "Invalid posting.")
                posted[trade] = values
            else:
                require(fills.get(trade) == dict(entry, kind="fill"), "Missing or repeated trade.")
            fills[trade] = entry
        elif kind=="reconcile" and "transactions" in entry:
            require(provider and ack and binding and entry["venue_order"]==binding.venue_order
                    and entry["transactions"] and all(
                        fills[k]["kind"]=="settled" and isinstance(tx,str) and tx
                        and transactions.setdefault(k,tx)==tx for k,tx in entry["transactions"].items()),
                    "Unverified settlement transaction")
        elif kind == "order":
            venue = entry["venue_order"]
            require((binding and binding.venue_order==venue) if provider else orders.canonical_id(venue),
                    "Invalid venue order")
            require(venues.setdefault(venue, key) == key and type(entry["terminal"]) is bool
                    and (not latest or latest["venue_order"] == venue and (not latest["terminal"]
                        or entry["terminal"] and (corrected_native or D(latest["cumulative"]) == D(entry["cumulative"]))))
                    and D(entry["cumulative"]) == sum(D(f["quantity"]) for f in fills.values()),
                    "Inconsistent absolute order coverage.")
            orders.verify_coverage(native, posted, entry["terminal"],
                                   venue=venue if binding and not binding.result.recovered else None)
            orders.remaining_signed(approval, posted)
            latest = entry
        elif kind == "conflict":
            require(not correcting and not (conflict and conflict["requires_resolution"]),
                    "Cannot replace unresolved conflict")
            if provider and "native" in entry:
                require(entry.get("changed_link",False) == bool(binding and binding.model_dump()!=entry["native"]),
                        "Misclassified native contradiction")
            conflict = entry
        elif kind == "resolution":
            require(latest and conflict and conflict["reference"] == entry["conflict"],
                    "Unknown dispute resolution.")
            if provider and ("native" in conflict or corrected_native):
                reply = orders.ProviderReadback.model_validate(entry["reported"])
                require(reply.scope==(approval["wallet"],approval["subject"]["session"],key)
                        and reply.conclusive and reply.asset==order["asset"]
                        and orders.same_condition(reply.condition,approval["condition"])
                        and reply.venue_order==binding.venue_order==conflict["native"]["venue_order"]
                        and (not conflict["requires_resolution"] or reply.resolves==entry["conflict"])
                        and reply.terminal==latest["terminal"] and D(reply.cumulative)==D(latest["cumulative"])
                        and len(reply.fills)==len(posted)
                        and {f.trade:(D(f.size),D(f.price),D(f.fee)) for f in reply.fills}==posted,
                        "Resolution differs from the original order")
                if first_transactions:
                    resolution_operation = entry.get("operation")
                    require(resolution_operation, "Missing settlement operation")
                if corrected_native:
                    require(reply.terminal and reply.resolves==entry["conflict"] and all(
                        (f.state=="confirmed" and f.balance_verified and fills[f.trade]["kind"]=="settled"
                         and orders.access.ledger.compatible_components(fills[f.trade], order["asset"],
                                                                      reply.components.get(f.trade)))
                        or (f.state=="failed" and fills[f.trade]["kind"]=="void") for f in reply.fills),
                        "Correction missing settlement evidence")
                orders.verify_coverage(native, posted, reply.terminal,
                                       venue=binding.venue_order if not binding.result.recovered else None)
            conflict = None
            correcting = corrected_native = False
        else:
            require(kind in ("leader_sale", "reconcile"), "Unexpected execution evidence.")
    require(not correcting and not first_transactions, "Missing dispute resolution.")
    require(native is not None and (latest or not fills), "Missing native or order receipt.")
    terminal = latest and latest["terminal"]
    if approval.get("live") and terminal:
        require(ack and binding and set(transactions)=={k for k,f in fills.items() if f["kind"]=="settled"},
                "Unverified venue custody")
    if binding and binding.result.recovered:
        require(terminal and set(transactions)==set(native) and all(f["kind"]=="settled" for f in fills.values())
                and all(not f.components or orders.access.ledger.compatible_components(
                        fills[f.trade_id], order["asset"], f.components) for f in binding.result.fills),
                "Incomplete recovered execution")
    require(not latest or (all(f["venue_order"] == latest["venue_order"] for f in fills.values())
            and D(latest["cumulative"]) == sum(D(f["quantity"]) for f in fills.values())),
            "Posted trades differ from order evidence.")
    cost = sum((D(f["cost"]) for f in fills.values()), D(0))
    require(order["side"] == "SELL" or cost <= D(approval["reserve"]), "Excess cost.")
    status, balance = orders.readback_balance(approval, cost, terminal, fills,
                                             any(f["kind"] == "fill" for f in fills.values()))
    return "disputed" if conflict else status, balance, fills


def verify_admissions(events, intents, grant):
    """Apply the original ceilings in journal order, before a later fill can release capacity.

    Keep the bounded BUY set and only outstanding reductions. Closed sales contribute
    proceeds to turnover and reduce open units, never the cumulative BUY spend.
    """
    active, terminal, disputed, triggers = {}, set(), set(), {}
    sales, targets = defaultdict(orders.SaleHistory), {}
    claims = defaultdict(set)
    fills, sold = defaultdict(dict), defaultdict(D)
    closed_fees = closed_turnover = D(0)
    for row in events:
        key, entry = row["intent"], row["evidence"]
        kind = entry["kind"]
        if kind in ("control", "withheld"):
            for cancelled in entry["withheld"] if kind == "control" else [key]:
                *_, approval = active.pop(cancelled)
                if not orders.retained_reduction(approval):
                    claims[approval["draft"]].difference_update(orders.policy.action_keys(approval["venue"]["signal"]))
            if kind == "control" and entry["request"]["action"] == "tighten":
                grant = grant.model_copy(update={"maximum":entry["request"]["maximum"]})
            continue
        a = intents[key]["approved"]
        order = a["order"]
        sale = order["side"] == "SELL"
        reserve, charge = D(a["reserve"]), D(a["max_fee"])
        if kind in ("approved", "dispatch", "leader_sale"):
            # Only dispatch replaces its own reservation. An observation must
            # see its opening, including unsettled fills and earlier reductions.
            others = [r for i, r in active.items() if kind != "dispatch" or i != key]
            lots = orders.inventory_by_opening(others, fills)
            for opening, lot in lots.items():
                if opening in sold:
                    lot.sold += sold[opening]
                    lot.reducing = True
            if kind == "leader_sale":
                signal = orders.SourceTrade.model_validate(entry["signal"]).model_dump(exclude_unset=True)
                orders.claim_source(claims[a["draft"]], signal, others)
                lot = orders.reduction_lot(lots, key, a["draft"], signal)
                require(a["terms"].get("rules", {}).get("fraction_sold") and signal["side"] == "SELL"
                        and a["terms"]["policy"] == orders.policy.EXIT_ON_LATER_SALE and key not in triggers
                        and signal["received_ms"] < grant.expires_ms
                        and signal["received_ms"] - signal["source_ms"] <= orders.pricing.MAX_DELAY_MS,
                        "Unverified deferred sale")
                sales[key].add(signal, lot.purchased)
                continue
            venue = orders.Venue.model_validate(a["venue"])
            if kind == "approved":
                # The claim survives closure. Dispatch rechecks the same
                # immutable approval, never a second claim on its own source.
                orders.claim_source(claims[a["draft"]], a["venue"]["signal"], others)
            else:
                # The receiver waits after approval. Recheck the recorded clock
                # against the same source, book, policy and grant at handoff.
                venue = venue.model_copy(update={"earliest_ms":entry["earliest"], "latest_ms":entry["at"]})
            if sale:
                size = D(order["size"])
                lot = orders.reduction_lot(lots, a["opening"], a["draft"], a["venue"]["signal"])
                require(0 < size <= lot.remaining and a["position_before"] == lot.basis()
                        and D(a["owned"]) == lot.remaining and not reserve, "Unverified reduction inventory")
                def target():
                    if kind == "approved":
                        targets[key] = sales[a["opening"]].add(a["venue"]["signal"], lot.purchased)
                    return targets[key]

                quantity, limit, fee, trigger, bid = orders.reduction_cost(
                    lot, a["venue"]["signal"], order["book"], venue, triggers.get(a["opening"]), target)
                require((size, D(order["limit"]), charge) == (quantity, limit, fee),
                        "Unverified reduction quantity, limit or fee")
                require((a["protective"], a["trigger_bid"], a["exit_reason"]) ==
                        (bool(trigger), bid, trigger or "later leader sale"), "Unverified reduction trigger")
                if trigger:
                    triggers.setdefault(a["opening"], (trigger, bid))
                orders.check_limits(grant, True, size, charge, used=None,
                    traded=closed_turnover + orders.turnover(others, fills),
                    fees=closed_fees + sum(D(r[-1]["max_fee"]) for r in others))
            else:
                used = sum((orders.commitment(i, r, fills) for i, _, _, r, _ in others), D(0))
                size, limit, debit, fee, window = orders.entry_cost(grant, a["terms"], venue, others, fills, lots,
                    D(a["available"]), used, closed_turnover=closed_turnover, closed_fees=closed_fees)
                opening, basis = orders.entry_opening(lots, order["asset"], a["terms"], a["terms_id"],
                                                      sales.keys() | triggers.keys())
                require(a["position_id"] == (opening or key) and a.get("position_before") == basis,
                        "Unverified entry inventory")
                require(a["window"] == window and (D(order["size"]), D(order["limit"]), reserve, charge)
                        == (size, limit, debit, fee),
                        "Unverified original commitment")
            status = "reserved" if kind == "approved" else "uncertain"
        elif kind in ("fill", "settled", "void", "order", "conflict", "resolution"):
            trades = fills[key]
            if kind in ("fill", "settled", "void"):
                trades[entry["trade"]] = entry
            elif kind == "order" and entry["terminal"]:
                terminal.add(key)
            elif kind == "conflict":
                disputed.add(key)
                if sale and key not in active:
                    closed_fees -= charge
                    sold[a["opening"]] -= sum(D(f["quantity"]) for f in trades.values() if f["kind"] == "settled")
                    closed_turnover -= orders.turnover([(key, a["draft"], "closed", D(0), a)], fills)
            elif kind == "resolution":
                disputed.remove(key)
            cost = sum((D(f["cost"]) for f in trades.values()), D(0))
            status, reserve = orders.readback_balance(a, cost, key in terminal, trades,
                                                      any(f["kind"] == "fill" for f in trades.values()))
            if key in disputed:
                status = "disputed"
        else:
            continue
        current = key, a["draft"], status, reserve, a
        if sale and status == "closed":
            # Absolute terminal observations may repeat. Only a transition out
            # of active inventory realizes the sale, including after a dispute.
            if active.pop(key, None) is None:
                continue
            closed_fees += charge
            sold[a["opening"]] += sum(D(f["quantity"]) for f in fills[key].values() if f["kind"] == "settled")
            closed_turnover += orders.turnover([current], fills)
        else:
            active[key] = current


def provider_claim(a, intent, key, grant, subject, owner, receipts, control, generation, entry, held):
    """Validate the immutable instruction and its units. Restoration cannot re-arm a receiver."""
    orders.verify_ownership(a,key,subject,owner,grant)
    draft, order, venue = intent["draft"], a["order"], a["venue"]
    quote = orders.ImmediateQuote.model_validate({k:v for k,v in venue.items() if k != "signal"})
    recorded = Subject.model_validate(a["subject"])
    require(recorded.model_copy(update={"revision":subject.revision})==subject
            and 0<recorded.revision<subject.revision and a["wallet"]==grant.wallet
            and a["environment"]=="provider" and a["mode"]=="live" and a["currency"]=="pUSD"
            and (not grant.monitor or a["writer"]==grant.monitor)
            and a["grant_revision"]==owner.operation and a["mandate"]==grant.reference and a["run"]==grant.run
            and a.get("mandate_expires_ms",grant.expires_ms)==grant.expires_ms
            and ("writer" not in a or orders.canonical_id(a["writer"]))
            and a["control"]==entry["control"]==control and a["generation"]==generation==quote.generation
            and a["source_action"]==intent["source_action"] and order["id"]==key
            and a["release"]["source_revision"]==grant.revision
            and entry["review"]==orders.approval_stamp(subject.lifetime,a), "Invalid provider approval")
    orders.check_dispatch(venue,quote.earliest_ms,quote.latest_ms,quote.restriction)
    prices, issue = orders.pricing.book_prices(order["book"],one_sided=False)
    require(not issue and quote.route==grant.route and 0<grant.activation_ms<=quote.earliest_ms<=quote.latest_ms<grant.expires_ms
            and order["book"]["source_ms"]<=order["book"]["received_ms"]<=quote.earliest_ms
            and quote.latest_ms-order["book"]["source_ms"]<=orders.pricing.MAX_DELAY_MS
            and quote.book.model_dump(exclude_unset=True)==order["book"]
            and quote.asset==order["asset"] and (quote.asset in grant.assets or grant.admitted(a))
            and orders.condition_key(quote.condition)==order["condition"]==a["condition"]
            and order["protocol"]==quote.protocol and order["neg_risk"] is quote.neg_risk
            and order.get("opposite_asset")==quote.opposite_asset
            and (quote.opposite_asset is None or (orders.token_id(quote.opposite_asset)
                 and quote.opposite_asset!=quote.asset and quote.maker_rebate is not None
                 and 0<=D(quote.maker_rebate)<=1))
            and order["fee_rate"]==quote.fee_rate and order["tick"]==order["book"]["tick"]
            and order["minimum"]==order["book"]["minimum"],"Invalid provider market")
    size,limit = D(order["size"]),D(order["limit"])
    _,amount = orders.signed_quantity(a)
    sale = order["side"]=="SELL"
    fee = (orders.maximum_fee(size,limit,D(quote.fee_rate),True) if sale else
           (amount*D(quote.fee_rate)).quantize(orders.pricing.MICRO,rounding="ROUND_CEILING"))
    require(fee==D(a["max_fee"]) and 0<=D(quote.fee_rate)<=1
            and (D(a["reserve"])==0 and orders.sale_opening(a) and 0<limit<=prices["bid"] if sale else
                 amount+fee==D(a["reserve"])<=D(a["available"]) and prices["ask"]<=limit<1 and not orders.sale_opening(a))
            and size>=D(order["minimum"]) and limit%D(order["tick"])==0, "Invalid provider economics")
    if draft is None:
        manual = orders.manual_terms(a)
        require(a["origin"]=="manual" and "draft" not in a and "signal" not in venue and grant.manual
                and manual.id==a["source_action"] and manual.wallet==grant.wallet
                and manual.asset==quote.asset and D(manual.nominal)==size and D(manual.limit)==limit
                and "opening" not in a and (fee<=D(manual.maximum_fee) if sale else amount+fee<=D(manual.maximum)),
                "Invalid manual order")
        return "manual",manual.id
    terms = a["terms"]
    signal = (orders.SourceClock if venue["signal"]["side"]=="TICK" else orders.SourceTrade).model_validate(venue["signal"])
    require(not grant.monitor or key==orders.copy_identity(subject,grant,draft,signal),
            "Monitored action identity changed")
    rules = terms.get("rules",{})
    allocation = (D(grant.maximum)*D(grant.weights[draft])/100).quantize(D(".01"),rounding="ROUND_DOWN")
    require(a["origin"]=="copy" and draft not in held and None not in held
            and a.get("strategy_run")== (grant.strategy_run(draft) if grant.groups else None)
            and a["draft"]==draft==terms["id"] and a["revision"]==terms["revision"]
            and orders.terms_id(terms)==a["terms_id"]==receipts.get((draft,a["revision"]))==grant.strategies[draft]
            and ("reduce" in grant.actions and grant.monitor or
                 terms["policy"]==orders.policy.HOLD_TO_RESOLUTION and not orders.policy.protective(rules))
            and (not terms.get("sizing") or terms["sizing"]["mode"]=="fixed")
            and D(a["allocation"])==allocation<=D(terms["budget_usd"])
            and signal.leader==terms["address"] and signal.leader not in (grant.signer,grant.wallet)
            and signal.id==a["source_action"] and signal.asset==quote.asset
            and (signal.side=="TICK" or signal.complete is True) and (signal.side!="BUY")==sale
            and grant.activation_ms<signal.source_ms<=signal.received_ms<=quote.earliest_ms
            and orders.outcome_key(venue["signal"])==orders.outcome_key(venue),"Invalid copy order")
    if not sale:
        price,issue = orders.pricing.executable_price(dict(venue["signal"],received_ms=quote.latest_ms),
                                                    order["book"],one_sided=False,rules=rules)
        require(not issue and price==limit and not orders.policy.entry_issue(
                rules or {"age_seconds":30},venue["signal"],quote.earliest_ms,quote.latest_ms)
                and orders.pricing.fixed_entry(D(terms["entry_usd"]),limit,rate=D(quote.fee_rate))[0]==size
                and amount+fee<=D(terms["entry_usd"])<=allocation, "Invalid entry size or price")
    return draft,signal.leader,signal.id


def verify_provider_limits(events,intents,grant,chain=None):
    # Match the operational ledger at each decision, including matched but
    # unsettled fills. A terminal order releases only its unused remainder.
    reserves, fills = {}, defaultdict(dict)
    dispatched, terminal, disputes = set(), set(), set()
    def portfolio():
        return [(i,intents[i]["draft"],"closed" if i in terminal else "reserved",r,intents[i]["approved"])
                for i,r in reserves.items()]
    for row in events:
        key, entry = row["intent"],row["evidence"]
        if entry["kind"] in ("approved","dispatch","provision","flat"):
            require(not disputes and dispatched==terminal and
                    not any(f["kind"]=="fill" for group in fills.values() for f in group.values()),
                    "Unresolved provider order at admission")
        if entry["kind"]=="flat":
            balances = defaultdict(D)
            for identity,group in fills.items():
                approval = intents[identity]["approved"]
                opening = orders.sale_opening(approval) or approval.get("position_id") or identity
                for fill in group.values():
                    if fill["kind"]=="settled":
                        balances[opening] += D(fill["quantity"])*(1 if fill["side"]=="BUY" else -1)
            require(not any(balances.values()) and not any(reserves.values()),"Outstanding custody")
        elif entry["kind"]=="provision":
            successor = chain[row["reference"]]
            lots = orders.settled_lots(portfolio(),fills) if "reduce" in successor.actions else {}
            corrective = "increase" not in successor.actions
            require(successor.lots==(lots or None) and (not corrective or lots and "reduce" in grant.actions)
                    and (corrective or "increase" in grant.actions)
                    and (len({lot.asset for lot in lots.values()})<=orders.access.SCOPE_LIMIT if successor.future else
                         all(lot.asset in successor.assets for lot in lots.values())),
                    "Unverified transfer of existing shares")
            if lots:
                orders.handover_capacity(portfolio(),fills,lots,successor.entries,successor.per_order,
                                         successor.turnover,successor.fees)
            require(not any(reserves.values()) and (not reserves and successor.session==grant.session or
                    (len(reserves)<successor.entries and (corrective or successor.entries<=grant.entries
                    and D(successor.fees)<=D(grant.fees) and D(successor.per_order)<=D(grant.per_order))
                    and successor.future is grant.future and set(successor.assets)<=set(grant.assets)
                    and orders.successor_scope(grant,successor.session,portfolio(),fills,
                        manual=successor.manual,automatic=bool(successor.monitor),reductions="reduce" in successor.actions,
                        strategies=successor.strategies,weights=successor.weights,groups=successor.groups)
                    and sum(D(intents[i]["approved"]["max_fee"]) for i in reserves)<=D(successor.fees)
                    and orders.turnover(portfolio(),fills)<D(successor.turnover))),
                    "Unsettled order or wider successor limit")
            grant = successor
        elif entry["kind"] in ("hold_copy","control"):
            for removed in entry["withheld"]:
                reserves.pop(removed)
            if entry["kind"]=="control" and entry["request"]["action"]=="tighten":
                grant = grant.model_copy(update={"maximum":entry["request"]["maximum"]})
        elif entry["kind"]=="withheld":
            reserves.pop(key)
        elif entry["kind"]=="dispatch":
            dispatched.add(key)
        elif entry["kind"]=="conflict":
            disputes.add(key)
        elif entry["kind"]=="resolution":
            disputes.remove(key)
        elif entry["kind"]=="approved":
            approved = intents[key]["approved"]
            amount = D(approved["reserve"])
            active = {i:orders.commitment(i, reserve, fills) for i,reserve in reserves.items()}
            used = sum(active.values())
            require(len(active)<grant.entries,"Provider order count exceeded")
            sale = approved["order"]["side"]=="SELL"
            if sale:
                venue = approved["venue"]
                quote = orders.ImmediateQuote.model_validate({k:v for k,v in venue.items() if k!="signal"})
                if approved["origin"]=="manual":
                    size,limit,fee,fields = orders.manual_exit(portfolio(),fills,grant,orders.manual_terms(approved),quote)
                else:
                    size,limit,fee,fields = orders.exit_terms(portfolio(),fills,grant,approved["draft"],venue["signal"],quote)
                require(all(approved[k]==v for k,v in fields.items()) and size==D(approved["order"]["size"])
                        and limit==D(approved["order"]["limit"]) and fee==D(approved["max_fee"]),
                        "Unverified reduction quantity or opening")
            room = orders.headroom(grant,portfolio(),fills,used=used,available=D(approved["available"]),unposted=D(0))
            room.check(sale,size if sale else amount,D(approved["max_fee"]))
            orders.exit_capacity(grant,portfolio(),fills,room,approved)
            if grant.account_usd is not None:
                require(used+amount<=D(grant.account_usd),"Account exposure exceeded")
            if approved["origin"]=="copy":
                spent = sum(v for i,v in active.items() if intents[i]["draft"]==intents[key]["draft"])
                require(spent+amount<=D(approved["allocation"]),"Member exposure exceeded")
            reserves[key] = amount
        elif entry["kind"] in ("fill","settled","void"):
            fills[key][entry["trade"]] = entry
        elif entry["kind"]=="order":
            if entry["terminal"]:
                terminal.add(key)
            approved = intents[key]["approved"]
            matched = fills[key].values()
            _, reserves[key] = orders.readback_balance(approved, sum(D(f["cost"]) for f in matched),
                entry["terminal"], matched, any(f["kind"]=="fill" for f in matched))


def retired_permissions(events, grant, subject, actor, grants, receipts):
    """Verify every link, then replay all of its orders under the original permission."""
    starts = [i for i,row in enumerate(events) if row["evidence"]["kind"]=="provision"]
    require(starts and starts[0]==0, "Original permission missing")
    chain, requests, runs = {}, set(), set()
    for start,end in zip(starts,starts[1:]+[len(events)]):
        first = events[start]
        evidence = first["evidence"]
        current = (orders.ImmediateMandate.model_validate(events[end]["evidence"]["previous"])
                   if end<len(events) else grant)
        principal,raw = grants.get(evidence["grant_revision"],(None,None))
        require(raw and principal==actor,"Missing original connection")
        owner = Access.model_validate(raw)
        require(owner.status in ("expired","revoked") and current.live is grant.live
                and current.signer==grant.signer and current.wallet==grant.wallet
                and first["intent"] is None and evidence["grant_revision"]==owner.operation
                and "allocation" in evidence and "terms" in evidence
                and first["reference"]==current.reference and current.run not in runs
                and current.reference not in chain and evidence["maximum"]==current.maximum,
                "Unverified permission change")
        receipt = desk.checked_receipt(evidence,orders.receipt_subject(subject,owner),owner,current)
        require(not receipt.request or receipt.request not in requests and
                receipt.request not in (owner.withdrawn_allocations or []),"Reused or withdrawn decision")
        requests.add(receipt.request)
        orders.verified_terms(current,evidence["terms"],receipts)
        runs.add(current.run)
        chain[current.reference] = current
    return chain


def verify_account(account, events, intents, receipts, grants, depth):
    wallet, policy = account["wallet"], account["policy"]
    provider = policy.get("environment")=="provider"
    grant = (orders.ImmediateMandate if provider else orders.Mandate).model_validate(policy)
    held = set()
    require(account["stopped"] and account["paused"] and grant.wallet == wallet and events,
            "Stop every execution account before sealing.")
    first = events[0]
    provision = first["evidence"]
    actor, access = grants.get(provision.get("grant_revision"), (None, None))
    initial = 1
    chain = {}
    require("previous" not in provision, "Missing original permission")
    if provider and access and any(row["evidence"]["kind"]=="provision" for row in events[1:]):
        owner = Access.model_validate(access)
        subject = Subject(wallet=wallet,session=grant.session,lifetime=account["lifetime"],revision=owner.revision)
        chain = retired_permissions(events,grant,subject,actor,grants,receipts)
        grant = chain[first["reference"]]
    require((not provider or not grant.lots) and first["intent"] is None
            and provision["kind"] == "provision" and first["reference"] == grant.reference
            and actor == account["owner_ref"] and access and access["wallet"] == wallet
            and access["signer"] == grant.signer and access["session"] == grant.session
            and access["status"] in ("expired", "revoked"), "Original account grant unavailable.")
    require(provision["revision"] == initial and provision["account_usd"] == grant.account_usd,
            "Invalid provision evidence")
    owner = Access.model_validate(access)
    subject = Subject(wallet=wallet, session=grant.session, lifetime=account["lifetime"], revision=owner.revision)
    if "terms" in provision:
        require(provider, "Unexpected provider terms")
        orders.verified_terms(grant,provision["terms"],receipts)
    require(not provider or not grant.monitor or "allocation" in provision, "Missing monitoring permission")
    if "allocation" in provision:
        require(provider, "Unexpected order allocation")
        receipt = desk.checked_receipt(provision,subject,owner,grant)
        require(receipt.request not in (owner.withdrawn_allocations or []),"Withdrawn decision")
        require(bool(receipt.review.replaces)==(initial!=1),"Missing predecessor")
        require(all(receipts.get((m.draft,m.revision))==m.terms for m in receipt.review.plan.members),
                "Missing allocation draft receipt")
    revision, generation, maximum = initial, grant.generation, provision["maximum"]
    stopped = paused = False
    pending = set()
    recorded = set()
    history = {}
    initial_grant = grant
    replaceable = True
    expired_session = False
    for previous_row,row in zip(events,events[1:]):
        key, entry = row["intent"], row["evidence"]
        kind = entry["kind"]
        if kind=="flat" and provider:
            last = previous_row["seq"]
            require(stopped and not pending and not key and row["reference"]=="flat:"+str(last)
                    and entry==dict(kind="flat",mandate=grant.reference,revision=revision,after=last),
                    "Unverified maintenance clearance")
        elif kind=="provision" and provider:
            successor = chain[row["reference"]]
            receipt = desk.AllocationReceipt.model_validate(entry["allocation"])
            changed = successor.session!=grant.session
            require(changed==expired_session and changed==(entry["grant_revision"]!=owner.operation),
                    "Unverified connection change")
            if changed:
                replacement = Access.model_validate(grants[entry["grant_revision"]][1])
                require(paused and owner.status=="revoked" and not owner.delegation and not replacement.delegation
                        and all(intents[k]["status"] in ("closed","withheld") and not D(intents[k]["reserve"])
                                for k in history),
                        "Unsettled or delegated connection change")
                owner = replacement
                subject = orders.receipt_subject(subject,owner)
            expired_session = False
            require(not stopped and replaceable and not pending and not held
                    and receipt.review.replaces==desk.Retiring(mandate=grant.reference,revision=revision,lots=successor.lots)
                    and (paused or grant.expires_ms<=successor.activation_ms)
                    and entry["revision"]==revision+1 and successor.generation>generation
                    and D(successor.maximum)<=D(maximum)
                    and (grant.account_usd is None or D(successor.maximum)<=D(grant.account_usd)),
                    "Unverified successor authority")
            grant, paused = successor, False
            provision = entry
            revision, generation, maximum = revision+1, grant.generation, grant.maximum
        elif kind=="refused" and provider:
            refused = entry["intent"]
            require(key is None and orders.canonical_id(refused) and refused not in intents
                    and row["reference"]=="refused:"+refused
                    and entry==dict(kind="refused",intent=refused,mandate=grant.reference),
                    "Refusal conflicts with a recorded order")
        elif kind=="copy_skip" and provider:
            skip = desk.SkippedCopy.model_validate(entry["skip"])
            leader = provision["terms"][skip.member]["address"]
            identity = orders.occurrence_id(subject,grant,skip.member,leader,skip.action)
            require(key is None and grant.monitor and entry["mandate"]==grant.reference
                    and row["reference"]=="skip:"+identity and identity not in intents
                    and grant.activation_ms<skip.source_ms<grant.expires_ms,"Invalid skipped decision")
        elif kind=="hold_copy" and provider:
            member = entry["member"]
            strategy = entry.get("strategy")
            affected = {k for k in grant.strategies if (not member or member==k)
                        and (not strategy or strategy==grant.strategy_run(k))}
            require(affected and (not strategy or grant.groups and not member),"Invalid strategy scope")
            removed = {i for i in pending if intents[i]["draft"] in affected}
            require(key is None and entry["mandate"]==grant.reference and entry["run"]==grant.run
                    and entry["action"] in ("pause","stop") and (member is None or member in grant.strategies)
                    and orders.canonical_id(row["reference"]) and entry["withheld"]==sorted(removed),
                    "Unverified member intervention")
            pending.difference_update(removed)
            held.update(affected)
        elif kind == "control":
            request = entry["request"]
            orders.check_control(row["reference"], request["action"], request["maximum"], maximum)
            operator = entry.get("operator")
            replaceable = replaceable and operator==actor and request["action"]=="pause"
            if "expired_session" in entry:
                require(provider and not expired_session and entry["expired_session"] is True and not stopped
                        and operator==actor and request["action"]=="pause" and not entry.get("entry_only")
                        and owner.status=="revoked" and not owner.delegation,
                        "Invalid connection expiry")
                expired_session = True
            require((grant.host_intervention and request["action"] == "pause") if operator == "host" else operator == actor,
                    "Unauthorized control operator")
            # Legacy and access holds removed every pending order. Entry pauses retain reductions.
            removed = pending.copy()
            if "entry_only" in entry:
                require(entry["entry_only"] is True and request["action"]=="pause", "Invalid pause scope")
                removed = {i for i in pending if not orders.sale_opening(intents[i]["approved"])}
            require(key is None and request["revision"] == revision and entry["revision"] == revision + 1
                    and request["session"] == grant.session and entry["withheld"] == sorted(removed),
                    "Financial control gap.")
            pending.difference_update(removed)
            revision += 1
            if request["action"] == "tighten":
                maximum = request["maximum"]
            else:
                paused = True
                if request["action"] != "pause":
                    stopped = True
                    generation += 1
            require((entry["paused"], entry["stopped"]) == (paused, stopped), "Unverified shutdown.")
        elif kind == "approved":
            require(key in intents and key not in history and not stopped and not expired_session
                    and row["reference"] == "approved:"+key,
                    "Missing or repeated original approval.")
            intent = intents[key]
            a, draft = intent["approved"], intent["draft"]
            if provider:
                orders.check_action(grant,orders.sale_opening(a),paused,stopped)
                require(a.get("observed_orders",len(history))==len(history),"Incomplete review history")
                at_review = grant.model_copy(update={"maximum":maximum})
                source = provider_claim(a,intent,key,at_review,subject,owner,receipts,revision,generation,entry,held)
                require(source not in recorded,"Original economic action already recorded")
                recorded.add(source)
                history[key] = []
                pending.add(key)
                continue
            # The wallet's unique intent key persists even after cancellation.
            source = draft, a["venue"]["signal"]["leader"].lower(), intent["source_action"]
            require(source not in recorded, "Original economic action already recorded")
            recorded.add(source)
            orders.verify_ownership(a, key, subject, owner, grant)
            orders.check_action(grant, a.get("opening"), paused, stopped)
            event, book = orders.check_venue(grant, orders.Venue.model_validate(a["venue"]))
            require(a["subject"]["revision"] < owner.revision, "Approval postdates the original grant")
            require(a["control"] == entry["control"] == revision and a["generation"] == generation
                    and a["source_action"] == intent["source_action"] == event["id"]
                    and a["order"]["book"] == book and a["order"]["book_model"] == "L2_MBP"
                    and a["order"]["side"] == ("SELL" if a.get("opening") else "BUY")
                    and (a.get("opening") or event["side"] == "BUY" and event["leader"] == a["terms"]["address"])
                    and draft == a["draft"] and receipts.get((draft, a["revision"])) == a["terms_id"]
                    and entry.get("review") == orders.approval_stamp(subject.lifetime, a),
                    "Missing or changed original approval or reviewed terms.")
            history[key] = []
            pending.add(key)
        else:
            require(key in history, "Execution event without approval.")
            if kind in ("dispatch", "withheld"):
                require(key in pending and not stopped, "Claim no longer available.")
                pending.remove(key)
            if kind == "dispatch":
                try:
                    route = orders.RouteCheck.model_validate(entry["route_check"])
                except ValueError as exc:
                    raise ValueError("Invalid dispatch evidence") from exc
                require(type(entry["at"]) is int and entry["at"] < grant.expires_ms, "Expired dispatch evidence")
                original = intents[key]["approved"]
                orders.check_action(grant,orders.sale_opening(original),paused,stopped)
                if provider:
                    require(entry["client_id"]==key and entry["signed"]==original["order"]["signed"]
                            and entry.get("writer")==original.get("writer")
                            and entry["session"]==grant.session and entry["grant_revision"]==owner.operation
                            and D(entry["available"])>=D(original["available"]),
                            "Invalid provider dispatch")
                earliest = entry["earliest"] if not provider else entry.get("earliest",original["venue"]["earliest_ms"])
                orders.check_dispatch(original["venue"],earliest,entry["at"], route)
                if provider:
                    require(entry["at"]-original["order"]["book"]["source_ms"]<=orders.pricing.MAX_DELAY_MS,
                            "Expired provider book")
                    if original.get("opening"):
                        require(entry["at"]-original["venue"]["signal"]["source_ms"]<=orders.pricing.MAX_DELAY_MS,
                                "Expired reduction source")
                    elif original["origin"]=="copy":
                        require(not orders.policy.entry_issue(original["terms"].get("rules") or {"age_seconds":30},
                            original["venue"]["signal"],earliest,entry["at"]), "Expired leader action")
            if kind == "withheld":
                reason = entry.get("reason")
                require(isinstance(reason, str) and reason.strip(), "Missing refusal reason.")
                if "operation" in entry:
                    operation = entry["operation"]
                    require(isinstance(operation, str) and str(UUID(operation)) == operation
                            and row["reference"] == "cancel:" + operation and "cancel" in grant.actions
                            and type(entry.get("control")) is int and entry["control"] == revision
                            and intents[key]["approved"]["order"]["side"] == "BUY"
                            and reason == orders.CANCEL_REASON, "Invalid queued cancellation.")
                else:
                    require(row["reference"] == "withheld:" + key and reason != orders.CANCEL_REASON
                            and set(entry) == {"kind", "reason"},
                            "Invalid receiver refusal.")
                continue
            reference = row["reference"]
            if kind in ("dispatch", "acknowledged", "native"):
                require(reference == kind + ":" + key, "Misattributed execution receipt.")
            elif kind == "native_correction":
                require(provider and reference=="native-correction:"+entry["conflict"], "Invalid correction reference")
            elif kind in ("fill", "settled", "void"):
                require(reference == orders.posting_reference(entry,provider=provider), "Invalid posting reference")
            elif kind == "conflict":
                require(reference == "conflict:" + entry["reference"], "Invalid conflict reference")
                if "native" in entry:
                    desk.NativeLink.model_validate(entry["native"])
                orders.check_conflict(entry, intents[key]["approved"])
            elif kind == "resolution":
                require(reference == "resolved:" + entry["conflict"], "Invalid resolution reference")
            elif kind == "reconcile":
                require(orders.canonical_id(entry["operation"]) and reference == "reconcile:" + entry["operation"],
                        "Invalid reconciliation reference")
            elif kind in ("order", "leader_sale"):
                if kind == "leader_sale":
                    orders.check_action(grant, key, paused, stopped)
                prefix = "order:" if kind == "order" else "leader-sale:"
                require(reference.startswith(prefix) and orders.canonical_id(reference[len(prefix):]),
                        "Invalid journal reference")
            history[key].append(entry)
    require(not pending and history.keys() == intents.keys(), "Unresolved or missing claims.")
    require(stopped and (maximum, revision, generation + depth) ==
            (grant.maximum, account["revision"], account["generation"]), "Incomplete financial restrictions.")
    venues, postings, entries = {}, {}, []
    for key, row in intents.items():
        # Only a verified control, cancellation or receiver refusal consumes
        # a pending claim without a dispatch history.
        if history[key]:
            status, reserve, fills = commitment(row, history[key], venues)
        else:
            status, reserve, fills = "withheld", D(0), {}
        require((row["status"], D(row["reserve"])) == (status, reserve), "Unexplained change in commitments.")
        postings[key] = fills
        entries.append((key, row["draft"], status, reserve, row["approved"]))
    if provider:
        require(all(status in ("closed","withheld") and not reserve for _,_,status,reserve,_ in entries),
                "Provider effects must be reconciled before recovery")
        verify_provider_limits(events[1:],intents,initial_grant.model_copy(update={"maximum":first["evidence"]["maximum"]}),chain)
        return
    orders.inventory_by_opening(entries, postings)
    verify_admissions(events[1:], intents, grant.model_copy(update={"maximum":provision["maximum"]}))


def verify(db, evidence, origin, depth, grants):
    accounts = {a["wallet"]: a for a in evidence["accounts"]}
    events, intents = defaultdict(list), defaultdict(dict)
    previous = 0
    for row in evidence["events"]:
        require(row["wallet"] in accounts and row["seq"] > previous, "Unattributed or unordered event.")
        events[row["wallet"]].append(row)
        previous = row["seq"]
    drafts = {key for account in accounts.values() for key in account["policy"]["strategies"]}
    for row in evidence["events"]:
        entry = row["evidence"]
        if entry["kind"]=="provision":
            drafts.update(entry.get("terms",{}))
    for row in evidence["intents"]:
        require(row["wallet"] in accounts and row["id"] not in intents[row["wallet"]], "Unattributed intent.")
        intents[row["wallet"]][row["id"]] = row
        if row["draft"] is not None:
            drafts.add(row["draft"])
    receipts = {(draft, revision): digest for draft, revision, digest in db.execute(
        "SELECT draft_id::text,revision,terms_id FROM draft_receipts WHERE draft_id=ANY(%s::uuid[])",
        (sorted(drafts),))} if drafts else {}
    for wallet, account in accounts.items():
        require(account["lifetime"] == origin, "Unrelated execution lifetime.")
        verify_account(account, events[wallet], intents[wallet], receipts, grants, depth)


def capture(db, origin, depth, grants):
    evidence = ledger(db)
    verify(db, evidence, origin, depth, grants)
    return evidence


def restore(db, origin, depth, grants, final):
    """Require the sealed ledger to extend this exact backup, preserving the original posting prefix."""
    old = ledger(db)
    offset = len(old["events"])
    require(final and final["events"][:offset] == old["events"], "Missing or conflicting execution history.")
    verify(db, final, origin, depth, grants)
    prior = {row["wallet"]: row for row in old["accounts"]}
    for account in final["accounts"]:
        wallet = account["wallet"]
        before = prior.pop(wallet, None)
        require(before and account["owner_ref"] == before["owner_ref"] and before["lifetime"] == origin
                and before["stopped"] and before["paused"] and before["revision"] <= account["revision"]
                and before["generation"] <= account["generation"] + 1
                and dict(before["policy"], maximum=account["policy"]["maximum"]) == account["policy"]
                and D(before["policy"]["maximum"]) >= D(account["policy"]["maximum"]),
                "Account ownership or shutdown unverified.")
        if account["revision"] != before["revision"]:
            db.execute("""UPDATE execution_accounts SET policy=%s,revision=%s,generation=%s
                          WHERE wallet=%s""", (Jsonb(account["policy"]), account["revision"],
                                                account["generation"] + 1, wallet))
    require(not prior, "Missing account restrictions.")
    intents = {row["id"]: row for row in old["intents"]}
    for row in final["intents"]:
        key, approved = row["id"], row["approved"]
        previous = intents.pop(key, None)
        require(not previous or dict(previous, status=row["status"], reserve=row["reserve"]) == row,
                "The approved intent changed.")
        if previous != row:
            db.execute("""INSERT INTO execution_intents(id,wallet,draft,source_action,status,reserve,approved)
                          VALUES (%s,%s,%s,%s,%s,%s,%s)
                          ON CONFLICT(id) DO UPDATE SET status=EXCLUDED.status,reserve=EXCLUDED.reserve""",
                       (key, row["wallet"], row["draft"], row["source_action"], row["status"],
                        row["reserve"], Jsonb(approved)))
    require(not intents, "Missing execution obligations.")
    for row in final["events"][offset:]:
        db.execute("""INSERT INTO execution_events(seq,wallet,intent,reference,booked_at,evidence)
            OVERRIDING SYSTEM VALUE VALUES (%s,%s,%s,%s,%s,%s)""",
            (row["seq"], row["wallet"], row["intent"], row["reference"], row["booked_at"], Jsonb(row["evidence"])))
    if len(final["events"]) > offset:
        # RESTART is transactional, including when the final ownership check fails.
        following = int(final["events"][-1]["seq"]) + 1
        db.execute(f"ALTER TABLE execution_events ALTER COLUMN seq RESTART WITH {following}")


def late(target, digest, evidence, authorize):
    """A distinct reconciliation grant can post evidence but cannot restore a session or send."""
    reply = orders.Readback.model_validate(evidence)
    with read_limits.locked(write=True) as (db,lifetime,_,_,traffic,held,_):
        require(not held and target==lifetime and traffic.get("private_held") and traffic.get("recovered")==digest
                and authorize(target,digest,reply.wallet,reply.identity),"Recovery authority unavailable.")
        account = db.execute("""SELECT lifetime::text,policy FROM execution_accounts
            WHERE wallet=%s AND paused AND stopped FOR UPDATE""",(reply.wallet,)).fetchone()
        require(account and account[0]!=target and account[1]["session"]==reply.session,"Wrong recovery subject.")
        row = db.execute("""SELECT approved FROM execution_intents WHERE wallet=%s AND id=%s
                          AND status NOT IN ('reserved','withheld') FOR UPDATE""",(reply.wallet,reply.identity)).fetchone()
        require(row,"No dispatched intent.")
        subject = Subject.model_validate(row[0]["subject"])
        result = orders.post_readback(db,subject,reply.identity,row[0],reply)
        entries,fills = orders.usage(db,reply.wallet)
        used = sum((orders.commitment(i,r,fills) for i,_,_,r,_ in entries),D(0))
        require(authorize(target,digest,reply.wallet,reply.identity),"Reconciliation authority expired.")
    if isinstance(result,orders.Withheld):
        raise result
    return dict(result,committed=orders.stamp(used),
                    remaining=orders.stamp(max(D(0),D(account[1]["maximum"])-used)))
