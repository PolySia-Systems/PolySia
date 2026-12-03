"""Transactional shared simulated cash and finite ask liquidity for two v1 draft revisions."""

from decimal import Decimal as D, ROUND_DOWN
from hashlib import sha256
import json
from uuid import uuid5

from psycopg.types.json import Jsonb

from polysia.foundation import connect, required_package_version, validate_mode
from polysia.joint_tape import PRIORITY, canonical_request, current_book, schedule
from polysia.shadow_cycle import CENT, MAX_DELAY_MS, fee


MODEL_VERSION = "joint-v1-receipt-book-1"


def snapshot_digest(request, config):
    material = [request, {k:v for k, v in config.items() if k != "snapshot_sha256"}]
    wire = json.dumps(material, sort_keys=True, separators=(",", ":"), allow_nan=False).encode("utf-8")
    return sha256(wire).hexdigest()


def migrate(db):
    db.execute("""CREATE TABLE IF NOT EXISTS shadow_joint_replays (
        id uuid PRIMARY KEY, request jsonb NOT NULL, config jsonb NOT NULL, state jsonb NOT NULL
    )""")


def create(run, drafts, cash, start_ms, events, *, recorded=None):
    validate_mode()
    with connect() as db:
        db.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s,7311))", (str(run),))
        existing = db.execute("SELECT request FROM shadow_joint_replays WHERE id=%s", (run,)).fetchone()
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
        if recorded:
            request["recorded"] = origin
        if existing:
            if existing[0] != request:
                raise ValueError("Joint replay ID already belongs to a different request")
            return run
        members = {}
        for key, revision in sorted(request["revisions"].items()):
            row = db.execute("SELECT revision,address,name,budget_usd,entry_usd,policy_version "
                             "FROM discovery_drafts WHERE id=%s FOR SHARE", (key,)).fetchone()
            if not row or row[0] != revision or row[5] != 1:
                raise ValueError("Missing or revised saved v1 draft. Reload its current revision.")
            members[key] = dict(revision=revision, leader=row[1], name=row[2], budget_usd=str(row[3]),
                                entry_usd=str(row[4]), policy_version=row[5])
        if recorded and any(member["leader"] != origin["leader"] for member in members.values()):
            raise ValueError("Choose two drafts following the recorded wallet.")
        config = dict(mode="joint_shadow_replay", model_version=MODEL_VERSION, members=members, priority=PRIORITY,
                      schedule=schedule(request, members),
                      engine=f"NautilusTrader {required_package_version('nautilus-trader')}",
                      fee_model="1% of gross, rounded up to 0.000001 simulated USD",
                      settlement_model="Payout becomes spendable at the first event at least 60 seconds after receipt.",
                      valuation="Open shares are unmarked. Outcomes apply only to this replay.")
        config["snapshot_sha256"] = snapshot_digest(request, config)
        state = dict(cursor=0, clock_ms=start_ms, cash_usd=request["starting_cash_usd"], fees_usd="0",
                     pending=None, remaining_asks={}, last_fills={}, terminal={}, journal=[], controls=[], restore_hold=False,
                     members={k:dict(available_usd=m["budget_usd"], fees_usd="0", lots={}, paused=False,
                                     floor_ms=start_ms) for k, m in members.items()})
        db.execute("INSERT INTO shadow_joint_replays VALUES (%s,%s,%s,%s)",
                   (run, Jsonb(request), Jsonb(config), Jsonb(state)))
    return run


def _read(db, run, lock=False):
    row = db.execute("SELECT request,config,state FROM shadow_joint_replays WHERE id=%s"
                     + (" FOR UPDATE" if lock else ""), (run,)).fetchone()
    if not row:
        raise ValueError("Joint replay not found")
    if lock:
        request, config, _ = row
        if config.get("model_version") != MODEL_VERSION:
            raise ValueError("Unsupported joint replay model. Inspect the export and start a new replay UUID.")
        if config.get("snapshot_sha256") != snapshot_digest(request, config):
            raise ValueError("Frozen joint replay inputs differ from their snapshot digest. Inspect the export.")
    return row


def state_version(state):
    return sha256(json.dumps(state, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def check_view(state, expected):
    if expected is not None and expected != state_version(state):
        raise ValueError("This replay changed. Refresh its evidence before continuing.")


def _save(db, run, state):
    db.execute("UPDATE shadow_joint_replays SET state=%s WHERE id=%s", (Jsonb(state), run))


def report(run):
    validate_mode()
    with connect() as db:
        request, config, state = _read(db, run)
    reserve = D(state["pending"]["reserve_usd"]) if state["pending"] else D(0)
    return dict(joint_replay=str(run), request=request, config=config, state=state,
                reserved_usd=str(reserve), shared_spendable_usd=str(D(state["cash_usd"]) - reserve),
                finished=state["cursor"] == len(config["schedule"]) and not state["pending"])


def _settle(state, when):
    for member_id, member in state["members"].items():
        for asset, lot in member["lots"].items():
            due = lot.get("return_due_ms")
            if due is None or lot.get("returned_ms") is not None or due > when:
                continue
            value = D(lot["receivable_usd"])
            state["cash_usd"] = str(D(state["cash_usd"]) + value)
            member["available_usd"] = str(D(member["available_usd"]) + value)
            lot.update(returned_ms=when, receivable_usd="0")
            state["journal"].append(dict(kind="capital_return", member=member_id, asset=asset,
                                         received_ms=when, returned_usd=str(value)))


def _resolve(state, event):
    asset = event["asset"]
    payout = D(event["payout"])
    prior = state["terminal"].get(asset)
    if prior is not None:
        if D(prior["payout"]) != payout:
            raise ValueError("Conflicting final payout in immutable replay")
        return "already resolved"
    state["terminal"][asset] = dict(payout=str(payout), source_ms=event["source_ms"])
    for member in state["members"].values():
        lot = member["lots"].get(asset)
        if lot is not None:
            if lot["entered_ms"] > event["source_ms"]:
                raise ValueError("Terminal evidence predates a simulated fill. Correct the tape under a new ID.")
            value = D(lot["shares"]) * payout
            lot.update(shares="0", receivable_usd=str(value), payout=str(payout),
                       return_due_ms=event["received_ms"] + 60000)
    return "modeled resolution"


def _entry(run, cfg, state, member_id, event, book):
    member = state["members"][member_id]
    asset = event["asset"]
    when = event["received_ms"]
    if event.get("unsupported"):
        return "unsupported source evidence"
    if member["paused"] or event["source_ms"] <= member["floor_ms"]:
        return "paused or outside entry window"
    if asset in state["terminal"] or asset in member["lots"]:
        return "resolved or already attempted outcome"
    if when - event["source_ms"] > MAX_DELAY_MS:
        return "leader observation exceeded 30-second delay"
    if not book or not (event["source_ms"] <= book["received_ms"] <= when
                        and when - book["received_ms"] <= MAX_DELAY_MS
                        and 0 <= book["received_ms"] - book["source_ms"] <= MAX_DELAY_MS):
        return "missing or stale follower book timing"
    bid, ask, tick = (D(book[k]) for k in ("bid", "ask", "tick"))
    if not (bid < ask < 1 and bid % tick == 0 and ask % tick == 0):
        return "invalid spread or price increment"
    if D(book["bid_size"]) == 0 or D(book["ask_size"]) == 0:
        return "book has no executable two-sided depth"
    if ask > D(event["price"]):
        return "price exceeds leader limit"
    key = f"{asset}/{book['source_ms']}/ask"
    last = state["last_fills"].get(asset)
    if last and key != last["ask_key"] and book["source_ms"] <= last["decision_ms"]:
        return "new snapshot predates or coincides with prior simulated consumption"
    depth = state["remaining_asks"].get(key, book["ask_size"])
    if D(depth) <= 0:
        return "shared ask depth exhausted"
    cap = D(cfg["members"][member_id]["entry_usd"])
    if cap > D(member["available_usd"]) or cap > D(state["cash_usd"]):
        return "fixed entry exceeds remaining strategy budget or shared cash"
    size = (cap / (ask * D("1.01"))).quantize(CENT, rounding=ROUND_DOWN)
    reserve = size * ask + fee(size * ask)
    if reserve > cap:
        size -= CENT
        reserve = size * ask + fee(size * ask)
    if size < D(book["minimum"]):
        return "rounded IOC below market minimum"
    intent_id = str(uuid5(run, str(state["cursor"])))
    order = dict(id=intent_id, side="BUY", asset=asset, size=str(size), limit=str(ask),
                 book=dict(book, ask_size=depth))
    state["pending"] = dict(member=member_id, source_id=event["id"], received_ms=when,
                            reserve_usd=str(reserve), cash_before_usd=state["cash_usd"],
                            ask_key=key, ask_before=depth, order=order)
    return "approved"


def _post(state):
    from polysia.shadow_match import match_history

    intent = state["pending"]
    order = intent["order"]
    member = state["members"][intent["member"]]
    result = match_history([order], intent["cash_before_usd"])
    shares = sum((D(f["size"]) for f in result["fills"]), D(0))
    gross = sum((D(f["size"]) * D(f["price"]) for f in result["fills"]), D(0))
    cost = fee(gross)
    debit = gross + cost
    depth = D(intent["ask_before"])
    cash = D(state["cash_usd"])
    if (str(cash) != intent["cash_before_usd"] or shares > min(D(order["size"]), depth)
            or debit > min(D(intent["reserve_usd"]), cash, D(member["available_usd"]))):
        raise RuntimeError("Shared book, approved IOC or cash reservation did not reconcile")
    state["remaining_asks"][intent["ask_key"]] = str(depth - shares)
    if shares:
        state["last_fills"][order["asset"]] = dict(ask_key=intent["ask_key"], decision_ms=intent["received_ms"])
    state["cash_usd"] = str(cash - debit)
    state["fees_usd"] = str(D(state["fees_usd"]) + cost)
    member["available_usd"] = str(D(member["available_usd"]) - debit)
    member["fees_usd"] = str(D(member["fees_usd"]) + cost)
    member["lots"][order["asset"]] = dict(shares=str(shares), entered_ms=intent["received_ms"],
                                         acquired_shares=str(shares), cost_basis_usd=str(debit))
    state["journal"].append(dict(intent, kind="matched", result=result, gross_usd=str(gross),
                                 fee_usd=str(cost), ask_after=str(depth - shares), cash_after_usd=str(cash - debit)))
    state.update(pending=None, cursor=state["cursor"] + 1)


def advance(run, *, expected=None):
    """Advance one decision or reconcile the already committed pending simulated IOC."""
    validate_mode()
    with connect() as db:
        request, config, state = _read(db, run, lock=True)
        check_view(state, expected)
        if state["restore_hold"]:
            raise ValueError("Restored joint replay is held. Inspect the snapshot and release it explicitly.")
        if state["pending"]:
            _post(state)
            _save(db, run, state)
            return "matched"
        if state["cursor"] == len(config["schedule"]):
            return "finished"
        index, member_id = config["schedule"][state["cursor"]]
        event = request["events"][index]
        when = event["received_ms"]
        in_window = when >= request["start_ms"] and event["source_ms"] <= when
        if in_window:
            state["clock_ms"] = max(state["clock_ms"], when)
            _settle(state, when)
        if not in_window:
            decision = "outside replay window"
        elif event["side"] == "BUY":
            book = current_book(request["events"], event["asset"], when)
            decision = _entry(run, config, state, member_id, event, book)
        elif event["side"] == "RESOLVE":
            decision = _resolve(state, event)
        else:
            decision = "settlement clock" if event["side"] == "TICK" else "v1 holds through resolution"
        if state["pending"] is None:
            state["cursor"] += 1
        state["journal"].append(dict(kind=decision, member=member_id or None, event_index=index,
                                     received_ms=when, source_id=event["id"]))
        _save(db, run, state)
        return decision


def control(run, action, member_id=None, *, expected=None):
    validate_mode()
    with connect() as db:
        _, _, state = _read(db, run, lock=True)
        check_view(state, expected)
        if action == "release":
            if state["restore_hold"]:
                state["last_released_cursor"] = state["cursor"]
                state["restore_hold"] = False
        else:
            key = str(member_id)
            if key not in state["members"] or action not in ("pause", "resume"):
                raise ValueError("Choose a member draft UUID and pause or resume")
            member = state["members"][key]
            if action == "pause":
                if not member["paused"]:
                    state["controls"].append(dict(action=action, member=key, cursor=state["cursor"],
                                                  clock_ms=state["clock_ms"]))
                member["paused"] = True
                pending = state["pending"]
                if pending and pending["member"] == key:
                    state["journal"].append(dict(pending, kind="unsent_entry_suppressed"))
                    state.update(pending=None, cursor=state["cursor"] + 1)
            elif member["paused"]:
                if len(state["controls"]) >= 128:
                    raise ValueError("Joint replay control history limit reached. Entries stay paused.")
                state["controls"].append(dict(action=action, member=key, cursor=state["cursor"],
                                              clock_ms=state["clock_ms"]))
                member.update(paused=False, floor_ms=state["clock_ms"])
        _save(db, run, state)
    return dict(action=action, replay=str(run), member=str(member_id) if member_id else None)
