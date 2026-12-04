"""One bounded Shadow run. PostgreSQL owns approvals and cash, Nautilus owns matching."""

from decimal import Decimal, ROUND_CEILING, ROUND_DOWN
from uuid import UUID, uuid4
import re

from psycopg.types.json import Jsonb

from polysia.foundation import connect, validate_mode
from polysia.public_identity import public_trade_key, same_source_facts
from polysia.shadow_capacity import omitted_sale, ordinary_room, quarantined_future_sale, remember_omitted_sale
from polysia.shadow_store import PollOwner, append, check_generation, now_ms, read, save

D = Decimal
CENT = D("0.01")
MICRO = D("0.000001")
MAX_DELAY_MS = 30_000
MAX_INTENTS = 64
MAX_OBSERVATIONS = 512
EXIT_OBSERVATIONS = 64


def fee(notional):
    return (notional * D("0.01")).quantize(MICRO, rounding=ROUND_CEILING)


def number(value, *, maximum=D("1000000000"), places=8, zero=False):
    if not isinstance(value, str) or not re.fullmatch(r"[0-9]{1,10}(?:\.[0-9]{1,8})?", value):
        raise ValueError("Expected bounded decimal strings")
    n = D(value)
    if n > maximum or (not zero and n == 0) or n != n.quantize(D(1).scaleb(-places)):
        raise ValueError("Number outside supported range or precision")
    return n


def timestamp(value):
    if type(value) is not int or not 1 <= value < 3_900_000_000_000:
        raise ValueError("Expected a positive epoch timestamp in milliseconds")
    return value


def journal_skip(db, run_id, event, reason):
    append(db, run_id, "skipped", event["received_ms"], dict(source_id=event["id"], reason=reason))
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


def cancel_unsent(db, run_id, state, reason, when, *, include_sale=False):
    pending = state["pending"]
    if pending is None:
        return
    row = db.execute("SELECT intent FROM shadow_intents WHERE id=%s", (pending,)).fetchone()
    intent = row[0]
    if intent["side"] != "BUY" and not include_sale:
        return
    db.execute("UPDATE shadow_intents SET result=%s WHERE id=%s",
               (Jsonb(dict(suppressed=reason)), pending))
    state.update(pending=None, reserved="0")
    kind = "unsent_entry_suppressed" if intent["side"] == "BUY" else "unsent_sale_suppressed"
    append(db, run_id, kind, when, dict(intent_id=pending, reason=reason))


def control(run_id, action, replay_ms=None, reason=None, *, generation=None):
    validate_mode()
    with connect() as db:
        cfg, state = read(db, run_id, locked=True)
        check_generation(state, generation)
        if cfg["source"] == "public" and replay_ms is not None:
            raise ValueError("Public runs use the receiver clock")
        when = max(state["cursor_ms"], timestamp(replay_ms) if replay_ms is not None else
                   (now_ms() if cfg["source"] == "public" else state["cursor_ms"]))
        if action in ("gap", "pause"):
            cancel_unsent(db, run_id, state, action, when)
            state["gap" if action == "gap" else "paused"] = True
        elif action == "resume":
            # Never trade observations collected before this new cutoff.
            if state.get("disputes"):
                raise ValueError("New entries are held while a terminal payout is disputed.")
            if state.get("capacity_reached") or state.get("intent_limit"):
                raise ValueError("This bounded run has finished admitting entries. Inspect remaining obligations.")
            state.update(paused=False, gap=False, floor_ms=when)
        else:
            raise ValueError("Unknown run control")
        state["cursor_ms"] = when
        save(db, run_id, state)
        append(db, run_id, action, when, dict(reason=reason, floor_ms=state["floor_ms"]))
        return state


def resolution_conflict(details, payouts, outcome_index):
    """Compare affirmative lifecycle and binary payout evidence from all readers."""
    values = set(payouts)
    claims = [claim for detail in details for claim in detail.get("claims", [detail])]
    for claim in claims:
        pair = claim.get("payouts")
        if claim.get("status") == "resolved" and pair and outcome_index in (0, 1):
            values.add(D(pair[outcome_index]))
    if len(values) > 1:
        return "conflicting terminal payouts"
    for claim in claims:
        status = claim.get("status", "unavailable")
        if status in ("challenged", "disputed", "arbitration"):
            return "conflicting provider resolution metadata"
        if values and (status not in ("resolved", "unavailable") or
                       (status == "resolved" and claim.get("payouts_valid", claim.get("payouts_available")) is False)):
            return "conflicting provider resolution metadata"
    return None


def terminal_identity_issue(event, lot):
    if (sale_policy_identity(event, public=False)
            or (lot and (event["condition"].lower(), event["outcome_index"]) !=
                (lot["condition"].lower(), lot["outcome_index"]))):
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
            detail = metadata.get(lot.get("condition"))
            events = payouts.get(asset, ())
            if cfg["policy"] == 3:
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
                           reason=issue, resolution=detail, restricted_return_usd=str(returned))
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
            state["cash"] = str(D(state["cash"]) + D(item["amount"]))
            append(db, run_id, "modeled_capital_return", when, item)
    state["receivables"] = remaining


def observe(run_id, event, *, source="replay", superseded=False, generation=None):
    """Persist each source identity once. Commit approval before the separate match step."""
    validate_mode()
    when = timestamp(event["received_ms"])
    observed = timestamp(event["source_ms"])
    asset = event["asset"]
    side = event["side"]
    if not re.fullmatch(r"[a-zA-Z0-9_-]{1,85}", asset) or not re.fullmatch(
            r"[a-zA-Z0-9_.:-]{1,220}", event["id"]) or side not in ("BUY", "SELL", "RESOLVE", "TICK", "UNSUPPORTED"):
        raise ValueError("Invalid source identity, outcome or action")
    with connect() as db:
        cfg, state = read(db, run_id, locked=True)
        check_generation(state, generation)
        if cfg["source"] != source or cfg["leader"] != event["leader"]:
            raise ValueError("Input source or leader differs from run snapshot")
        if side == "RESOLVE" and cfg["policy"] == 3:
            issue = terminal_identity_issue(event, state["lots"].get(asset))
            if issue:
                if "admission" in state:
                    return omit_delivery(db, run_id, state, event, issue)
                return journal_skip(db, run_id, event, issue)
        existing = db.execute("SELECT event FROM shadow_observations WHERE run_id=%s AND source_id=%s",
                              (run_id, event["id"])).fetchone()
        # Archives can contain the earlier SDK spelling-dependent trade hash.
        # Compare the original source facts within this bounded run before admitting a new effect.
        trade_key = public_trade_key(event) if source == "public" and not existing else None
        if trade_key:
            candidates = db.execute("SELECT event FROM shadow_observations WHERE run_id=%s "
                                    "AND lower(event->>'transaction')=%s AND event->>'asset'=%s",
                                    (run_id, trade_key[0], event["asset"]))
            existing = next((row for row in candidates if public_trade_key(row[0]) == trade_key), None)
        if existing:
            # Delivery time and a later book can differ on an overlap. Source facts must agree.
            keys = ("source_ms", "asset", "side", "price", "shares", "payout", "leader", "source_lot", "source_lot_size")
            if cfg["policy"] == 3:
                keys += ("condition", "outcome_index", "transaction")
            if source == "public" and side == "RESOLVE":
                # Providers can refresh the same terminal result at a later update time.
                keys = tuple(field for field in keys if field != "source_ms")
                if existing[0].get("outcome_index") is None:
                    # Previously generated SDK receipts had the selected asset and
                    # condition but omitted the now-explicit binary index.
                    keys = tuple(field for field in keys if field != "outcome_index")
            if not same_source_facts(existing[0], event, keys):
                cancel_sale = False
                if cfg["policy"] == 3 and state["pending"]:
                    pending_source = db.execute("SELECT intent->>'source_id' FROM shadow_intents WHERE id=%s",
                                                (state["pending"],)).fetchone()[0]
                    cancel_sale = pending_source == existing[0]["id"]
                cancel_unsent(db, run_id, state, "conflicting observation identity", when, include_sale=cancel_sale)
                state["gap"] = True
                save(db, run_id, state)
                append(db, run_id, "conflicting_identity", when, dict(source_id=event["id"]))
                return "conflicting observation identity; resume after review"
            lot = state["lots"].get(asset)
            if (side != "RESOLVE" or not lot or lot["resolved"] or observed > when or
                    existing[0]["source_ms"] > existing[0]["received_ms"]):
                return "duplicate"
            # Older releases could record terminal evidence without applying it.
            # Re-observe an identical payout only while this lot is unresolved.
            when = max(when, state["cursor_ms"])
            reason = decide(db, run_id, cfg, state, dict(event, received_ms=when), False)
            save(db, run_id, state)
            return journal_skip(db, run_id, event, reason) if reason else "recorded"
        if cfg["capacity"].get("admission") == "position-exits-v1":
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
            reduction = (side == "SELL" and lot and not lot["resolved"] and D(lot["size"]) > 0
                         and (cfg["policy"] == 3 or
                              (cfg["policy"] == 2 and lot["source_lot"] == event.get("source_lot"))))
            if reduction and state.get("tail_sales", 0) < EXIT_OBSERVATIONS:
                state["tail_sales"] = state.get("tail_sales", 0) + 1
                save(db, run_id, state)
            elif not final_resolution and not due_tick:
                if reduction and not state.get("truncated"):
                    state["truncated"] = True
                    append(db, run_id, "copy_result_truncated", when, dict(reason="exit observation limit", source_id=event["id"]))
                    save(db, run_id, state)
                return "run observation limit; entries closed, settlement monitored"
        record_observation(db, run_id, event)
        cutoff = state["floor_ms"] if side == "BUY" or cfg["policy"] == 3 else cfg["start_ms"]
        if observed > when or (side != "RESOLVE" and (observed <= cutoff or when < state["cursor_ms"])):
            if "admission" in state:
                save(db, run_id, state)
            return journal_skip(db, run_id, event, "outside active observation window")
        when = max(when, state["cursor_ms"])
        state["cursor_ms"] = when
        settle_due(db, run_id, state, when)
        reason = decide(db, run_id, cfg, state, dict(event, received_ms=when), superseded)
        save(db, run_id, state)
        return journal_skip(db, run_id, event, reason) if reason else "recorded"


def source_entry_ms(db, run_id, asset, record):
    if record.get("source_entry_ms") is not None:
        return record["source_entry_ms"]
    row = db.execute(
        "SELECT (o.event->>'source_ms')::bigint FROM shadow_intents i JOIN shadow_observations o "
        "ON o.run_id=i.run_id AND o.source_id=i.intent->>'source_id' "
        "WHERE i.run_id=%s AND i.asset=%s AND i.intent->>'side'='BUY' "
        "AND NOT(coalesce(i.result, '{}'::jsonb) ? 'suppressed') ORDER BY i.seq LIMIT 1", (run_id, asset)
    ).fetchone()
    return row[0] if row else None


def executable_price(event, book, *, one_sided):
    side, when = event["side"], event["received_ms"]
    if not book or not (event["source_ms"] <= book["received_ms"] <= when
                        and 0 <= when - book["received_ms"] <= MAX_DELAY_MS
                        and 0 <= book["received_ms"] - book["source_ms"] <= MAX_DELAY_MS):
        return None, "missing or stale follower book timing"
    tick = number(book["tick"], maximum=D(1), places=4)
    executable = "ask" if side == "BUY" else "bid"
    prices = {}
    for field in ("bid", "ask"):
        px, size = book.get(field), book.get(field + "_size")
        if one_sided and px is None and size is None:
            continue
        if px is None or size is None:
            return None, "incomplete follower book level"
        value = number(px, maximum=D(1), places=4)
        if value >= 1 or value % tick != 0:
            return None, "invalid spread or price increment"
        if number(size, places=2, zero=True) == 0:
            if not one_sided:
                return None, "book has no executable two-sided depth"
            continue
        prices[field] = value
    if "bid" in prices and "ask" in prices and prices["bid"] >= prices["ask"]:
        return None, "invalid spread or price increment"
    if executable not in prices:
        return None, "no executable " + executable + " depth"
    if one_sided and when - book["source_ms"] > MAX_DELAY_MS:
        return None, "missing or stale follower book timing"
    leader_px = number(event["price"], maximum=D(1))
    limit = prices[executable]
    if (side == "BUY" and limit > leader_px) or (side == "SELL" and limit < leader_px):
        return None, "price exceeds zero adverse deviation from leader"
    return limit, None


def fixed_entry(cap, limit):
    size = (cap / (limit * D("1.01"))).quantize(CENT, rounding=ROUND_DOWN)
    reserve = size * limit + fee(size * limit)
    if reserve > cap:
        size -= CENT
        reserve = size * limit + fee(size * limit)
    return size, reserve


def sale_policy_identity(event, *, public):
    if (not re.fullmatch(r"0x[0-9a-fA-F]{64}", str(event.get("condition") or ""))
            or type(event.get("outcome_index")) is not int or event["outcome_index"] not in (0, 1)):
        return "missing or invalid trade outcome identity"
    if public and (not re.fullmatch(r"[0-9]{1,78}", event["asset"])
                   or not re.fullmatch(r"0x[0-9a-fA-F]{64}", str(event.get("transaction") or ""))):
        return "missing or invalid public trade identity"
    return None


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
        # Immutable source evidence also fences terminal outcomes on older snapshots.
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
            state["gap"] = True
            return "conflicting terminal payout; inspect evidence"
        if state["pending"]:
            pending = db.execute("SELECT intent FROM shadow_intents WHERE id=%s", (state["pending"],)).fetchone()[0]
            if pending["asset"] == asset:
                cancel_unsent(db, run_id, state, "terminal resolution", when, include_sale=cfg["policy"] == 3)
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
            state["gap"] = True
            return "position opened after terminal evidence; review simulated ledger"
        value = D(lot["size"]) * payout
        state["receivables"].append(dict(asset=asset, amount=str(value), due_ms=when + 60_000))
        lot.update(size="0", resolved=True)
        append(db, run_id, "modeled_resolution", when, dict(asset=asset, payout=str(payout), value=str(value)))
        return None
    if event.get("unsupported"):
        return event["unsupported"]
    sale_trigger = cfg["policy"] == 3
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
                    and pending.get("condition") == event.get("condition")
                    and pending.get("outcome_index") == event.get("outcome_index")
                    and event["source_ms"] >= pending["source_entry_ms"]):
                cancel_unsent(db, run_id, state, "subsequent or concurrent leader sale", when)
        if lot:
            if (event.get("condition"), event.get("outcome_index")) != (lot.get("condition"), lot.get("outcome_index")):
                return "sale outcome identity differs from copied holding"
            if event["source_ms"] <= lot["source_entry_ms"]:
                return "sale precedes copied entry or source ordering is ambiguous"
            if quarantined_future_sale(lot, event):
                if not state["gap"]:
                    append(db, run_id, "gap", when, dict(reason="ambiguous sale identity after future source evidence",
                                                         asset=asset, source_id=event["id"]))
                state["gap"] = True
                cancel_unsent(db, run_id, state, "ambiguous sale identity after future source evidence", when)
                return "sale identity may repeat omitted future evidence; coverage gap, wait for a distinct sale"
            if omitted_sale(lot, event):
                return "sale at or before omitted source evidence; wait for a later eligible sale"
    if cfg["policy"] == 2 and not re.fullmatch(r"[a-zA-Z0-9_.:-]{1,120}", str(event.get("source_lot") or "")):
        return "missing source lot attribution"
    if side == "BUY" and cfg["policy"] == 2 and not event.get("source_lot_size"):
        return "missing total size of attributed source lot"
    if side == "SELL" and lot and cfg["policy"] == 2 and event["source_lot"] != lot["source_lot"]:
        return "sale belongs to another source lot"
    if side == "SELL" and cfg["policy"] == 2 and lot and not lot["resolved"]:
        anchor = source_entry_ms(db, run_id, asset, lot)
        if anchor is None or event["source_ms"] <= anchor:
            return "sale precedes copied entry or source ordering is ambiguous"
        # Source disposal and executable follower liquidity are separate facts.
        quantity = number(event["shares"])
        lot["source_sold"] = str(min(D(lot["source_qty"]), D(lot["source_sold"]) + quantity))
    if side == "SELL" and cfg["policy"] == 2 and state["pending"]:
        pending = db.execute("SELECT intent FROM shadow_intents WHERE id=%s", (state["pending"],)).fetchone()[0]
        if pending["asset"] == asset and pending["source_lot"] == event["source_lot"]:
            if pending["side"] == "BUY":
                anchor = source_entry_ms(db, run_id, asset, pending)
                if anchor is None or event["source_ms"] < anchor:
                    return "sale predates pending source entry"
                # An equal timestamp cannot establish that an unsent entry is safe.
                cancel_unsent(db, run_id, state, "subsequent or concurrent leader sale", when)
        if state["pending"] and pending["side"] == "SELL":
            recover_locked(db, run_id, cfg, state)
    if when - event["source_ms"] > MAX_DELAY_MS:
        return "leader observation exceeded 30-second delay"
    if state["pending"]:
        return "capacity occupied by a durable intention; inspect recovery"
    if side == "BUY":
        if state["paused"] or state["gap"] or superseded:
            return "entry paused, data gap or superseding sale"
        if lot is not None:
            return "first entry already attempted for outcome"
        if D(cfg["entry"]) > D(state["cash"]):
            return "fixed entry exceeds remaining spendable cash"
    elif cfg["policy"] not in (2, 3) or not lot or D(lot["size"]) == 0:
        return "policy holds through resolution or has no copied exposure"

    book = event.get("book")
    if not book and event.get("book_issue"):
        return event["book_issue"]
    limit, reason = executable_price(event, book, one_sided=sale_trigger)
    if reason:
        return reason
    minimum = number(book["minimum"], places=2)
    leader_qty = number(event["shares"])
    denominator = leader_qty
    if cfg["policy"] == 2 and side == "BUY":
        denominator = number(event["source_lot_size"])
        if denominator < leader_qty:
            return "source fragment exceeds attributed source lot"
    if db.execute("SELECT 1 FROM shadow_intents WHERE run_id=%s AND asset=%s "
                  "AND intent->'book'->>'source_ms'=%s AND NOT(coalesce(result, '{}'::jsonb) ? 'suppressed')",
                  (run_id, asset, str(book["source_ms"]))).fetchone():
        return "snapshot already allocated; wait for fresh follower liquidity"
    if side == "BUY":
        size, reserve = fixed_entry(D(cfg["entry"]), limit)
    elif sale_trigger:
        size = D(lot["size"])
        reserve = D(0)
    else:
        # The v2 denominator is the source lot recorded at first entry. Never infer
        # whole-wallet inventory, or compound percentages against a shrinking position.
        target = (D(lot["original_size"]) * D(lot["source_sold"]) / D(lot["source_qty"])).quantize(CENT, rounding=ROUND_DOWN)
        sold = D(lot["original_size"]) - D(lot["size"])
        size = min(D(lot["size"]), max(D(0), target - sold))
        reserve = D(0)
    if size < minimum:
        return "rounded size below market minimum"
    if cfg["capacity"].get("admission") == "position-exits-v1":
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
                  reserve=str(reserve), source_id=event["id"], source_entry_ms=event["source_ms"], source_lot=event.get("source_lot"), source_qty=str(denominator), received_ms=when,
                  condition=event.get("condition"), outcome_index=event.get("outcome_index"))
    if sale_trigger:
        intent.update(book_model=cfg["book_model"], source_lot=None, source_qty=None)
    db.execute("INSERT INTO shadow_intents(id,run_id,asset,intent) VALUES (%s,%s,%s,%s)",
               (intent_id, run_id, asset, Jsonb(intent)))
    state.update(pending=intent_id, reserved=str(reserve))
    append(db, run_id, "approved", when, intent)
    return None


def recover(run_id, *, generation=None):
    """A local backtest has no outside effect. Reconstruct exclusively from committed inputs."""
    validate_mode()
    with connect() as db:
        cfg, state = read(db, run_id, locked=True)
        check_generation(state, generation)
        if cfg["source"] == "public" and cfg["policy"] == 3 and state["pending"] and not isinstance(generation, PollOwner):
            side = db.execute("SELECT intent->>'side' FROM shadow_intents WHERE id=%s",
                              (state["pending"],)).fetchone()[0]
            if side == "BUY":
                return "pending entry awaits a current public observation poll"
        return recover_locked(db, run_id, cfg, state)


def recover_locked(db, run_id, cfg, state):
    """Complete an earlier approved local match under the same row lock."""
    from polysia.shadow_match_worker import match

    if not state["pending"]:
        return "idle"
    pending = UUID(state["pending"])
    intent = db.execute("SELECT intent FROM shadow_intents WHERE run_id=%s AND id=%s AND result IS NULL",
                        (run_id, pending)).fetchone()[0]
    if cfg["source"] == "public":
        checked = now_ms()
        oldest = intent["received_ms"]
        if cfg["policy"] == 3:
            oldest = min(intent["source_entry_ms"], intent["book"]["source_ms"], oldest)
        if (intent["side"] == "BUY" or cfg["policy"] == 3) and checked - oldest > MAX_DELAY_MS:
            cancel_unsent(db, run_id, state, "expired follower book before matching", checked, include_sale=True)
            save(db, run_id, state)
            return "expired"
    history = [dict(old, result=res) for old, res in db.execute(
        "SELECT intent,result FROM shadow_intents WHERE run_id=%s AND asset=%s AND result IS NOT NULL "
        "AND NOT(result ? 'suppressed') ORDER BY seq", (run_id, intent["asset"]))]
    result = match([*history, intent], cfg["budget"])
    fills = result["fills"]
    size = sum((D(f["size"]) for f in fills), D(0))
    gross = sum((D(f["size"]) * D(f["price"]) for f in fills), D(0))
    cost = fee(gross)
    if size > D(intent["size"]) or D(state["reserved"]) != D(intent["reserve"]):
        raise RuntimeError("Engine fills or reservation do not reconcile")
    cash = D(state["cash"])
    if intent["side"] == "BUY":
        if gross + cost > D(state["reserved"]) or gross + cost > cash:
            raise RuntimeError("Buy exceeds reserved cash")
        cash -= gross + cost
        state["lots"][intent["asset"]] = dict(original_size=str(size), size=str(size),
                                             source_entry_ms=source_entry_ms(db, run_id, intent["asset"], intent),
                                             condition=intent.get("condition"), outcome_index=intent.get("outcome_index"),
                                             cost_basis_usd=str(gross + cost), resolved=False)
        if cfg["policy"] != 3:
            state["lots"][intent["asset"]].update(source_qty=intent["source_qty"], source_sold="0",
                                                 source_lot=intent["source_lot"])
    else:
        lot = state["lots"][intent["asset"]]
        if size > D(lot["size"]):
            raise RuntimeError("Sale exceeds attributable shares")
        lot["size"] = str(D(lot["size"]) - size)
        cash += gross - cost
    state.update(pending=None, cash=str(cash), reserved="0", fees=str(D(state["fees"]) + cost))
    db.execute("UPDATE shadow_intents SET result=%s WHERE id=%s", (Jsonb(result), pending))
    save(db, run_id, state)
    append(db, run_id, "matched", intent["received_ms"], dict(intent_id=str(pending), result=result,
           gross_usd=str(gross), fee_usd=str(cost), settled_cash_usd=str(cash)))
    return result
