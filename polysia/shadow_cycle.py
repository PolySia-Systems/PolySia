"""One bounded Shadow run. PostgreSQL owns approvals and cash, Nautilus owns matching."""

from contextlib import contextmanager, nullcontext
from decimal import Decimal
from typing import NamedTuple
from uuid import UUID, uuid4

from psycopg.types.json import Jsonb

from polysia.strategy_policy import EXIT_ON_LATER_SALE
from polysia import shadow_match_worker
from polysia.errors import EngineUnavailable, MatchCapacity, MatchConflict, MatchInterrupted
from polysia.foundation import connect
from polysia.public_identity import condition_key, outcome_key, sale_policy_identity, ambiguous_sale, public_trade_key, same_source_facts
from polysia.shadow_capacity import omitted_sale, ordinary_room, quarantined_future_sale, remember_omitted_sale
from polysia.shadow_evidence import MAX_EVENTS, Observation, SaleNoticeObservation, resolution_conflict, require_sale_terms, validate_observation
from polysia.pricing import SETTLEMENT_MS, resolution_value
from polysia.clock import now_ms
from polysia.operating import PollOwner, check_generation
from polysia.shadow_store import append, cancel_unsent, check_control, control_version, read, replay_terms, save

from polysia.pricing import TARGET_SHORTFALL, SIZE_PLACES, MAX_DELAY_MS, MAX_INTENTS, fresh_evidence, executable_price, fill_totals, entry_target, number, timestamp

D = Decimal
MAX_OBSERVATIONS = 512


class CashShortfall(NamedTuple):
    spendable_usd: str
    required_entry_usd: str
    reason: str = "fixed entry exceeds remaining spendable cash"


def journal_skip(db, run_id, event, decision, *, intent_limit=False):
    evidence = dict(source_id=event["id"])
    if intent_limit:
        evidence["intent_limit"] = True
    if isinstance(decision, CashShortfall):
        reason = decision.reason
        evidence.update(spendable_usd=decision.spendable_usd, required_entry_usd=decision.required_entry_usd)
    else:
        reason = decision
    append(db, run_id, "skipped", event["received_ms"], dict(evidence, reason=reason))
    return reason


def observation_gap(db, run_id, state, event, reason):
    if not state["gap"]:
        append(db, run_id, "gap", event["received_ms"],
               dict(reason=reason, asset=event["asset"], source_id=event["id"]))
        state["gap"] = True
    return reason


def record_observation(db, run_id, event):
    db.execute("INSERT INTO shadow_observations VALUES (%s,%s,%s)", (run_id, event["id"], Jsonb(event)))
    append(db, run_id, "observed", event["received_ms"], dict(source_id=event["id"], asset=event["asset"], action=event["side"]))


def omit_delivery(db, run_id, state, event, reason):
    usage = state["admission"]
    usage["omitted_deliveries"] += 1
    usage["last_omission"] = dict(source_id=event["id"], at_ms=event["received_ms"], reason=reason)
    save(db, run_id, state)
    return reason


def resume_blocker(state):
    if state.get("disputes"):
        return "New entries are held while a terminal payout is disputed."
    if state.get("capacity_reached") or state.get("intent_limit"):
        return "This bounded run has finished admitting entries. Inspect remaining obligations."
    return None


def control(run_id, action, replay_ms=None, reason=None, *, generation=None, public_only=False, expected=None, receipt=False):
    with connect() as db:
        cfg, state = read(db, run_id, locked=True)
        check_control(db, run_id, state, expected)
        if public_only and cfg["source"] != "public":
            raise ValueError("Use the explicit replay clock in the operator command for replay runs.")
        check_generation(state, generation)
        if cfg["source"] == "public" and replay_ms is not None:
            raise ValueError("Public runs use the receiver clock")
        when = max(state["cursor_ms"], timestamp(replay_ms) if replay_ms is not None else
                   (now_ms() if cfg["source"] == "public" else state["cursor_ms"]))
        pending = state["pending"]
        changes = {"cursor_ms": when}
        if action in ("gap", "pause"):
            cancel_unsent(db, run_id, state, action, when)
            changes["gap" if action == "gap" else "paused"] = True
        elif action == "resume":
            shadow_match_worker.compatible(cfg)
            # Never trade observations collected before this new cutoff.
            if blocker := resume_blocker(state):
                raise ValueError(blocker)
            changes.update(paused=False, gap=False, floor_ms=when)
        else:
            raise ValueError("Unknown run control")
        # Every accepted command has a new journal receipt, even at the same clock.
        if pending != state["pending"] or any(state[key] != value for key, value in changes.items()):
            state.update(changes)
            save(db, run_id, state)
        append(db, run_id, action, when, dict(reason=reason, floor_ms=state["floor_ms"]))
        return control_version(db, run_id, state) if receipt else state


def terminal_identity_issue(event, lot):
    if (sale_policy_identity(event, public=False)
            or (lot and outcome_key(event) != outcome_key(lot))):
        return "terminal outcome identity is missing or differs from copied holding"
    if event.get("lifecycle", "resolved") != "resolved":
        return "terminal lifecycle is not resolved"
    return None


def hold_conflicting_payouts(run_id, rows, generation, when, metadata):
    """Compare the whole receipt before any event can mature simulated capital."""
    payouts = {}
    for row in rows:
        if row["side"] == "RESOLVE" and row["source_ms"] <= row["received_ms"]:
            payouts.setdefault(row["asset"], []).append(row)
    if not payouts and not metadata:
        return
    with connect() as db:
        cfg, state = read(db, run_id, locked=True)
        check_generation(state, generation)
        changed = False
        for asset, lot in state["lots"].items():
            detail = metadata.get(condition_key(lot.get("condition")))
            events = payouts.get(asset, ())
            if cfg["policy"] == EXIT_ON_LATER_SALE:
                events = [row for row in events if not terminal_identity_issue(row, lot)]
            if (not events and not detail) or asset in state.get("disputes", {}):
                continue
            values = {number(row["payout"], maximum=D(1), places=6, zero=True) for row in events}
            if values or lot.get("resolved"):
                previous = db.execute("SELECT event->>'payout' FROM shadow_observations WHERE run_id=%s "
                                      "AND event->>'asset'=%s AND event->>'side'='RESOLVE' "
                                      "AND (event->>'source_ms')::bigint <= (event->>'received_ms')::bigint",
                                      (run_id, asset))
                values.update(D(value) for value, in previous)
            issue = resolution_conflict([detail] if detail else [], values, lot.get("outcome_index"))
            if issue is None:
                continue
            returned = db.execute("SELECT coalesce(sum((evidence->>'amount')::numeric),0) FROM shadow_journal "
                                  "WHERE run_id=%s AND kind='modeled_capital_return' AND evidence->>'asset'=%s",
                                  (run_id, asset)).fetchone()[0]
            dispute = dict(asset=asset, payouts=[str(v) for v in sorted(values)], received_ms=when,
                           reason=issue, resolution=detail, restricted_return_usd=format(returned, "f"))
            changed = True
            state.setdefault("disputes", {})[asset] = dispute
            state.update(paused=True, gap=True)
            cancel_unsent(db, run_id, state, dispute["reason"], when, include_sale=True)
            append(db, run_id, "settlement_disputed", when, dispute)
        if changed:
            save(db, run_id, state)


def settle_due(db, run_id, state, when):
    remaining = []
    for item in state["receivables"]:
        if item["due_ms"] > when or item["asset"] in state.get("disputes", {}):
            remaining.append(item)
        else:
            state["cash"] = format(D(state["cash"]) + D(item["amount"]), "f")
            append(db, run_id, "modeled_capital_return", when, item)
    changed = len(remaining) != len(state["receivables"])
    state["receivables"] = remaining
    return changed


@contextmanager
def observation_transaction(permit):
    with connect() as db:
        yield db
        if permit is not None:
            permit.check(db, final=True)


def observe(run_id, event, *, source="replay", superseded=False, generation=None, permit=None):
    """Persist each source identity once. Commit approval before the separate match step."""
    delivery = validate_observation(event)
    decision, _ = _record(run_id, delivery, source, superseded, generation, permit)
    return decision


def _process_observation(run_id, event, *, source, superseded=False, generation=None, permit=None):
    """Match only after the recording committed with a new or prior pending intent."""
    if type(event) not in (Observation, SaleNoticeObservation):
        raise TypeError("Expected admitted observation")
    decision, pending = _record(run_id, event, source, superseded, generation, permit)
    if pending:
        recover(run_id, generation=generation, permit=permit)
    return decision


def _record(run_id, event, source, superseded, generation, permit):
    with observation_transaction(permit) as db:
        cfg, state = read(db, run_id, locked=True, permit=permit)
        check_generation(state, generation)
        if cfg["source"] != source or cfg["leader"] != event["leader"]:
            raise ValueError("Input source or leader differs from run snapshot")
        if cfg["policy"] == EXIT_ON_LATER_SALE:
            require_sale_terms(event)
        when = event["received_ms"]
        isolate = (event["side"] in ("BUY", "SELL")
                   and any(item["due_ms"] <= when for item in state["receivables"]))

        # Keep the original row lock and the final permit check outside the
        # savepoint. Only a clock already admitted by the writer can settle.
        prior = len(state["receivables"])
        try:
            with db.transaction() if isolate else nullcontext():
                decision = _record_locked(db, run_id, cfg, state, event, source, superseded)
            return decision, decision == "recorded" and bool(state["pending"])
        except (EngineUnavailable, MatchCapacity, MatchInterrupted) as error:
            if not isolate or len(state["receivables"]) >= prior:
                raise
            # Discard the failed delivery and all tentative capacity changes.
            # Advance the clock so earlier orders cannot spend a later return.
            _, original = read(db, run_id)
            if not settle_due(db, run_id, original, when):
                raise
            original["cursor_ms"] = when
            save(db, run_id, original)
            refusal = error
    raise refusal


def _record_locked(db, run_id, cfg, state, event, source, superseded):
    when = event["received_ms"]
    observed = event["source_ms"]
    asset = event["asset"]
    side = event["side"]
    if side == "RESOLVE" and cfg["policy"] == EXIT_ON_LATER_SALE:
        issue = terminal_identity_issue(event, state["lots"].get(asset))
        if issue:
            return omit_delivery(db, run_id, state, event, issue)
    existing = db.execute("SELECT event FROM shadow_observations WHERE run_id=%s AND source_id=%s",
                          (run_id, event["id"])).fetchone()
    # A provider may redeliver the same trade under a different source ID.
    trade_key = public_trade_key(event) if source == "public" and not existing else None
    if trade_key:
        candidates = db.execute("SELECT event FROM shadow_observations WHERE run_id=%s "
                                "AND lower(event->>'transaction')=%s AND event->>'asset'=%s",
                                (run_id, trade_key[0], event["asset"]))
        existing = next((row for row in candidates if public_trade_key(row[0]) == trade_key), None)
    if existing:
        # Delivery time and a later book can differ on an overlap. Source facts must agree.
        keys = ("source_ms", "asset", "side", "price", "shares", "payout", "leader")
        if cfg["policy"] == EXIT_ON_LATER_SALE:
            keys += ("condition", "outcome_index", "transaction")
        if source == "public" and side == "RESOLVE":
            # Providers can refresh the same terminal result at a later update time.
            keys = tuple(field for field in keys if field != "source_ms")
        if not same_source_facts(existing[0], event, keys):
            cancel_sale = False
            if cfg["policy"] == EXIT_ON_LATER_SALE and state["pending"]:
                pending_source = db.execute("SELECT intent->>'source_id' FROM shadow_intents WHERE id=%s",
                                            (state["pending"],)).fetchone()[0]
                cancel_sale = pending_source == existing[0]["id"]
            cancel_unsent(db, run_id, state, "conflicting observation identity", when, include_sale=cancel_sale)
            state["gap"] = True
            save(db, run_id, state)
            append(db, run_id, "conflicting_identity", when, dict(source_id=event["id"]))
            return "conflicting observation identity; resume after review"
        return "duplicate"
    if cfg["policy"] == EXIT_ON_LATER_SALE:
        usage = state["admission"]
        limit = usage.get("entry_capture_closed") or ordinary_room(cfg, state, event)
        if limit:
            lot = state["lots"].get(asset)
            held_sale = side == "SELL" and lot and not lot["resolved"] and D(lot["size"]) > 0
            terminal = side == "RESOLVE" and lot and not lot["resolved"] and observed <= when
            due_tick = (side == "TICK" and state["floor_ms"] < observed <= when and when >= state["cursor_ms"]
                        and any(item["due_ms"] <= when and item["asset"] not in state.get("disputes", {})
                                for item in state["receivables"]))
            if terminal:
                booked = max(when, state["cursor_ms"])
                reason = decide(db, run_id, cfg, state, dict(event, received_ms=booked), False)
                if reason is not None:
                    return omit_delivery(db, run_id, state, event, reason)
                state["cursor_ms"] = booked
                settle_due(db, run_id, state, booked)
                record_observation(db, run_id, event)
                save(db, run_id, state)
                return "recorded"
            if held_sale:
                # Preserve executable evidence after ordinary capture fills. Only an
                # approval consumes this holding's renewable sale allowance.
                if not state["floor_ms"] < observed <= when or when < state["cursor_ms"]:
                    reason = "outside active observation window"
                else:
                    settle_due(db, run_id, state, when)
                    state["cursor_ms"] = when
                    reason = decide(db, run_id, cfg, state, event, False)
                if reason is None:
                    record_observation(db, run_id, event)
                    save(db, run_id, state)
                    return "recorded"
                remember_omitted_sale(lot, event, MAX_DELAY_MS)
                return omit_delivery(db, run_id, state, event, reason)
            if not terminal and not due_tick:
                if not usage.get("entry_capture_closed"):
                    cancel_unsent(db, run_id, state, limit, when)
                    usage["entry_capture_closed"] = limit
                    state.update(capacity_reached=True, paused=True)
                    append(db, run_id, "observation_capacity", when, dict(reason=limit))
                return omit_delivery(db, run_id, state, event, limit)
    elif db.execute("SELECT count(*) FROM shadow_observations WHERE run_id=%s", (run_id,)).fetchone()[0] >= MAX_OBSERVATIONS:
        if not state.get("capacity_reached"):
            state.update(capacity_reached=True, paused=True)
            append(db, run_id, "observation_capacity", when, dict(max_observations=MAX_OBSERVATIONS))
            save(db, run_id, state)
        # Preserve the finite tail of existing obligations when new input is full.
        lot = state["lots"].get(asset)
        final_resolution = side == "RESOLVE" and lot and not lot["resolved"]
        due_tick = side == "TICK" and any(item["due_ms"] <= when for item in state["receivables"])
        if not final_resolution and not due_tick:
            return "run observation limit; entries closed, settlement monitored"
    record_observation(db, run_id, event)
    cutoff = state["floor_ms"] if side == "BUY" or cfg["policy"] == EXIT_ON_LATER_SALE else cfg["start_ms"]
    interrupted = side in ("BUY", "SELL") and ("interrupted_ms" in state or observed <= state.get("recovered_ms", 0))
    if interrupted or observed > when or (side != "RESOLVE" and (observed <= cutoff or when < state["cursor_ms"])):
        # A skipped trade still consumes the receipt capacity charged under this lock.
        if "admission" in state:
            save(db, run_id, state)
        reason = ("observed during interruption · awaiting a fresh opportunity" if interrupted
                  else "outside active observation window")
        return journal_skip(db, run_id, event, reason)
    when = max(when, state["cursor_ms"])
    advanced = when != state["cursor_ms"]
    state["cursor_ms"] = when
    settled = settle_due(db, run_id, state, when)
    limited = state.get("intent_limit")
    decision_event = event if when == event["received_ms"] else dict(event, received_ms=when)
    reason = decide(db, run_id, cfg, state, decision_event, superseded)
    # Same-clock hold notices, clocks and unsupported activity change no ledger
    # state of their own. Later-sale capacity accounting still has to persist.
    if advanced or settled or side in ("BUY", "RESOLVE") or "admission" in state:
        save(db, run_id, state)
    if not reason:
        return "recorded"
    return journal_skip(db, run_id, event, reason, intent_limit=not limited and state.get("intent_limit"))


def replay(run_id, events, *, permit=None):
    if not isinstance(events, list) or not 1 <= len(events) <= MAX_EVENTS:
        raise ValueError(f"Supply a finite array of 1 to {MAX_EVENTS} observations")
    with connect() as db:
        source, leader, policy = replay_terms(db, run_id)
    if source != "replay":
        raise ValueError("JSON replay is only available to replay runs")
    later = policy == EXIT_ON_LATER_SALE
    deliveries = tuple(validate_observation(event, sale_policy=later) for event in events)
    if any(event["leader"] != leader for event in deliveries):
        raise ValueError("Input source or leader differs from run snapshot")
    # One verified leader per batch. Only a sale in the same delivery can supersede a buy.
    latest_sale = {}
    if later:
        for sale in deliveries:
            if sale["side"] == "SELL" and sale["source_ms"] <= sale["received_ms"]:
                key = sale["asset"], sale["received_ms"]
                latest_sale[key] = max(sale["source_ms"], latest_sale.get(key, sale["source_ms"]))
    decisions = []
    for event in deliveries:
        superseded = (later and event["side"] == "BUY"
                      and event["source_ms"] <= latest_sale.get((event["asset"], event["received_ms"]), -1))
        decisions.append(_process_observation(run_id, event, source="replay", superseded=superseded, permit=permit))
    return dict(decisions=decisions, run=str(run_id))


def settlement_scenarios(state):
    """Illustrate an identified, unsold binary fill at the two terminal endpoints."""
    scenarios = {}
    for asset, lot in state["lots"].items():
        if asset in state.get("disputes", {}):
            scenarios[asset] = {"status": "disputed"}
            continue
        if lot.get("resolved") or D(lot["size"]) == 0:
            continue
        if (sale_policy_identity(lot, public=False) or lot.get("resolved") is not False
                or lot.get("cost_basis_usd") is None or lot.get("original_size") is None):
            scenarios[asset] = {"status": "missing_basis"}
            continue
        if D(lot["original_size"]) != D(lot["size"]):
            scenarios[asset] = {"status": "previous_sale"}
            continue
        cost = D(lot["cost_basis_usd"])
        win = resolution_value(lot["size"], D(1))
        loss = resolution_value(lot["size"], D(0))
        scenarios[asset] = dict(status="illustrated", shares=lot["size"], purchase_cost_usd=format(cost, "f"),
                                win_gross_usd=format(win, "f"), win_net_usd=format(win - cost, "f"),
                                loss_gross_usd=format(loss, "f"), loss_net_usd=format(loss - cost, "f"))
    return scenarios


def decide(db, run_id, cfg, state, event, superseded):
    asset, side, when = event["asset"], event["side"], event["received_ms"]
    lot = state["lots"].get(asset)
    if asset in state.get("disputes", {}):
        return "settlement disputed; trading and capital return held"
    if side == "TICK":
        return None
    if side == "UNSUPPORTED":
        return event.get("reason", "unsupported action")
    if side in ("BUY", "RESOLVE"):
        # Once the outcome is terminal, a later purchase cannot reopen it.
        terminal = db.execute(
            "SELECT event FROM shadow_observations WHERE run_id=%s AND event->>'asset'=%s "
            "AND event->>'side'='RESOLVE' AND (event->>'source_ms')::bigint <= (event->>'received_ms')::bigint "
            "ORDER BY (event->>'received_ms')::bigint, source_id LIMIT 1", (run_id, asset)
        ).fetchone()
        if side == "BUY" and terminal:
            return "outcome has terminal resolution evidence"
    if side == "RESOLVE":
        payout = number(event["payout"], maximum=D(1), places=6, zero=True)
        if terminal and D(terminal[0]["payout"]) != payout:
            return observation_gap(db, run_id, state, event, "conflicting terminal payout; inspect evidence")
        if state["pending"]:
            pending = db.execute("SELECT intent FROM shadow_intents WHERE id=%s", (state["pending"],)).fetchone()[0]
            if pending["asset"] == asset:
                cancel_unsent(db, run_id, state, "terminal resolution", when, include_sale=cfg["policy"] == EXIT_ON_LATER_SALE)
                if state["pending"]:
                    recover_locked(db, run_id, cfg, state)
                lot = state["lots"].get(asset)
        if not lot or lot.get("resolved"):
            return "no unresolved copied lot"
        entered = db.execute(
            "SELECT min((intent->>'received_ms')::bigint) FROM shadow_intents WHERE run_id=%s AND asset=%s "
            "AND intent->>'side'='BUY' AND jsonb_array_length(result->'fills') > 0", (run_id, asset)
        ).fetchone()[0]
        if entered is None or entered > event["source_ms"]:
            return observation_gap(db, run_id, state, event,
                                   "position opened after terminal evidence; review simulated ledger")
        value = resolution_value(lot["size"], payout)
        state["receivables"].append(dict(asset=asset, amount=format(value, "f"), due_ms=when + SETTLEMENT_MS))
        lot.update(size="0", resolved=True)
        append(db, run_id, "modeled_resolution", when, dict(asset=asset, payout=str(payout), value=format(value, "f")))
        return None
    if event.get("unsupported"):
        return event["unsupported"]
    sale_trigger = cfg["policy"] == EXIT_ON_LATER_SALE
    if sale_trigger:
        identity_issue = sale_policy_identity(event, public=cfg["source"] == "public")
        if identity_issue:
            return identity_issue
    if sale_trigger and side == "BUY" and db.execute(
        "SELECT 1 FROM shadow_observations WHERE run_id=%s AND event->>'asset'=%s AND event->>'side'='SELL' "
        "AND (event->>'source_ms')::bigint BETWEEN %s AND (event->>'received_ms')::bigint LIMIT 1",
        (run_id, asset, event["source_ms"]),
    ).fetchone():
        return "a later or concurrent sale supersedes this entry"
    if sale_trigger and side == "SELL":
        if state["pending"]:
            pending = db.execute("SELECT intent FROM shadow_intents WHERE id=%s", (state["pending"],)).fetchone()[0]
            if (pending["asset"] == asset and pending["side"] == "BUY"
                    and outcome_key(pending) == outcome_key(event)
                    and event["source_ms"] >= pending["source_entry_ms"]):
                cancel_unsent(db, run_id, state, "subsequent or concurrent leader sale", when)
        if lot:
            if outcome_key(event) != outcome_key(lot):
                return "sale outcome identity differs from copied holding"
            if ambiguous_sale(event, lot):
                return "sale precedes copied entry or source ordering is ambiguous"
            if quarantined_future_sale(lot, event):
                reason = observation_gap(db, run_id, state, event, "ambiguous sale identity after future source evidence")
                cancel_unsent(db, run_id, state, reason, when)
                return "sale identity may repeat omitted future evidence; coverage gap, wait for a distinct sale"
            if omitted_sale(lot, event):
                return "sale at or before omitted source evidence; wait for a later eligible sale"
    if when - event["source_ms"] > MAX_DELAY_MS:
        return "leader observation exceeded 30-second delay"
    if state["pending"]:
        return "capacity occupied by a durable intention; inspect recovery"
    if side == "BUY":
        if state["paused"] or state["gap"] or superseded:
            return "entry paused, data gap or superseding sale"
        if lot is not None:
            return "first entry already attempted for outcome"
        if (cfg.get("sizing", {}).get("mode", "fixed") == "fixed" and D(cfg["entry"]) > D(state["cash"])):
            return CashShortfall(state["cash"], cfg["entry"])
    elif not sale_trigger or not lot or D(lot["size"]) == 0:
        return "policy holds through resolution or has no copied exposure"

    book = event.get("book")
    if not book and event.get("book_issue"):
        return event["book_issue"]
    limit, reason = executable_price(event, book, one_sided=sale_trigger,
                                     checked_ms=now_ms() if cfg["source"] == "public" else when)
    if reason:
        return reason
    minimum = number(book["minimum"], places=SIZE_PLACES)
    if db.execute("SELECT 1 FROM shadow_intents WHERE run_id=%s AND asset=%s "
                  "AND intent->'book'->>'source_ms'=%s AND NOT(coalesce(result, '{}'::jsonb) ? 'suppressed')",
                  (run_id, asset, str(book["source_ms"]))).fetchone():
        return "snapshot already allocated; wait for fresh follower liquidity"
    if side == "BUY":
        sizing = cfg.get("sizing")
        if (cfg["source"] == "public" and sizing and sizing["mode"] in ("percentage", "mirror")):
            return "public activity cannot verify a complete executed action for share sizing"
        size, reserve, reason = entry_target(sizing, D(cfg["entry"]), limit, minimum,
                                             event.get("shares"), D(state["cash"]))
        if reason == TARGET_SHORTFALL:
            return CashShortfall(state["cash"], format(reserve, "f"), reason)
        if reason:
            return reason
    else:
        size = D(lot["size"])
        reserve = D(0)
        if size < minimum:
            return "rounded size below market minimum"
    shadow_match_worker.prepare(cfg)
    if cfg["source"] == "public" and not fresh_evidence(event["source_ms"], book, when, now_ms()):
        return "expired signal or follower book before matching"
    if cfg["policy"] == EXIT_ON_LATER_SALE:
        limits = cfg["capacity"]
        if side == "BUY":
            if state["admission"]["entries"] >= limits["entry_intents"]:
                state.update(intent_limit=True, paused=True)
                return "entry approval capacity reached; existing holdings remain managed"
            state["admission"]["entries"] += 1
        else:
            window = (when - cfg["start_ms"]) // limits["window_ms"]
            if lot.get("sale_window") != window:
                lot.update(sale_window=window, sale_approvals=0)
            if lot["sale_approvals"] >= limits["sales_per_outcome_per_window"]:
                return "sale capacity for this outcome and window reached; wait for a fresh sale next window"
            lot["sale_approvals"] += 1
    elif db.execute("SELECT count(*) FROM shadow_intents WHERE run_id=%s", (run_id,)).fetchone()[0] >= MAX_INTENTS:
        state.update(intent_limit=True, paused=True, truncated=True)
        return "intent limit reached; copy result truncated, settlement monitored"
    intent_id = str(uuid4())
    intent = dict(id=intent_id, side=side, asset=asset, size=str(size), limit=str(limit), book=book,
                  reserve=str(reserve), source_id=event["id"], source_entry_ms=event["source_ms"],
                  received_ms=when, book_model=cfg["book_model"],
                  condition=event.get("condition"), outcome_index=event.get("outcome_index"))
    db.execute("INSERT INTO shadow_intents(id,run_id,asset,intent) VALUES (%s,%s,%s,%s)",
               (intent_id, run_id, asset, Jsonb(intent)))
    state.update(pending=intent_id, reserved=str(reserve))
    append(db, run_id, "approved", when, intent)
    return None


def recover(run_id, *, generation=None, permit=None):
    """A local backtest has no outside effect. Reconstruct exclusively from committed inputs."""
    with observation_transaction(permit) as db:
        cfg, state = read(db, run_id, locked=True, permit=permit)
        check_generation(state, generation)
        if cfg["source"] == "public" and cfg["policy"] == EXIT_ON_LATER_SALE and state["pending"] and not isinstance(generation, PollOwner):
            side = db.execute("SELECT intent->>'side' FROM shadow_intents WHERE id=%s",
                              (state["pending"],)).fetchone()[0]
            if side == "BUY":
                return "pending entry awaits a current public observation poll"
        return recover_locked(db, run_id, cfg, state)


def recover_locked(db, run_id, cfg, state):
    """Complete an earlier approved local match under the same row lock."""
    if not state["pending"]:
        return "idle"
    pending = UUID(state["pending"])
    intent = db.execute("SELECT intent FROM shadow_intents WHERE run_id=%s AND id=%s AND result IS NULL",
                        (run_id, pending)).fetchone()[0]
    shadow_match_worker.compatible(cfg)
    checked = now_ms() if cfg["source"] == "public" else intent["received_ms"]
    if not fresh_evidence(intent["source_entry_ms"], intent["book"], intent["received_ms"], checked):
        cancel_unsent(db, run_id, state, "expired signal or follower book before matching", checked, include_sale=True)
        save(db, run_id, state)
        return "expired"
    if intent.get("book_model") != cfg["book_model"]:
        raise ValueError("Incompatible matching model in approved reservation")
    history = [dict(old, result=res) for old, res in db.execute(
        "SELECT intent,result FROM shadow_intents WHERE run_id=%s AND asset=%s AND result IS NOT NULL "
        "AND NOT(result ? 'suppressed') ORDER BY seq", (run_id, intent["asset"]))]
    history.append(intent)
    result = shadow_match_worker.match(history, cfg["budget"], **({"research": True} if "research" in cfg else {}))
    size, gross, cost = fill_totals(result["fills"])
    if size > D(intent["size"]) or D(state["reserved"]) != D(intent["reserve"]):
        raise MatchConflict("Engine fills or reservation do not reconcile")
    cash = D(state["cash"])
    if intent["side"] == "BUY":
        if gross + cost > D(state["reserved"]) or gross + cost > cash:
            raise MatchConflict("Buy exceeds reserved cash")
        cash -= gross + cost
        state["lots"][intent["asset"]] = dict(original_size=str(size), size=str(size),
                                             source_entry_ms=intent["source_entry_ms"],
                                             condition=intent.get("condition"), outcome_index=intent.get("outcome_index"),
                                             cost_basis_usd=str(gross + cost), resolved=False)
    else:
        lot = state["lots"][intent["asset"]]
        if size > D(lot["size"]):
            raise MatchConflict("Sale exceeds attributable shares")
        lot["size"] = str(D(lot["size"]) - size)
        cash += gross - cost
    state.update(pending=None, cash=format(cash, "f"), reserved="0", fees=str(D(state["fees"]) + cost))
    db.execute("UPDATE shadow_intents SET result=%s WHERE id=%s", (Jsonb(result), pending))
    save(db, run_id, state)
    append(db, run_id, "matched", intent["received_ms"], dict(intent_id=str(pending), result=result,
           **shadow_match_worker.matched_by(),
           gross_usd=str(gross), fee_usd=str(cost), settled_cash_usd=format(cash, "f")))
    return result
