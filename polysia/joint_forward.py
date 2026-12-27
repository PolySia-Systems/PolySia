"""Supervised public observations for two strategies sharing one simulated cash ledger."""

import asyncio
from polysia.joint_identity import snapshot_digest
from polysia.public_sdk import protected_read
import json
from decimal import Decimal

from psycopg.types.json import Jsonb

from polysia import joint_shadow as ledger
from polysia.strategy_policy import EXIT_ON_LATER_SALE
from polysia.joint_coverage import retain_receipt
from polysia import shadow_public, shadow_match_worker
from polysia.foundation import connect, validate_mode
from polysia.joint_tape import SALE_PRIORITY, canonical_revisions, schedule
from polysia.public_identity import condition_key, same_condition, public_trade_key, same_source_facts
from polysia.shadow_capacity import omitted_sale, quarantined_future_sale, remember_omitted_sale
from polysia.pricing import SETTLEMENT_SECONDS, MAX_DELAY_MS, fresh_evidence, number
from polysia.shadow_evidence import public_page, resolution_conflict, book_facts, same_quote
from polysia.clock import now_ms
from polysia.errors import EngineUnavailable, MatchCapacity, MatchInterrupted
from polysia.operating import ObsoletePoll, check_generation, remaining_poll_ms
from polysia.shadow_store import PollLedger, reserve_subscription_slots


OBSERVATION_LIMIT = 512
EXIT_TAIL = 64
DECLINED_PER_HOLDING = 64
EXIT_EVIDENCE_BYTES = 64 * 1024
MAX_EXIT_EVENT_BYTES = 4096
SOURCE_FACTS = ("side", "source_ms", "asset", "condition", "outcome_index", "price", "shares", "payout", "transaction")


def create(run, drafts, cash, asset_cap, *, review, receipt=False, weights=None):
    validate_mode()
    revisions = canonical_revisions(drafts)
    budget = number(cash, maximum=Decimal(1000000), places=2)
    cap = number(asset_cap, maximum=budget, places=2)
    with connect() as db:
        db.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s,7311))", (str(run),))
        existing = db.execute("SELECT request,config,state FROM shadow_shared_accounts WHERE id=%s FOR SHARE", (run,)).fetchone()
        request = dict(revisions=revisions, starting_cash_usd=f"{budget:.2f}", asset_cap_usd=f"{cap:.2f}")
        if weights is not None:
            request["weights"] = weights
        if existing:
            if (existing[1]["mode"] != "joint_shadow_forward" or existing[0].get("weights") != weights
                    or any(existing[0].get(k) != v for k,v in request.items())):
                raise ValueError("This run ID already belongs to a different configuration")
            view = ledger.check_start(db, run, "joint_shadow_forward", request, existing[1]["members"], review, existing=existing)
            if view:
                return view
            return {"outcome":"unchanged"} if receipt else run
        members = ledger.load_members(db, revisions)
        ledger.allocate(cash, members, weights)
        from polysia.strategy_policy import supplied_only
        if any(map(supplied_only,members.values())):
            raise ValueError("Public activity does not prove complete leader shares. Use supplied Replay.")
        if any(m["policy"] != EXIT_ON_LATER_SALE or Decimal(m["entry_usd"]) > cap for m in members.values()):
            raise ValueError("Choose two later-sale drafts with fixed entries within the shared outcome limit.")
        config = dict(mode="joint_shadow_forward", evidence_model=ledger.DEPTH_EVIDENCE, source="public",
                      members=members, priority=SALE_PRIORITY, engine=shadow_match_worker.engine_label(),
                      reader_slots=len({m["leader"] for m in members.values()}),
                      fee_model="Assumed 1% of gross, rounded up to 0.000001 simulated USD",
                      settlement_model=f"Modeled return after {SETTLEMENT_SECONDS} seconds at the next polling receipt.",
                      valuation="Open shares are unmarked. Cash alone is not portfolio return.")
        config["matching"] = shadow_match_worker.binding(config)
        view = ledger.check_start(db, run, "joint_shadow_forward", request, members, review, config=config)
        if view:
            return view
        shadow_match_worker.prepare(config)
        start = now_ms()
        request["start_ms"] = start
        config["snapshot_sha256"] = snapshot_digest(request, config)
        state = ledger.initial_state(start, request["starting_cash_usd"], members)
        for member in state["members"].values():
            member.update(paused=True, gap=False)
        state.update(supervised=False, generation=0, remaining_bids={}, observations=[], queue=[], receipts=[],
                     last_poll_ms=None, last_attempt_ms=None, poll_token=None, poll_count=0, capacity_reached=False,
                     omitted=0, invalid_observations=[], latest_resolution_evidence={})
        db.execute("INSERT INTO shadow_shared_accounts VALUES (%s,%s,%s,%s)",
                   (run, Jsonb(request), Jsonb(config), Jsonb(state)))
    return {"outcome":"committed"} if receipt else run


def discard_pending(state, reason):
    intent = state["pending"]
    state["journal"].append(dict(intent, kind="unsent_" + intent["order"]["side"].lower() + "_suppressed",
                                 reason=reason, financial_effect="cancel", booked_ms=now_ms()))
    state.update(pending=None, cursor=state["cursor"] + 1)


def subscribe(run, enabled, expected=None, *, receipt=False):
    validate_mode()
    with connect() as db:
        db.execute("SELECT pg_advisory_xact_lock(81074021)")
        _, cfg, state = ledger._read(db, run, lock=True)
        if cfg["mode"] != "joint_shadow_forward":
            raise ValueError("Only a public forward account can be supervised.")
        before = ledger.state_version(db, run, state)
        ledger.check_view(before, expected)

        def result():
            if not receipt:
                return state
            action = "supervise" if enabled else "unsupervise"
            return ledger.control_receipt(db, run, state, before, action)

        if state["supervised"] == enabled:
            return result()
        if enabled:
            if state["restore_hold"]:
                raise ValueError("Release the inspected restore hold before starting observation.")
            shadow_match_worker.prepare(cfg)
            reserve_subscription_slots(db, cfg["reader_slots"])
        when = now_ms()
        for member in state["members"].values():
            member.update(paused=True, floor_ms=max(member["floor_ms"], when))
        if state["pending"] and state["pending"]["order"]["side"] == "BUY":
            discard_pending(state, "subscription changed")
        state.update(supervised=enabled, generation=state["generation"] + 1, poll_token=None, last_attempt_ms=None)
        state["controls"].append(dict(action="supervise" if enabled else "unsupervise", clock_ms=when))
        ledger._save(db, run, state)
        return result()


def holdings(cfg, state, leader):
    lots = {}
    for key, definition in cfg["members"].items():
        if definition["leader"] != leader:
            continue
        for asset, lot in state["members"][key]["lots"].items():
            if asset in state["terminal"] or asset in state.get("disputes", {}):
                lots[asset] = dict(size=lot["shares"], condition=lot["condition"], outcome_index=lot["outcome_index"],
                                   resolved=True, monitor_resolution=True)
            elif Decimal(lot["shares"]):
                lots[asset] = dict(size=lot["shares"], condition=lot["condition"],
                                   outcome_index=lot["outcome_index"], resolved=False)
    return lots


def last_reader_ms(state, leader):
    for receipt in reversed(state["receipts"]):
        if leader in receipt["readers"] and leader not in receipt["issues"]:
            return receipt["readers"][leader]["received_ms"]
    return 0


async def read_one(leader, floor, lots):
    try:
        try:
            rows, clipped, received, resolutions = await shadow_public.fetch(
                dict(leader=leader, policy=EXIT_ON_LATER_SALE), floor, lots
            )
            issue = None
        except shadow_public.ActivityUnavailable as exc:
            rows, clipped, received, resolutions, issue = exc.rows, False, exc.received, exc.resolutions, str(exc)
        return public_page(rows, sale_policy=True), clipped, received, resolutions, issue
    except Exception as exc:
        return [], False, now_ms(), {}, type(exc).__name__


def bid_level(book):
    return [format(Decimal(book["bid"]).normalize(), "f"), format(Decimal(book["bid_size"]).normalize(), "f")]


def wire_bytes(value):
    return len(json.dumps(value, separators=(",", ":"), ensure_ascii=True).encode("ascii"))


def holding_lots(cfg, state, leader, asset):
    return {key: member["lots"][asset] for key, member in state["members"].items()
            if cfg["members"][key]["leader"] == leader and asset in member["lots"]
            and Decimal(member["lots"][asset]["shares"]) > 0}


def keep_event(run, cfg, state, event, when, reader_issue, books_used, busy):
    count = len(state["observations"])
    if count < OBSERVATION_LIMIT:
        return True
    state["capacity_reached"] = True
    side, asset, leader = event["side"], event["asset"], event["leader"]
    if asset in state.get("disputes", {}) or asset in state["terminal"]:
        return False
    lots = holding_lots(cfg, state, leader, asset)
    if side == "RESOLVE":
        # Terminal data is shared across wallets. Store at most one qualified
        # row per held asset. inspect_terminal_batch durably captures disputes.
        held = any(Decimal(m["lots"].get(asset, {}).get("shares", "0")) > 0
                   for m in state["members"].values())
        return (held and event["source_ms"] <= event["received_ms"] <= when and
                not any(e["side"] == "RESOLVE" and e["asset"] == asset and
                        e["source_ms"] <= e["received_ms"] <= when
                        for e in state["observations"][OBSERVATION_LIMIT:]))
    if not lots:
        return False
    if (side != "SELL" or reader_issue or
            not state["clock_ms"] <= event["received_ms"] <= when or
            not fresh_evidence(event["source_ms"], event.get("book"), event["received_ms"], when)):
        return False
    book = event.get("book") or {}
    if not book.get("hash"):
        return False
    snapshot = (leader, asset, book["source_ms"])
    if snapshot in books_used:
        return False
    protected = count >= OBSERVATION_LIMIT + EXIT_TAIL
    if protected:
        if (leader, asset) in busy or wire_bytes(event) > MAX_EXIT_EVENT_BYTES:
            return False
        lots = {key: lot for key, lot in lots.items() if lot.get("exit_evidence_bytes", 0) < EXIT_EVIDENCE_BYTES}

    # The normal claim preview writes only a new pending pointer. Dispatch
    # verifies the current ledger and durably approves each queued intent.
    preview = dict(state, pending=None)
    try:
        number(event["shares"])
        number(book["minimum"], places=2)
        for key, lot in lots.items():
            decision = ledger._claim(run, cfg, preview, key, event, book, {"recorded": {"source": "public"}})
            if decision == "approved" and (not protected or lot.get("empty_bid") != bid_level(preview["pending"]["order"]["book"])):
                break
        else:
            return False
    except (ValueError, KeyError, TypeError):
        return False
    if protected:
        busy.add((leader, asset))
    books_used.add(snapshot)
    return True


def dispute(state, asset, when, reason, evidence):
    disputes = state.setdefault("disputes", {})
    if asset in disputes:
        return
    returned = sum((Decimal(j["returned_usd"]) for j in state["journal"]
                    if j["kind"] == "capital_return" and j["asset"] == asset), Decimal(0))
    record = dict(reason=reason, received_ms=when, evidence=evidence, restricted_return_usd=format(returned, "f"))
    disputes[asset] = record
    state["journal"].append(dict(record, kind="settlement_disputed", financial_effect="dispute", member=None, asset=asset, booked_ms=when))
    for member in state["members"].values():
        if asset in member["lots"]:
            member["lots"][asset]["settlement_disputed"] = True
        member.update(gap=True, paused=True)


def inspect_terminal_batch(state, batches, when):
    """Compare every participant's affirmative terminal evidence before maturing or posting any payout."""
    assets = {asset for member in state["members"].values() for asset in member["lots"]}
    incoming = [e for wallet, (rows, *_rest) in batches.items() for e in rows
                if e["leader"] == wallet and e["side"] == "RESOLVE"]
    # General observations can still open a lot later in this batch. Once
    # entries are held, unrelated terminal claims cannot create new disputes.
    inspecting = assets if state["capacity_reached"] or len(state["observations"]) >= OBSERVATION_LIMIT else (
        assets | {e["asset"] for e in incoming})
    for asset in inspecting:
        if asset in state.get("disputes", {}):
            continue
        lots = [m["lots"][asset] for m in state["members"].values() if asset in m["lots"]]
        events = [e for e in (*state["observations"], *incoming) if e["side"] == "RESOLVE" and e["asset"] == asset]
        conditions = {condition_key(lot["condition"]) for lot in lots}
        outcomes = {lot["outcome_index"] for lot in lots}
        payouts = set()
        evidence = []
        prior = state["terminal"].get(asset)
        if prior:
            payouts.add(Decimal(prior["payout"]))
            evidence.append(dict(prior, basis="recorded terminal"))
        issue = None
        for event in events:
            conditions.add(condition_key(event.get("condition")))
            if event.get("outcome_index") is not None:
                outcomes.add(event["outcome_index"])
            evidence.append({k:event.get(k) for k in ("leader","id","source_ms","condition","outcome_index","payout")})
            try:
                payouts.add(number(event["payout"], maximum=Decimal(1), places=6, zero=True))
            except (KeyError, ValueError):
                issue = "unusable terminal payout"
            if (event["source_ms"] > event["received_ms"] or any(l["entered_ms"] > event["source_ms"] for l in lots)
                    or event.get("lifecycle", "resolved") != "resolved"):
                issue = "inconsistent terminal lifecycle or source time"
        if len(conditions) != 1 or None in conditions or len(outcomes) > 1 or len(payouts) > 1:
            issue = "conflicting terminal payout or outcome identity"
        details = [dict(metadata[condition], leader=wallet, condition=condition)
                   for wallet, (_rows, _clipped, _received, metadata, _error) in batches.items()
                   for condition in conditions if condition in metadata]
        lifecycle_issue = resolution_conflict(details, payouts, next(iter(outcomes)) if len(outcomes) == 1 else None)
        if lifecycle_issue:
            issue = lifecycle_issue
            evidence.extend(details)
        if issue:
            dispute(state, asset, when, issue, evidence)


def identities(event):
    leader = event["leader"]
    trade = public_trade_key(event)
    return [(leader, event["id"]), (leader, trade)] if trade is not None else [(leader, event["id"])]


def receipt_conflicts(observations, batches, declined):
    """Include omitted rows when checking source identity and shared book corrections."""
    sources, books, current_books = {}, {}, {}
    bad_sources, bad_books, issues = set(), set(), {}
    def inspect(event, incoming):
        keys = identities(event)
        redelivery = incoming and any(key in sources for key in keys)
        for key in keys:
            prior = sources.setdefault(key, event)
            if incoming:
                fields = (("asset", "condition", "outcome_index", "payout")
                          if prior["side"] == event["side"] == "RESOLVE" else SOURCE_FACTS)
                if not same_source_facts(prior, event, fields):
                    bad_sources.add(key)
                    issues[event["leader"]] = "conflicting observation identity"
        book = event.get("book")
        if book:
            key = (event["asset"], book["source_ms"])
            values = book_facts(book)
            # A redelivery never changes its own frozen quote. Its current
            # market observation still participates in cross-reader consensus.
            snapshots = []
            if not redelivery:
                snapshots.append(books)
            if incoming:
                snapshots.append(current_books)
            for snapshots_by_time in snapshots:
                versions = snapshots_by_time.setdefault(key, {})
                versions.setdefault(values, set()).add(event["leader"])
                if incoming and len(versions) > 1:
                    bad_books.add(key)
                    for wallets in versions.values():
                        issues.update((wallet, "conflicting book at identical source time") for wallet in wallets)
    for event in observations:
        inspect(event, False)
    for wallet_scopes in declined.values():
        for scope in wallet_scopes.values():
            for event in scope["events"]:
                inspect(event, False)
    seen = set(sources)
    for leader, (rows, *_rest) in batches.items():
        for event in rows:
            if event["leader"] == leader:
                inspect(event, True)
            else:
                issues[leader] = "wrong source wallet"
    return seen, bad_sources, bad_books, issues


def prune_declines(cfg, state, when):
    declined = state.setdefault("exit_declines", {})
    cutoff = when - MAX_DELAY_MS
    for leader, scopes in list(declined.items()):
        for asset, scope in list(scopes.items()):
            scope["events"] = [e for e in scope["events"] if e["source_ms"] >= cutoff]
            protected_holding = scope.get("future_sale_filter") and holding_lots(cfg, state, leader, asset)
            if not scope["events"] and not protected_holding and scope["floor_ms"] < cutoff:
                del scopes[asset]
        if not scopes:
            del declined[leader]
    return declined


def remember_decline(cfg, state, event, when, declined):
    leader, asset = event["leader"], event["asset"]
    if (event["side"] != "SELL" or event["source_ms"] < when - MAX_DELAY_MS
            or not holding_lots(cfg, state, leader, asset)):
        return
    scope = declined.setdefault(leader, {}).setdefault(asset, {"events": [], "floor_ms": 0})
    if event["source_ms"] > min(when, event["received_ms"]):
        remember_omitted_sale(scope, dict(event, received_ms=min(when, event["received_ms"])), MAX_DELAY_MS)
        return
    if event["source_ms"] <= scope["floor_ms"]:
        return
    fields = (*SOURCE_FACTS, "id", "leader", "received_ms")
    scope["events"].append({key: event[key] for key in fields if key in event})
    if len(scope["events"]) > DECLINED_PER_HOLDING:
        floor = min(row["source_ms"] for row in scope["events"])
        scope.update(floor_ms=floor, events=[row for row in scope["events"] if row["source_ms"] > floor])


def ingest(run, cfg, state, batches, when):
    declined = prune_declines(cfg, state, when)
    seen, bad_sources, bad_books, issues = receipt_conflicts(state["observations"], batches, declined)
    used = set()
    busy = {(e["leader"], e["asset"]) for i, _ in state["queue"][state["cursor"]:]
            if i >= OBSERVATION_LIMIT + EXIT_TAIL and (e := state["observations"][i])["side"] == "SELL"}
    for leader, (rows, clipped, received, resolutions, error) in batches.items():
        state["latest_resolution_evidence"][leader] = resolutions
        member_floors = [state["members"][k]["floor_ms"] for k, m in cfg["members"].items() if m["leader"] == leader]
        previous = max(last_reader_ms(state, leader), min(member_floors))
        if error or clipped or not 0 <= received - previous <= MAX_DELAY_MS:
            issues.setdefault(leader, error or ("activity continuation remains" if clipped else "poll interval exceeded 30 seconds"))
    for leader, (rows, *_rest) in batches.items():
        for event in rows:
            if event["leader"] != leader:
                continue
            keys = identities(event)
            if any(key in seen for key in keys):
                continue
            scope = declined.get(leader, {}).get(event["asset"], {})
            if event["side"] == "SELL" and quarantined_future_sale(scope, event):
                issues.setdefault(leader, "Sale identity may repeat an earlier future-dated receipt. Waiting for a distinct sale.")
                state["omitted"] += 1
                seen.update(keys)
                continue
            if ((event["side"] == "SELL" and (event["source_ms"] <= scope.get("floor_ms", 0) or omitted_sale(scope, event)))
                    or not keep_event(run, cfg, state, event, when, leader in issues, used, busy)):
                state["omitted"] += 1
                remember_decline(cfg, state, event, when, declined)
                seen.update(keys)
                continue
            seen.update(keys)
            state["observations"].append(event)
    if bad_books or bad_sources:
        invalid = set(state["invalid_observations"])
        for index, event in enumerate(state["observations"]):
            book = event.get("book")
            if (any(key in bad_sources for key in identities(event)) or
                    (book and (event["asset"], book["source_ms"]) in bad_books)):
                invalid.add(index)
        state["invalid_observations"] = sorted(invalid)
    for key, member in state["members"].items():
        leader = cfg["members"][key]["leader"]
        if leader in batches:
            previous = max(last_reader_ms(state, leader), member["floor_ms"])
            status = shadow_public.continuity(member, previous, batches[leader][2], issues.get(leader))
            if status == "gap":
                member.update(gap=True, paused=True)
        if state["capacity_reached"]:
            member["paused"] = True
    return issues


def revalidated(event, rows):
    key = public_trade_key(event)
    original = event.get("book") or {}
    if not original.get("hash"):
        return False
    for row in rows:
        if row["id"] != event["id"] and (key is None or public_trade_key(row) != key):
            continue
        book = row.get("book") or {}
        return same_source_facts(event, row, SOURCE_FACTS) and same_quote(original, book, event["side"])
    return False


def step(db, run, request, cfg, state, rows_by_wallet, issues, owner, result=None):
    when = now_ms()
    index, key = state["queue"][state["cursor"]]
    event = state["observations"][index]
    side, asset, leader = event["side"], event["asset"], event["leader"]
    pending = state["pending"]
    journal_start = len(state["journal"])
    condition = condition_key(event.get("condition"))
    terminal = any(r["side"] == "RESOLVE" and r["source_ms"] <= r["received_ms"] <= when
                   and (r["asset"] == asset or (condition and condition_key(r.get("condition")) == condition))
                   for r in state["observations"]) or any(
        metadata.get(condition, {}).get("status") == "resolved"
        for metadata in state["latest_resolution_evidence"].values())
    if pending:
        fresh = fresh_evidence(pending["source_ms"], pending["order"]["book"], pending["received_ms"], when)
        suppressed = (not fresh or pending["source_ms"] <= state["members"][key]["floor_ms"]
                      or terminal or leader in issues or index in state["invalid_observations"]
                      or asset in state.get("disputes", {}) or (side == "BUY" and bool(state.get("disputes"))))
        if pending["poll_token"] != owner.token:
            suppressed |= not revalidated(event, rows_by_wallet[leader])
        if side == "BUY":
            suppressed |= state["members"][key]["paused"] or shadow_public.increase_superseded(event, rows_by_wallet[leader])
        if suppressed:
            discard_pending(state, "public evidence expired, changed, incomplete or superseded")
        elif result is None:
            return True
        else:
            ledger._post(state, result, booked_ms=when)
    else:
        if event["received_ms"] <= when:
            state["clock_ms"] = max(state["clock_ms"], event["received_ms"])
        if asset in state.get("disputes", {}) or (side == "BUY" and state.get("disputes")):
            decision = "settlement disputed; shared entries and affected outcome held"
        elif index in state["invalid_observations"]:
            decision = "conflicting public evidence"
        elif event["source_ms"] > event["received_ms"] or event["received_ms"] > when:
            decision = "future source evidence"
        elif side == "RESOLVE":
            try:
                payout = number(event["payout"], maximum=Decimal(1), places=6, zero=True)
                if any(not same_condition(lot.get("condition"),event.get("condition")) for m in state["members"].values()
                       if (lot := m["lots"].get(asset))):
                    raise ValueError("terminal condition differs from held outcome")
                decision = ledger._resolve(state, dict(event, payout=str(payout)))
            except (KeyError, ValueError):
                decision = "invalid or conflicting terminal evidence; inspect the shared holding"
                for member in state["members"].values():
                    if asset in member["lots"]:
                        member.update(paused=True, gap=True)
        elif side not in ("BUY", "SELL"):
            decision = event.get("reason", "unsupported action")
        elif event["received_ms"] < state["clock_ms"]:
            decision = "receipt predates committed shared decisions"
        elif event["source_ms"] <= state["members"][key].get("recovered_ms", 0):
            decision = "observed during interruption · awaiting a fresh opportunity"
        elif terminal or leader in issues or when - event["source_ms"] > MAX_DELAY_MS:
            decision = "expired, incomplete or terminal public evidence"
        elif not revalidated(event, rows_by_wallet[leader]):
            decision = "trade no longer verified by this public observation poll"
        else:
            try:
                number(event["shares"])
                decision = ledger._claim(run, cfg, state, key, event, event.get("book"),
                                         dict(request, recorded={"source":"public"}, events=state["observations"]),
                                         checked_ms=when, admit=True, recheck=now_ms)
            except (ValueError, KeyError, TypeError):
                decision = "invalid or missing public execution evidence"
        if (state["pending"] and side == "SELL" and index >= OBSERVATION_LIMIT + EXIT_TAIL and
                state["members"][key]["lots"][asset].get("empty_bid") == bid_level(state["pending"]["order"]["book"])):
            state["pending"] = None
            decision = "unchanged bids after native nonfill"
        ledger.record_decision(state, decision, event, index, key, when)
        if state["pending"]:
            state["pending"]["poll_token"] = owner.token
        else:
            state["cursor"] += 1
    if side == "SELL" and index >= OBSERVATION_LIMIT + EXIT_TAIL:
        lot = state["members"][key]["lots"].get(asset)
        if lot is not None:
            # The queue owns the one in-flight receipt until it is disposed.
            # Only evidence actually retained consumes this holding's storage.
            retained = wire_bytes(state["journal"][journal_start:]) + (0 if pending else wire_bytes(event))
            lot["exit_evidence_bytes"] = lot.get("exit_evidence_bytes", 0) + retained
            if pending and not suppressed and result is not None:
                if result["fills"]:
                    lot.pop("empty_bid", None)
                else:
                    lot["empty_bid"] = bid_level(pending["order"]["book"])
    ledger._save(db, run, state)
    return False


def independent_exit(event, lots, waiting):
    """Only these readers can observe a terminal for the condition or sell its finite bids."""
    asset = event["asset"]
    if event["side"] != "SELL" or asset not in lots[event["leader"]]:
        return False
    condition = condition_key(event.get("condition"))
    return all(asset not in lots[leader] and
               all(condition_key(lot["condition"]) != condition for lot in lots[leader].values()) for leader in waiting)


def dispatch_queue(db, run, owner, initial, lots, batches, unread, waiting, issues):
    """Persist reader evidence and its complete recoverable queue before any native work."""
    start = len(initial["observations"])
    old_queue = len(initial["queue"])
    with db.transaction():
        _, cfg, state = ledger._read(db, run, lock=True)
        check_generation(state, owner)
        when = now_ms()
        inspect_terminal_batch(state, batches, when)
        issues.update(ingest(run, cfg, state, unread, when))
        # A previous attempt's unposted intent and its queue keep their original identities.
        # Re-order only this attempt's new, still unclaimed work at the common cash boundary.
        completed = {tuple(claim) for claim in state["queue"][old_queue:state["cursor"]]}
        new = state["observations"][start:]
        claims = []
        for i, member in schedule({"events":new}, cfg["members"]):
            index, event = start + i, new[i]
            if (index, member) in completed:
                continue
            if index >= OBSERVATION_LIMIT + EXIT_TAIL and event["side"] == "SELL":
                lot = state["members"][member]["lots"].get(event["asset"])
                if not lot or not Decimal(lot["shares"]) or lot.get("exit_evidence_bytes", 0) >= EXIT_EVIDENCE_BYTES:
                    continue
            claims.append([index, member])
        keep = max(old_queue, state["cursor"])
        if waiting:
            ready = [claim for claim in claims if independent_exit(state["observations"][claim[0]], lots, waiting)]
            # A sale cannot fund an earlier available buy retroactively. Real wallet receipts
            # stamp a completed page once, but retained and injected evidence can span receipts.
            earliest_buy = min((e["received_ms"] for e in new if e["side"] == "BUY"), default=None)
            if earliest_buy is not None:
                ready = [claim for claim in ready if state["observations"][claim[0]]["received_ms"] <= earliest_buy]
            priority = {tuple(claim) for claim in ready}
            claims = ready + [claim for claim in claims if tuple(claim) not in priority]
            stop = keep + len(ready)
            for position in range(state["cursor"], old_queue):
                index, _ = state["queue"][position]
                event = state["observations"][index]
                if event["leader"] not in batches or not independent_exit(event, lots, waiting):
                    stop = position
                    break
        else:
            stop = keep + len(claims)
        state["queue"][keep:] = claims
        receipt = dict(received_ms=when, new=len(new), issues=issues, token=owner.token, complete=not waiting,
                       readers={k:dict(rows=len(v[0]), clipped=v[1], received_ms=v[2], error=v[4])
                                for k,v in batches.items()})
        retain_receipt(state, receipt)
        if not waiting:
            state["last_poll_ms"] = when
            state["poll_count"] += 1
        ledger._save(db, run, state)
    return stop


def dispatch_steps(db, run, owner, batches, waiting, issues, stop):
    rows_by_wallet = {leader: batch[0] for leader, batch in batches.items()}
    while True:
        with db.transaction():
            request, cfg, state = ledger._read(db, run, lock=True)
            check_generation(state, owner)
            if state["cursor"] >= stop:
                if not waiting:
                    when = now_ms()
                    if ledger._settle(state, when, booked_ms=when):
                        ledger._save(db, run, state)
                return
            settled = False
            if not waiting and not state["pending"]:
                index, _ = state["queue"][state["cursor"]]
                when = now_ms()
                cutoff = min(when, state["observations"][index]["received_ms"])
                settled = ledger._settle(state, cutoff, booked_ms=when)
            refusal = None
            try:
                needs_match = step(db, run, request, cfg, state, rows_by_wallet, issues, owner)
            except (EngineUnavailable, MatchCapacity, MatchInterrupted) as error:
                if not settled:
                    raise
                # Admission may have mutated tentative sale or trigger state.
                # Reread under the same lock and retain only the complete
                # receipt's eligible returns. Leave this claim at the cursor.
                _, _, original = ledger._read(db, run)
                original["clock_ms"] = max(original["clock_ms"], cutoff)
                ledger._settle(original, cutoff, booked_ms=when)
                ledger._save(db, run, original)
                refusal = error
        if refusal is not None:
            raise refusal
        if needs_match:
            result = ledger._match_pending(state, config=cfg, forward=True)
            intent = state["pending"]
            with db.transaction():
                request, cfg, state = ledger._read(db, run, lock=True)
                check_generation(state, owner)
                if state["pending"] == intent:
                    step(db, run, request, cfg, state, rows_by_wallet, issues, owner, result)


def dispatch(run, owner, initial, lots, batches, unread, waiting, issues):
    with connect() as db:
        stop = dispatch_queue(db, run, owner, initial, lots, batches, unread, waiting, issues)
        dispatch_steps(db, run, owner, batches, waiting, issues, stop)


async def poll_readers(run, owner, cfg, initial):
    leaders = sorted({m["leader"] for m in cfg["members"].values()})
    lots = {leader: holdings(cfg, initial, leader) for leader in leaders}
    batches, unread, issues = {}, {}, {}
    tasks = {}
    try:
        for leader in leaders:
            earliest = min(initial["members"][key]["floor_ms"] for key, m in cfg["members"].items()
                           if m["leader"] == leader)
            floor = max(earliest, last_reader_ms(initial, leader) - MAX_DELAY_MS)
            task = asyncio.create_task(read_one(leader, floor, lots[leader]))
            tasks[task] = leader
        while tasks:
            done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
            for task in sorted(done, key=tasks.get):
                leader = tasks.pop(task)
                batches[leader] = unread[leader] = task.result()
            waiting = set(tasks.values())
            if waiting and not any(independent_exit(e, lots, waiting) for rows, *_ in unread.values()
                                   for e in rows if e["leader"] in lots):
                continue
            # SDK reads continue on the event loop during the DB commits and native match.
            await asyncio.to_thread(dispatch, run, owner, initial, lots, batches, unread, waiting, issues)
            unread.clear()
    finally:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
    return dict(readers=len(batches), observed=sum(len(batch[0]) for batch in batches.values()), issues=issues)


def poll(run, generation):
    validate_mode()
    with connect() as guard:
        if not guard.execute("SELECT pg_try_advisory_xact_lock(hashtextextended(%s,7312))", (str(run),)).fetchone()[0]:
            return dict(deferred="another joint poll is running")
        with connect() as db:
            _, cfg, state = ledger._read(db, run, lock=True)
            if cfg["mode"] != "joint_shadow_forward" or state["restore_hold"] or not state["supervised"]:
                raise ObsoletePoll("Joint observation is disabled or restored")
            check_generation(state, generation)
            started = now_ms()
            if remaining := remaining_poll_ms(state, started):
                return dict(deferred="poll cadence", retry_after_ms=remaining)
            owner = PollLedger.SHARED.claim(db, run, state, generation, started)
        if owner is None:
            return dict(deferred="unfinished poll held for reconciliation")
        with PollLedger.SHARED.holding(run, owner):
            return protected_read(poll_readers(run, owner, cfg, state))
