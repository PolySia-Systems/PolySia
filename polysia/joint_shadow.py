"""Transactional shared simulated cash and finite liquidity for two saved draft revisions."""

from decimal import Decimal as D
from fractions import Fraction
from uuid import uuid5

from psycopg.types.json import Jsonb

from polysia import joint_coverage, joint_exposure, strategy_policy as policy_rules
from polysia.shadow_evidence import require_sale_terms
from polysia import clock, shadow_match_worker
from polysia.draft_records import locked_draft
from polysia.errors import EngineUnavailable, MatchCapacity, MatchInterrupted, SharedAccountMissing
from polysia.joint_identity import snapshot_digest
from polysia.public_identity import compatible_outcome, same_condition, outcome_key
from polysia.strategy_policy import EXIT_ON_LATER_SALE, EXIT_POLICIES, HOLD_TO_RESOLUTION
from polysia.foundation import connect, control_stamp, database_instance, validate_mode
from polysia.lifetime import instance_stamp
from polysia.joint_tape import PRIORITY, SALE_PRIORITY, canonical_request, current_book, schedule
from polysia.pricing import SETTLEMENT_SECONDS, SETTLEMENT_MS, resolution_value, open_cost, MAX_DELAY_MS, executable_price, fresh_evidence, fill_totals, entry_target
from polysia.public_identity import sale_policy_identity, ambiguous_sale


QUOTE_EVIDENCE = "two_sided_quote"
DEPTH_EVIDENCE = "observed_book_depth"


def create_schema(db):
    db.execute("""CREATE TABLE shadow_shared_accounts (
        id uuid PRIMARY KEY, request jsonb NOT NULL, config jsonb NOT NULL, state jsonb NOT NULL
    )""")


def load_members(db, revisions):
    members = {}
    for key, revision in sorted(revisions.items()):
        draft = locked_draft(db, key)
        if not draft or draft["revision"] != revision or draft["policy"] not in EXIT_POLICIES:
            raise ValueError("Missing, revised or unsupported draft. Choose a current Predictions strategy revision.")
        draft.pop("id")
        draft["leader"] = draft.pop("address")
        members[key] = draft
    return members


def allocate(cash, members, weights):
    if weights is None:
        return
    amounts = policy_rules.weighted_budgets(cash, members, weights)
    if any(value <= 0 or value > D(members[key]["budget_usd"]) for key, value in amounts.items()):
        raise ValueError("Each positive slice must fit its reviewed strategy budget.")
    for key, amount in amounts.items():
        members[key].update(weight=weights[key], allocation_usd=str(amount))


def initial_state(start_ms, cash, members):
    return dict(cursor=0, clock_ms=start_ms, cash_usd=cash, fees_usd="0", pending=None,
                remaining_asks={}, last_fills={}, terminal={}, journal=[], controls=[], restore_hold=False,
                members={k:dict(available_usd=m.get("allocation_usd",m["budget_usd"]), fees_usd="0", lots={}, paused=False,
                                floor_ms=start_ms) for k, m in members.items()})


PREVIEW = object()


def check_start(db, run, mode, request, members, review, *, existing=None, config=None):
    """Use locked member terms for creation, frozen terms for an idempotent retry."""
    from polysia.strategy_terms import terms_digest, terms_id

    if existing:
        original, config, state = existing
        if config["mode"] != mode or config.get("snapshot_sha256") != snapshot_digest(original, config):
            raise ValueError("Frozen account changed. Inspect the original snapshot.")
    if existing and "start_review" in config:
        # The current database lifetime still fences even a frozen retry.
        payload = config["start_review"]
    else:
        meaning = {key: terms_id(dict(member, address=member["leader"])) for key, member in members.items()}
        payload = [request, members, meaning]
        if not existing:
            # One schedule, constructed from this transaction's locked inputs.
            payload = terms_digest([*payload, config])
            config["start_review"] = payload
    stamp = control_stamp(db, mode, run, payload)
    if review is PREVIEW:
        if not existing:
            state = initial_state(request.get("start_ms", 0), request["starting_cash_usd"], members)
        return dict(shared_account_id=str(run), mode=mode, members=members, review=stamp,
                    existing=bool(existing), activation_available=shadow_match_worker.available(),
                    exposure=joint_exposure.exposure(request, config, state),
                    cash=request["starting_cash_usd"], asset_cap_usd=request.get("asset_cap_usd"),
                    replay=(dict(start_ms=request["start_ms"], events=request["events"],
                                 schedule=list(map(tuple, config["schedule"])),
                                 first_claim=tuple(config["schedule"][0]) if config["schedule"] else None,
                                 source="recorded" if "recorded" in request else "supplied")
                            if "events" in request else None),
                    leaders=len({m["leader"] for m in members.values()}))
    if review != stamp:
        raise ValueError("Shared terms changed. Review the current members and request again.")


def create(run, drafts, cash, start_ms, events, *, review, recorded=None, receipt=False, weights=None):
    validate_mode()
    with connect() as db:
        db.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s,7311))", (str(run),))
        existing = db.execute("SELECT request,config,state FROM shadow_shared_accounts WHERE id=%s FOR SHARE", (run,)).fetchone()
        if recorded:
            from polysia.joint_source import windows
            source, digest = recorded
            if existing:
                # A retry of an acknowledged database commit keeps its original input snapshot.
                earlier = existing[0]
                origin = earlier.get("recorded") or {}
                if (origin.get("run"), origin.get("digest")) != (str(source), digest):
                    raise ValueError("This replay ID belongs to another observation window")
                events = earlier["events"]
            else:
                db.execute("SELECT id FROM shadow_runs WHERE id=%s FOR SHARE", (source,))
                _, blocks = windows(db, source)
                match = next((block for block in blocks if block[0]["digest"] == digest), None)
                if match is None:
                    raise ValueError("The recorded window changed. Reload the available windows.")
                origin, events = match
            start_ms = origin["entry_floor_ms"]
        request = canonical_request(drafts, cash, start_ms, events)
        if weights is not None:
            request["weights"] = weights
        if recorded:
            request["recorded"] = origin
        if existing:
            if existing[0] != request:
                raise ValueError("Joint replay ID already belongs to a different request")
            view = check_start(db, run, "joint_shadow_replay", request, existing[1]["members"], review, existing=existing)
            if view:
                return view
            return {"outcome":"unchanged"} if receipt else run
        members = load_members(db, request["revisions"])
        allocate(cash, members, weights)
        if recorded and any(map(policy_rules.supplied_only, members.values())):
            raise ValueError("Recorded activity cannot verify a complete purchase. Use supplied Replay.")
        if recorded and any(member["leader"] != origin["leader"] for member in members.values()):
            raise ValueError("Choose two drafts following the recorded wallet.")
        sale_leaders = {m["leader"] for m in members.values() if m["policy"] == EXIT_ON_LATER_SALE or policy_rules.protective(m.get("rules"))}
        for member in members.values():
            rules = member.get("rules",{})
            if policy_rules.has_entry_window(rules):
                if not any(e["leader"] == member["leader"] and e.get("market",{}).get("verified")
                           and e["market"]["basis"] == "fixed" and e.get("clock") == rules["clock"]
                           and same_condition(e["market"]["condition"],e.get("condition"))
                           and e["market"]["start_ms"] < e["market"]["end_ms"]
                           and any(policy_rules.intervals(rules,e["market"]["end_ms"]-e["market"]["start_ms"]))
                           for e in request["events"]):
                    raise ValueError("No matching verified fixed interval and source clock for this leader.")
        for event in request["events"]:
            if event["leader"] in sale_leaders:
                require_sale_terms(event)
        depth = sale_leaders or any(m.get("rules") for m in members.values())
        config = dict(mode="joint_shadow_replay", source="replay",
                      evidence_model=DEPTH_EVIDENCE if depth else QUOTE_EVIDENCE,
                      sale_notices_allowed=any(m["leader"] not in sale_leaders for m in members.values()),
                      members=members, priority=SALE_PRIORITY if sale_leaders else PRIORITY,
                      schedule=schedule(request, members),
                      fee_model="1% of gross, rounded up to 0.000001 simulated USD",
                      settlement_model=f"Payout becomes spendable at the first event at least {SETTLEMENT_SECONDS} seconds after receipt.",
                      valuation="Open shares are unmarked. Outcomes apply only to this replay.")
        config["engine"] = shadow_match_worker.engine_label()
        config["matching"] = shadow_match_worker.binding(config)
        view = check_start(db, run, config["mode"], request, members, review, config=config)
        if view:
            return view
        shadow_match_worker.prepare(config)
        config["snapshot_sha256"] = snapshot_digest(request, config)
        state = initial_state(start_ms, request["starting_cash_usd"], members)
        if depth:
            state["remaining_bids"] = {}
        db.execute("INSERT INTO shadow_shared_accounts VALUES (%s,%s,%s,%s)",
                   (run, Jsonb(request), Jsonb(config), Jsonb(state)))
    return {"outcome":"committed"} if receipt else run


def _read(db, run, lock=False):
    row = db.execute("SELECT request,config,state FROM shadow_shared_accounts WHERE id=%s"
                     + (" FOR UPDATE" if lock else ""), (run,)).fetchone()
    if not row:
        raise SharedAccountMissing("Joint replay not found")
    if lock:
        request, config, _ = row
        if config.get("evidence_model") not in (QUOTE_EVIDENCE, DEPTH_EVIDENCE):
            raise ValueError("Unsupported shared account evidence model. Inspect the export.")
        if config.get("snapshot_sha256") != snapshot_digest(request, config):
            raise ValueError("Frozen joint replay inputs differ from their snapshot digest. Inspect the export.")
    return row


def state_version(db, run, state):
    return instance_version(database_instance(db), run, state)


def instance_version(instance, run, state):
    if "generation" in state:
        # A routine poll cannot invalidate a control. Changes to entry holds and pending orders can.
        state = {key:state.get(key) for key in ("generation", "supervised", "restore_hold", "controls",
                                                "disputes", "capacity_reached", "pending")} | {
            "members": {key:[member["paused"], member["gap"], member["floor_ms"],
                             member.get("interrupted_ms"), member.get("recovered_ms")]
                        for key,member in state["members"].items()}}
    return instance_stamp(instance, "shared", run, state)


def check_view(version, expected):
    if expected is not None and expected != version:
        raise ValueError("This replay changed. Refresh its evidence before continuing.")


def _save(db, run, state):
    db.execute("UPDATE shadow_shared_accounts SET state=%s WHERE id=%s", (Jsonb(state), run))


def resume_blocker(config, state):
    """Use the same prerequisite in the report and under the control lock."""
    if state.get("disputes"):
        return "Shared entries are held by unresolved settlement evidence."
    if config["mode"] == "joint_shadow_forward":
        if state["restore_hold"]:
            return "Inspect and release the restore hold before resuming entries."
        if state["capacity_reached"]:
            return "Observation capacity reached. Entries stay paused."
        if not state["supervised"]:
            return "Start monitoring before resuming entries."
    if len(state["controls"]) >= 128:
        return "Control history limit reached. Entries stay paused."
    return None


def report(run):
    validate_mode()
    with connect() as db:
        request, config, state = _read(db, run)
        version = state_version(db, run, state)
    reserve = D(state["pending"]["reserve_usd"]) if state["pending"] else D(0)
    finished = config["mode"] == "joint_shadow_replay" and state["cursor"] == len(config["schedule"]) and not state["pending"]
    result = dict(shared_account_id=str(run), version=version, request=request, config=config, state=state,
                reserved_usd=str(reserve), shared_spendable_usd="0" if state.get("disputes") else format(D(state["cash_usd"]) - reserve, "f"),
                finished=finished, resume_blocker=resume_blocker(config, state),
                exposure=joint_exposure.exposure(request, config, state))
    if config["mode"] == "joint_shadow_forward":
        result["observation_coverage"] = joint_coverage.report(state)
    return result


def record_decision(state, decision, event, index, member, booked_ms):
    row = dict(kind=decision, member=member or None, event_index=index, received_ms=event["received_ms"],
               source_id=event["id"], booked_ms=booked_ms, financial_effect="none")
    if member:
        lot = state["members"][member]["lots"].get(event["asset"])
        if lot and lot.get("protection") and D(lot["shares"]):
            row["protection"] = lot["protection"]
    if decision == "approved":
        pending = state["pending"]
        row.update(financial_effect="reserve", intent_id=pending["order"]["id"], asset=event["asset"],
                   side=pending["order"]["side"], size=pending["order"]["size"], reserve_usd=pending["reserve_usd"])
    elif decision == "modeled resolution":
        row["financial_effect"] = "resolve"
    state["journal"].append(row)


def _settle(state, when, *, booked_ms=None):
    posted = False
    for member_id, member in state["members"].items():
        for asset, lot in member["lots"].items():
            due = lot.get("return_due_ms")
            if due is None or lot.get("returned_ms") is not None or due > when or asset in state.get("disputes", {}):
                continue
            value = D(lot["receivable_usd"])
            state["cash_usd"] = format(D(state["cash_usd"]) + value, "f")
            member["available_usd"] = format(D(member["available_usd"]) + value, "f")
            lot.update(returned_ms=when, receivable_usd="0")
            posted = True
            state["journal"].append(dict(kind="capital_return", financial_effect="return", member=member_id, asset=asset,
                                         received_ms=when, booked_ms=when if booked_ms is None else booked_ms,
                                         returned_usd=format(value, "f")))
    return posted


def _resolve(state, event):
    asset = event["asset"]
    payout = D(event["payout"])
    for member in state["members"].values():
        lot = member["lots"].get(asset)
        if lot and lot.get("condition") and (not outcome_key(event) or outcome_key(event)!=outcome_key(lot)):
            raise ValueError("Terminal outcome identity differs from copied holding")
    prior = state["terminal"].get(asset)
    if prior is not None:
        if D(prior["payout"]) != payout:
            raise ValueError("Conflicting final payout in immutable replay")
        return "already resolved"
    if any(lot["entered_ms"] > event["source_ms"] for member in state["members"].values()
           if (lot := member["lots"].get(asset))):
        raise ValueError("Terminal evidence predates a simulated fill. Correct the tape under a new ID.")
    state["terminal"][asset] = dict(payout=str(payout), source_ms=event["source_ms"])
    for member in state["members"].values():
        lot = member["lots"].get(asset)
        if lot is not None:
            value = resolution_value(lot["shares"], payout)
            lot.update(settlement_shares=lot["shares"], shares="0", receivable_usd=format(value, "f"), payout=str(payout),
                       return_due_ms=event["received_ms"] + SETTLEMENT_MS)
    return "modeled resolution"


def _claim(run, cfg, state, member_id, event, book, request, *, checked_ms=None, admit=False, recheck=None):
    terms = cfg["members"][member_id]
    policy, rules = terms["policy"], terms.get("rules",{})
    member = state["members"][member_id]
    asset, when = event["asset"], event["received_ms"]
    lot = member["lots"].get(asset)
    protection = policy_rules.protective(rules)
    depth_model = policy == EXIT_ON_LATER_SALE or bool(rules)
    triggered = None
    impaired = False
    if protection and lot and D(lot["shares"]) and event["side"] in ("TICK","SELL"):
        impaired = (not book or not book.get("bid") or not D(book.get("bid_size") or "0")
                    or not 0 <= when-book["source_ms"] <= MAX_DELAY_MS)
        if not impaired:
            triggered = lot.get("protection",{}).get("reason") or policy_rules.trigger(
                rules, D(lot["cost_basis_usd"]), D(lot["acquired_shares"]), D(book["bid"]))
        elif event["side"] != "SELL" or policy != EXIT_ON_LATER_SALE:
            return "protective monitoring impaired · fresh executable bid missing"
    if event["side"] == "TICK" and not triggered:
        return "no current protective trigger"
    protective = bool(triggered)
    copied = not protective or event["side"]=="SELL" and policy==EXIT_ON_LATER_SALE
    if protective:
        event = dict(event, side="SELL")
    sale = event["side"] == "SELL"
    if sale and policy == HOLD_TO_RESOLUTION and not protective:
        return "policy holds through resolution"
    if event.get("unsupported"):
        return "unsupported source evidence"
    if depth_model:
        identity_issue = sale_policy_identity(event, public=request.get("recorded", {}).get("source") == "public")
        if identity_issue:
            return identity_issue
    if (event["source_ms"] <= member["floor_ms"] and not (sale and rules)) or (member["paused"] and not sale):
        return "paused or outside entry window"
    if sale:
        if asset in state["terminal"] or not lot or D(lot["shares"]) == 0:
            return "no unresolved copied exposure"
        if ambiguous_sale(event, lot):
            return "sale precedes copied entry or source ordering is ambiguous"
        if outcome_key(event) != outcome_key(lot):
            return "sale outcome identity differs from copied holding"
    elif asset in state["terminal"] or lot and not rules.get("repeat"):
        return "resolved or already attempted outcome"
    elif policy == EXIT_ON_LATER_SALE and any(
        e["side"] == "SELL" and e["asset"] == asset and e["leader"] == event["leader"]
        and event["source_ms"] <= e["source_ms"] <= e["received_ms"] <= when
        for e in request["events"]
    ):
        return "a later or concurrent sale supersedes this entry"
    # The source moved even if this follower cannot trade the current book.
    if sale:
        size, reserve = D(lot["shares"]), D(0)
        if rules.get("fraction_sold") and not triggered:
            if ("sales" in lot) != ("sale_until_ms" in lot):
                return "missing leader sale ordering evidence"
            if event["source_ms"] <= lot.get("sale_until_ms", 0):
                return "leader sale ordering overlaps a prior reduction"
            if not event.get("before_shares") or not event.get("contiguous"):
                return "missing verified opening leader inventory"
            try:
                sold, _ = policy_rules.source_terms(dict(event, book_issue=None))
                history = [*lot.get("sales", []), [str(sold), event["before_shares"]]]
                original = D(lot["acquired_shares"])
                target = policy_rules.reduction_target(original, [(D(s),D(h)) for s,h in history], D("0.01"))
            except ValueError as exc:
                return str(exc)
            lot.update(sales=history, sale_until_ms=event.get("source_until_ms", event["source_ms"]))
            if event.get("book_issue"):
                return "missing follower book for leader sale"
            size = max(D(0), target - (original-size))
    if impaired:
        return "protective monitoring impaired · fresh executable bid missing"
    if when - event["source_ms"] > MAX_DELAY_MS:
        return "leader observation exceeded 30-second delay"
    if not sale:
        if depth_model and not compatible_outcome(event, (
                (token,held) for m in state["members"].values() for token,held in m["lots"].items()
                if D(held["shares"])>0)):
            return "ambiguous token or outcome mapping"
        issue = policy_rules.entry_issue(rules, event, when, when)
        if issue:
            return issue
        if lot and (outcome_key(event) != outcome_key(lot) or D(lot["shares"]) and (
                "sales" in lot or "protection" in lot or D(lot["shares"]) != D(lot["acquired_shares"]))):
            return "prior reduction requires separate attributable lot evidence"
    trigger_bid = lot.get("protection",{}).get("bid",book["bid"]) if protective else None
    limit, reason = executable_price(event, book, one_sided=depth_model, rules=rules,
                                     trigger_bid=trigger_bid, copied=copied, checked_ms=checked_ms)
    if protective and (not reason or reason=="executable price outside reviewed guard"):
        # A partial match consumes only filled shares. Every later attempt still needs
        # fresh executable depth for this exact lot and the original reviewed floor.
        lot.setdefault("protection",dict(reason=triggered, source_id=event["id"], triggered_ms=when,
                                         shares=lot["shares"], bid=book["bid"], floor=rules["sell_floor"]))
    if reason:
        return reason
    field = "bid" if sale else "ask"
    key = f"{asset}/{book['source_ms']}/{field}"
    last = state["last_fills"].get(asset)
    if last and key != last.get(field + "_key") and book["source_ms"] <= last["decision_ms"]:
        return "new snapshot predates or coincides with prior simulated consumption"
    check_capacity = not sale and (rules or any("rules" in m for m in cfg["members"].values()))
    buys = []
    if depth_model or check_capacity:
        for row in state["journal"]:
            if row["kind"] != "matched" or row["member"] != member_id:
                continue
            order = row["order"]
            if depth_model and order["asset"] == asset and order["book"]["source_ms"] == book["source_ms"]:
                return "snapshot already allocated; wait for fresh follower liquidity"
            if check_capacity and order["side"] == "BUY":
                buys.append(row)
    depth = state["remaining_" + field + "s"].get(key, book[field + "_size"])
    if D(depth) <= 0:
        return f"shared {field} depth exhausted"
    if not sale:
        sizing = terms.get("sizing")
        fixed = not sizing or sizing["mode"] == "fixed"
        if not fixed and sizing["mode"] in ("percentage", "mirror") and (
                cfg["mode"] == "joint_shadow_forward" or "recorded" in request):
            return "public activity cannot verify a complete executed action for share sizing"
        cap = D(terms["entry_usd"])
        available = min(D(member["available_usd"]), D(state["cash_usd"]))
        if fixed and cap > available:
            return "fixed entry exceeds remaining strategy budget or shared cash"
        size, reserve, reason = entry_target(sizing, cap, limit, D(book["minimum"]),
                                             event.get("shares"), available)
        if reason:
            return "rounded IOC below market minimum" if reason == "rounded size below market minimum" else reason
        if check_capacity:
            spent = sum((D(j["gross_usd"])+D(j["fee_usd"]) for j in buys),D(0))
            exposure = [(l.get("condition"),a,open_cost(l))
                        for m in state["members"].values() for a,l in m["lots"].items()]
            ceiling = policy_rules.account_ceiling(cfg["members"].values())
            effective = dict(rules, account_usd=str(ceiling)) if ceiling is not None else rules
            issue = policy_rules.capacity_issue(effective,event.get("condition"),asset,reserve,len(buys),exposure,spent=spent)
            if issue:
                return issue
            issue = policy_rules.protection_issue(rules,reserve,size,D(book["tick"]))
            if issue:
                return issue
        if "asset_cap_usd" in request:
            if joint_exposure.held(state, asset) + Fraction(cap if fixed else reserve) > D(request["asset_cap_usd"]):
                return "fixed entry exceeds shared outcome exposure limit" if fixed else "shared outcome exposure limit"
    if sale and size < D(book["minimum"]):
        return "rounded IOC below market minimum"
    if admit:
        shadow_match_worker.prepare(cfg)
        if recheck is not None and not fresh_evidence(event["source_ms"], book, when, recheck()):
            return "expired, incomplete or terminal public evidence"
    intent_id = str(uuid5(run, str(state["cursor"])))
    order = dict(id=intent_id, side=event["side"], asset=asset, size=str(size), limit=str(limit),
                 book={**book, field + "_size": depth})
    pending = dict(member=member_id, source_id=event["id"], received_ms=when,
                   reserve_usd=str(reserve), cash_before_usd=state["cash_usd"], order=order)
    pending[field + "_key"] = key
    pending[field + "_before"] = depth
    order["book_model"] = "L2_MBP" if depth_model else "L1_MBP"
    if depth_model:
        if "source_until_ms" in event:
            pending["source_until_ms"] = event["source_until_ms"]
        pending.update(source_ms=event["source_ms"], condition=event.get("condition"),
                       outcome_index=event.get("outcome_index"))
    state["pending"] = pending
    return "approved"


def _match_pending(state, *, config, forward=False):
    intent = state["pending"]
    order = intent["order"]
    # Rebuild the same per-member instrument history for additions and exits.
    history = [j for j in state["journal"] if j["kind"] == "matched" and j["member"] == intent["member"]
               and j["order"]["asset"] == order["asset"]]
    orders = [dict(j["order"], result=j["result"]) for j in history]
    starting_cash = history[0]["cash_before_usd"] if history else intent["cash_before_usd"]
    terms = config["members"][intent["member"]]
    depth = terms["policy"] == EXIT_ON_LATER_SALE or bool(terms.get("rules"))
    if order.get("book_model") != ("L2_MBP" if depth else "L1_MBP"):
        from polysia.errors import MatchConflict
        raise MatchConflict("Pending order differs from the frozen member terms")
    shadow_match_worker.compatible(config)
    match = shadow_match_worker.match if forward else shadow_match_worker.calculate
    return match([*orders, order], starting_cash)


def _post(state, result, *, booked_ms=None):
    if booked_ms is None:
        booked_ms = state["clock_ms"]
    intent = state["pending"]
    order = intent["order"]
    member = state["members"][intent["member"]]
    sale = order["side"] == "SELL"
    shares, gross, cost = fill_totals(result["fills"])
    field = "bid" if sale else "ask"
    depth = D(intent[field + "_before"])
    cash = D(state["cash_usd"])
    if format(cash, "f") != intent["cash_before_usd"] or shares > min(D(order["size"]), depth):
        raise RuntimeError("Shared book, approved IOC or cash reservation did not reconcile")
    if sale:
        lot = member["lots"][order["asset"]]
        if D(order["size"]) > D(lot["shares"]) or D(intent["reserve_usd"]) != 0:
            raise RuntimeError("Sale exceeds its member's attributed exposure")
        lot["shares"] = str(D(lot["shares"]) - shares)
        change = gross - cost
    else:
        debit = gross + cost
        if debit > min(D(intent["reserve_usd"]), cash, D(member["available_usd"])):
            raise RuntimeError("Shared book, approved IOC or cash reservation did not reconcile")
        prior = member["lots"].get(order["asset"], {})
        if prior and not D(prior["shares"]):
            # Resolution is terminal. A fully sold lot remains in the journal only.
            prior = {}
        # A zero-fill repeat cannot move either the source or the simulated fill clock.
        entered = prior["entered_ms"] if prior and not shares else booked_ms
        lot = dict(shares=str(D(prior.get("shares","0")) + shares), entered_ms=entered,
                   acquired_shares=str(D(prior.get("acquired_shares","0")) + shares),
                   cost_basis_usd=str(D(prior.get("cost_basis_usd","0")) + debit))
        if order["book_model"] == "L2_MBP":
            source_end = intent.get("source_until_ms", intent["source_ms"])
            if prior:
                source_end = max(prior["source_entry_ms"], source_end) if shares else prior["source_entry_ms"]
            lot.update(source_entry_ms=source_end, condition=intent["condition"],
                       outcome_index=intent["outcome_index"])
        member["lots"][order["asset"]] = lot
        change = -debit
    remaining = format(depth - shares, "f")
    state["remaining_" + field + "s"][intent[field + "_key"]] = remaining
    if shares:
        state["last_fills"][order["asset"]] = {field + "_key": intent[field + "_key"], "decision_ms": intent["received_ms"]}
    state["cash_usd"] = format(cash + change, "f")
    state["fees_usd"] = str(D(state["fees_usd"]) + cost)
    member["available_usd"] = format(D(member["available_usd"]) + change, "f")
    member["fees_usd"] = str(D(member["fees_usd"]) + cost)
    posting = dict(intent, kind="matched", financial_effect="match", booked_ms=booked_ms, result=result,
                   **shadow_match_worker.matched_by(), gross_usd=str(gross),
                   fee_usd=str(cost), cash_after_usd=state["cash_usd"])
    posting[field + "_after"] = remaining
    state["journal"].append(posting)
    state.update(pending=None, cursor=state["cursor"] + 1)


def step_evidence(state, intent_id, expected):
    for row in state["journal"]:
        if row.get("step_id") == intent_id:
            if row["expected_version"] != expected:
                raise ValueError("This step identifier belongs to a different decision.")
            return {"outcome":"committed", "step_id":intent_id, "decision":row["kind"]}
    return None


def advance(run, *, expected=None, intent_id=None, receipt=False):
    """Advance one decision or reconcile the already committed pending simulated IOC."""
    validate_mode()
    with connect() as db:
        request, config, state = _read(db, run, lock=True)
        if intent_id:
            if not expected:
                raise ValueError("Choose an observed replay version.")
            if previous := step_evidence(state, intent_id, expected):
                return previous
        if expected is not None:
            check_view(state_version(db, run, state), expected)

        def finish(decision):
            if decision != "finished":
                if intent_id:
                    state["journal"][-1].update(step_id=intent_id, expected_version=expected)
                _save(db, run, state)
            if intent_id:
                return dict(outcome="unchanged" if decision == "finished" else "committed",
                            step_id=intent_id, decision=decision)
            if receipt:
                return decision, state_version(db, run, state)
            return decision

        if config["mode"] != "joint_shadow_replay":
            raise ValueError("Forward decisions require an active public polling generation.")
        if state["restore_hold"]:
            raise ValueError("Restored joint replay is held. Inspect the snapshot and release it explicitly.")
        if state["pending"]:
            _post(state, _match_pending(state, config=config))
            return finish("matched")
        if state["cursor"] == len(config["schedule"]):
            return finish("finished")
        index, member_id = config["schedule"][state["cursor"]]
        event = request["events"][index]
        when = event["received_ms"]
        in_window = when >= request["start_ms"] and event["source_ms"] <= when
        if in_window:
            state["clock_ms"] = max(state["clock_ms"], when)
            settled = _settle(state, when)
        if not in_window:
            decision = "outside replay window"
        elif member_id and event["side"] in ("BUY", "SELL", "TICK"):
            book = current_book(request["events"], event["asset"], when)
            try:
                decision = _claim(run, config, state, member_id, event, book, request, admit=True)
            except (EngineUnavailable, MatchCapacity, MatchInterrupted):
                if not settled:
                    raise
                # Discard any tentative sale history or protective trigger. Only
                # post the due return. The same claim remains at the cursor.
                _, _, state = _read(db, run)
                state["clock_ms"] = max(state["clock_ms"], when)
                _settle(state, when)
                return finish("capital_return")
        elif event["side"] == "RESOLVE":
            decision = _resolve(state, event)
        else:
            decision = "settlement clock" if event["side"] == "TICK" else "policy holds through resolution"
        if state["pending"] is None:
            state["cursor"] += 1
        record_decision(state, decision, event, index, member_id, state["clock_ms"])
        return finish(decision)


def control(run, action, member_id=None, *, expected=None):
    validate_mode()
    with connect() as db:
        _, cfg, state = _read(db, run, lock=True)
        before = state_version(db, run, state)
        check_view(before, expected)
        changed = False
        if action == "release":
            if state["restore_hold"]:
                changed = True
                state["last_released_cursor"] = state["cursor"]
                state["restore_hold"] = False
        else:
            key = str(member_id)
            if key not in state["members"] or action not in ("pause", "resume"):
                raise ValueError("Choose a member draft UUID and pause or resume")
            member = state["members"][key]
            if action == "pause":
                if not member["paused"]:
                    changed = True
                    state["controls"].append(dict(action=action, member=key, cursor=state["cursor"],
                                                  clock_ms=state["clock_ms"]))
                member["paused"] = True
                pending = state["pending"]
                if pending and pending["member"] == key and pending["order"]["side"] == "BUY":
                    changed = True
                    booked_ms = clock.now_ms() if cfg["mode"] == "joint_shadow_forward" else state["clock_ms"]
                    state["journal"].append(dict(pending, kind="unsent_entry_suppressed", financial_effect="cancel", booked_ms=booked_ms))
                    state.update(pending=None, cursor=state["cursor"] + 1)
            elif member["paused"]:
                changed = True
                shadow_match_worker.compatible(cfg)
                if reason := resume_blocker(cfg, state):
                    raise ValueError(reason)
                state["controls"].append(dict(action=action, member=key, cursor=state["cursor"],
                                              clock_ms=state["clock_ms"]))
                floor = state["clock_ms"]
                if cfg["mode"] == "joint_shadow_forward":
                    floor = max(floor, clock.now_ms())
                member.update(paused=False, floor_ms=floor)
                if cfg["mode"] == "joint_shadow_forward":
                    member["gap"] = False
        if changed:
            _save(db, run, state)
        return control_receipt(db, run, state, before, action, member_id)


def control_receipt(db, run, state, before, action, member_id=None):
    """Project the locked result independently of a later report or its availability."""
    version = state_version(db, run, state)
    return dict(action=action, shared_account_id=str(run), member=str(member_id) if member_id else None,
                reviewed_version=before, outcome="committed" if version != before else "unchanged",
                version=version, paused={key: item["paused"] for key, item in state["members"].items()},
                supervised=state.get("supervised"), restore_hold=state["restore_hold"])
