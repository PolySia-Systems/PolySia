"""One explicit, bounded public Data API activity read and at most four book lookups."""

import asyncio
from concurrent.futures import Future
from decimal import Decimal, DecimalException, ROUND_DOWN
from hashlib import sha256
import json
from threading import Lock
from uuid import uuid4

from polymarket import AsyncPublicClient, PolymarketError
from polymarket.errors import UnexpectedResponseError
from polymarket.models.data.activity import TradeActivity
from pydantic import ValidationError

from polysia.strategy_policy import EXIT_ON_LATER_SALE
from polysia.foundation import connect
from polysia.public_identity import decimal_text, public_trade_key, same_source_facts
from polysia.shadow_cycle import MAX_DELAY_MS, cancel_unsent, control, hold_conflicting_payouts, number, observe, recover, settle_due
from polysia.shadow_store import PollOwner, append, check_generation, now_ms, read, remaining_poll_ms, save


ACTIVITY_PAGE_SIZE = 64
_in_flight = {}
_read_lock = Lock()


async def public_read(client, method, **query):
    """Share one in-flight SDK response and its arrival time across polling loops."""
    key = (type(client), id(client.environment), method, tuple(sorted(query.items())))
    while True:
        with _read_lock:
            shared = _in_flight.get(key)
            if shared is None:
                shared = Future()
                # Cancelling one asyncio waiter cannot cancel this running producer.
                shared.set_running_or_notify_cancel()
                _in_flight[key] = shared
                break
        receipt = await asyncio.wrap_future(shared)
        if receipt is not None:
            return receipt
        # The producer's poll was cancelled. A remaining caller still has its
        # own SDK client and deadline, and can take over the abandoned read.

    receipt = error = None
    try:
        request = getattr(client, method)(**query)
        if method == "list_activity":
            request = request.first_page()
        receipt = await request, now_ms()
        return receipt
    except Exception as exc:
        error = exc
        raise
    finally:
        with _read_lock:
            del _in_flight[key]
        if error is not None:
            shared.set_exception(error)
        else:
            shared.set_result(receipt)


async def executable_book(client, row, *, allow_one_sided):
    """Return observed liquidity and a scoped provider failure for one market."""
    try:
        async with asyncio.timeout(4):
            market, _ = await public_read(client, "get_market", slug=row.slug)
            if (str(market.version) != "v2" or market.condition_id != row.condition_id
                    or market.state.accepting_orders is not True or market.state.closed is not False
                    or row.outcome_index not in (0, 1)):
                return None, None
            outcome = (market.outcomes.yes, market.outcomes.no)[row.outcome_index]
            if outcome.position_id != row.asset_id or outcome.label != row.outcome:
                return None, None
            book, received = await public_read(client, "get_order_book", asset_id=row.asset_id)
    except (TimeoutError, PolymarketError) as exc:
        return None, "market evidence unavailable: " + type(exc).__name__

    if book.asset_id != row.asset_id or book.condition_id != row.condition_id or not book.timestamp:
        return None, None
    if not allow_one_sided:
        if not (book.asks or book.bids):
            return None, "book has no executable two-sided depth"
        if not book.asks:
            return None, "no executable ask depth"
        if not book.bids:
            return None, "no executable bid depth"
    return public_book_values(book, received)


def public_book_values(book, received):
    # The SDK decodes wire decimals. The matcher supports a narrower price,
    # tick and size domain. Reject one unsupported quote before it reaches a run.
    try:
        tick = number(str(book.tick_size), maximum=Decimal(1), places=4)
        number(str(book.min_order_size), places=2)
        evidence = dict(minimum=str(book.min_order_size), tick=str(book.tick_size), received_ms=received,
                        source_ms=int(book.timestamp.timestamp() * 1000), hash=book.hash)
        prices = {}
        for name, levels in (("bid", book.bids), ("ask", book.asks)):
            if not levels:
                continue
            level = levels[-1]
            price = number(str(level.price), maximum=Decimal(1), places=4)
            if price >= 1 or price % tick:
                raise ValueError("price increment")
            size = level.size
            if not size.is_finite() or not 0 <= size <= Decimal("1000000000"):
                raise ValueError("level size")
            prices[name] = price
            evidence[name] = str(price)
            evidence[name + "_size"] = format(size.quantize(Decimal(".01"), rounding=ROUND_DOWN), "f")
        if "bid" in prices and "ask" in prices and prices["ask"] <= prices["bid"]:
            raise ValueError("crossed book")
    except (ValueError, DecimalException, OverflowError):
        return None, "market evidence unavailable: unsupported book price, increment or size"
    return evidence, None



class ActivityUnavailable(RuntimeError):
    """The activity page failed while independently available settlement evidence survived."""

    def __init__(self, cause, rows, received, resolutions):
        super().__init__(type(cause).__name__)
        self.rows = rows
        self.received = received
        self.resolutions = resolutions


async def activity_rows(client, cfg, floor_ms, lots):
    async with asyncio.timeout(16):
        page, arrival = await public_read(client, "list_activity", user=cfg["leader"], sort_direction="DESC",
                                          page_size=ACTIVITY_PAGE_SIZE, start=floor_ms // 1000)
    if len(page.items) > ACTIVITY_PAGE_SIZE:
        raise ValueError("Activity response exceeds the requested page size")
    rows = []
    sale_policy = cfg["policy"] == EXIT_ON_LATER_SALE
    waiting = []
    for row in reversed(page.items):
        if row.wallet.lower() != cfg["leader"]:
            raise ValueError("Activity includes another participant")
        source_ms = int(row.timestamp.timestamp()) * 1000
        raw_id = [str(row.transaction_hash).lower(), str(row.type), getattr(row, "asset_id", None),
                  getattr(row, "side", None), decimal_text(getattr(row, "shares", "")), decimal_text(getattr(row, "price", ""))]
        ident = sha256(json.dumps(raw_id).encode()).hexdigest()
        event = dict(id=ident, leader=cfg["leader"], source_ms=source_ms, received_ms=arrival,
                     activity_arrival_ms=arrival, transaction=str(row.transaction_hash).lower(), asset="UNKNOWN",
                     side="UNSUPPORTED", reason="unsupported participant activity " + str(row.type))
        if isinstance(row, TradeActivity):
            event.update(asset=str(row.asset_id), side=str(row.side), shares=decimal_text(row.shares), price=decimal_text(row.price),
                         slug=row.slug, condition=str(row.condition_id), outcome_index=row.outcome_index)
            lot = lots.get(event["asset"])
            open_sale = (sale_policy and event["side"] == "SELL" and lot and not lot["resolved"]
                         and Decimal(lot["size"]) > 0 and lot["condition"] == event["condition"]
                         and lot["outcome_index"] == event["outcome_index"])
            if ((event["side"] == "BUY" or open_sale) and not page.next_cursor and
                    floor_ms < source_ms <= arrival and arrival - source_ms <= MAX_DELAY_MS):
                key = (row.asset_id, row.condition_id, row.slug, row.outcome, row.outcome_index)
                waiting.append((key, event, row))
        rows.append(event)
    # Spend scarce quote requests on held-position exits first. Event order stays unchanged.
    requested = {}
    for key, event, row in sorted(waiting, key=lambda item: item[1]["side"] != "SELL"):
        if len(requested) < 4:
            requested.setdefault(key, row)
    results = await asyncio.gather(*(executable_book(client, row, allow_one_sided=sale_policy)
                                     for row in requested.values()))
    books = dict(zip(requested, results, strict=True))
    for key, event, _ in waiting:
        book, issue = books.get(key, (None, None))
        event["book"] = book
        if issue:
            event["book_issue"] = issue
    return rows, bool(page.next_cursor)


async def resolved_holdings(client, cfg, lots):
    rows = []
    open_lots = {asset: lot for asset, lot in lots.items()
                 if lot.get("condition") and (lot.get("monitor_resolution") or lot["resolved"] or Decimal(lot["size"]) > 0)}
    resolution_states = {}
    if open_lots:
        resolution_states = {lot["condition"]: {"status": "unavailable"} for lot in open_lots.values()}
        try:
            async with asyncio.timeout(5):
                # Each wallet reader supplies its own terminal evidence for reconciliation.
                resolutions = await client.get_resolutions(condition_ids=sorted(resolution_states))
        except (UnexpectedResponseError, ValidationError) as exc:
            # The SDK rejected the body before it could attribute trustworthy rows to conditions.
            resolutions = ()
            for evidence in resolution_states.values():
                evidence.update(status="invalid", reason=type(exc).__name__)
        except (TimeoutError, PolymarketError) as exc:
            resolutions = ()
            for evidence in resolution_states.values():
                evidence["reason"] = type(exc).__name__
        claims = {}
        for resolved in resolutions:
            if resolved.condition_id not in resolution_states:
                continue
            status = str(resolved.status)
            payouts = resolved.payouts
            valid = (payouts is not None and len(payouts) == 2 and
                     all(v.is_finite() and 0 <= v <= 1 and v == v.quantize(Decimal(".000001")) for v in payouts)
                     and sum(payouts) == 1)
            pair = tuple(decimal_text(v) for v in payouts) if valid else ()
            detail = dict(status=status, disputed=resolved.was_disputed, updated=resolved.last_updated_at.isoformat(),
                          payouts_available=payouts is not None, payouts_valid=valid, payouts=list(pair))
            # Compare distinct financial claims even if the provider delivers the same condition twice.
            by_fact = claims.setdefault(resolved.condition_id, {})
            fact = (status, pair, payouts is not None)
            old = by_fact.get(fact)
            if old is None or (detail["updated"], detail["disputed"]) > (old["updated"], old["disputed"]):
                by_fact[fact] = detail
            if status != "resolved" or not valid:
                continue
            for asset, lot in open_lots.items():
                if resolved.condition_id != lot["condition"] or lot["outcome_index"] not in (0, 1):
                    continue
                # Observation is verified now; original resolution time stays distinct.
                arrived = now_ms()
                rows.append(dict(id="resolution:" + asset, asset=asset, leader=cfg["leader"], side="RESOLVE",
                                 source_ms=int(resolved.last_updated_at.timestamp() * 1000), received_ms=arrived, payout=str(resolved.payouts[lot["outcome_index"]]),
                                 lifecycle=str(resolved.status), condition=resolved.condition_id, outcome_index=lot["outcome_index"],
                                 provider_updated=resolved.last_updated_at.isoformat(),
                                 resolved_at=resolved.resolved_at.isoformat() if resolved.resolved_at else None))
        for condition, by_fact in claims.items():
            facts = [by_fact[key] for key in sorted(by_fact)]
            resolution_states[condition] = facts[0] if len(facts) == 1 else dict(status="multiple", claims=facts)
    return rows, resolution_states


async def fetch(cfg, floor_ms, lots):
    async with AsyncPublicClient() as client:
        activity, settlement = await asyncio.gather(activity_rows(client, cfg, floor_ms, lots),
                                                  resolved_holdings(client, cfg, lots), return_exceptions=True)
    if isinstance(settlement, BaseException):
        raise settlement
    resolved, resolutions = settlement
    done = now_ms()
    if isinstance(activity, (TimeoutError, PolymarketError, ValueError)):
        for event in resolved:
            event["received_ms"] = done
        raise ActivityUnavailable(activity, resolved, done, resolutions) from activity
    if isinstance(activity, BaseException):
        raise activity
    rows, clipped = activity
    rows.extend(resolved)
    for event in rows:
        event["received_ms"] = done
    return rows, clipped, done, resolutions


def poll(run_id, *, generation=None):
    # Session-level advisory lock serializes bounded polls without holding a run-row lock over network I/O.
    with connect() as guard:
        if not guard.execute("SELECT pg_try_advisory_xact_lock(hashtextextended(%s, 7301))",
                             (str(run_id),)).fetchone()[0]:
            return dict(deferred="another poll is already running")
        with connect() as db:
            cfg, state = read(db, run_id, locked=True)
            check_generation(state, generation)
            if generation is not None:
                started = now_ms()
                remaining = remaining_poll_ms(state, started)
                if remaining:
                    return dict(deferred="poll cadence", retry_after_ms=remaining)
                state["last_attempt_ms"] = started
            if cfg["source"] != "public":
                raise ValueError("Poll requires an activated public draft")
            generation = PollOwner(generation, str(uuid4()))
            state["poll_token"] = generation.token
            save(db, run_id, state)
        try:
            return poll_owned(guard, run_id, generation, cfg, state)
        finally:
            # Release only this attempt. Subscription replacement may already own the row.
            with connect() as db:
                db.execute("UPDATE shadow_runs SET state=jsonb_set(state, '{poll_token}', 'null'::jsonb) "
                           "WHERE id=%s AND state->>'poll_token'=%s", (run_id, generation.token))


def increase_superseded(event, rows):
    """Use only the delivered batch. Provider timestamps can tie within one second."""
    return any(sale["side"] in ("SELL", "RESOLVE") and sale["asset"] == event["asset"]
               and sale.get("condition") == event.get("condition")
               and (sale["side"] == "RESOLVE" or sale.get("outcome_index") == event.get("outcome_index"))
               and sale["source_ms"] <= sale["received_ms"]
               and (sale["side"] == "RESOLVE" or sale["source_ms"] >= event["source_ms"]) for sale in rows)


def reconcile_interrupted(run_id, generation, rows, done):
    with connect() as db:
        _, current = read(db, run_id, locked=True)
        check_generation(current, generation)
        if current["pending"]:
            intent = db.execute("SELECT intent FROM shadow_intents WHERE id=%s AND run_id=%s",
                                (current["pending"], run_id)).fetchone()[0]
            source = db.execute("SELECT event FROM shadow_observations WHERE run_id=%s AND source_id=%s",
                                (run_id, intent["source_id"])).fetchone()[0]
            key = public_trade_key(source)
            repeated = next((row for row in rows if row["id"] == intent["source_id"] or
                             (key is not None and public_trade_key(row) == key)), None)
            old_book = intent["book"]
            book = repeated and repeated.get("book")
            side = intent["side"]
            quote = "ask" if side == "BUY" else "bid"
            terminal = any(row["side"] == "RESOLVE" and row["asset"] == intent["asset"]
                           and row["source_ms"] <= row["received_ms"] for row in rows)
            superseded = side == "BUY" and increase_superseded(source, rows)
            matching_source = repeated and same_source_facts(source, repeated, (
                "transaction", "side", "asset", "condition", "outcome_index", "source_ms", "shares", "price"))
            same_quote = book and old_book.get("hash") and old_book["hash"] == book.get("hash") and all(
                decimal_text(old_book.get(field)) == decimal_text(book.get(field))
                for field in (quote, quote + "_size", "minimum", "tick", "source_ms"))
            if terminal or superseded or not matching_source or not same_quote:
                cancel_unsent(db, run_id, current, "interrupted trade no longer verified", done, include_sale=True)
                save(db, run_id, current)
    recover(run_id, generation=generation)


def poll_owned(guard, run_id, generation, cfg, state):
    if state["pending"] and cfg["policy"] != EXIT_ON_LATER_SALE:
        recover(run_id, generation=generation)
        cfg, state = read(guard, run_id)
        check_generation(state, generation)
    floor = max(state["floor_ms"], (state["last_poll_ms"] or cfg["start_ms"]) - MAX_DELAY_MS)
    if now_ms() - max(state["last_poll_ms"] or 0, state["floor_ms"]) > MAX_DELAY_MS and not state["gap"]:
        control(run_id, "gap", generation=generation, reason="more than 30 seconds between observations")
    try:
        rows, clipped, done, resolutions = asyncio.run(fetch(cfg, floor, state["lots"]))
    except Exception as exc:
        partial = isinstance(exc, ActivityUnavailable)
        reason = "public read failed: " + (str(exc) if partial else type(exc).__name__)
        control(run_id, "gap", generation=generation, reason=reason)
        if partial:
            hold_conflicting_payouts(run_id, exc.rows, generation, exc.received, exc.resolutions)
            for event in exc.rows:
                observe(run_id, event, source="public", generation=generation)
        with connect() as db:
            _, current = read(db, run_id, locked=True)
            check_generation(current, generation)
            when = now_ms()
            settle_due(db, run_id, current, when)
            if partial:
                current["latest_resolution_evidence"] = exc.resolutions
            save(db, run_id, current)
        raise RuntimeError("Public read failed. Inspect the run and resume from a fresh cutoff.") from exc
    hold_conflicting_payouts(run_id, rows, generation, done, resolutions)
    if clipped:
        control(run_id, "gap", generation=generation,
                reason=f"activity continuation remains after one page (limit {ACTIVITY_PAGE_SIZE})")
    if state["pending"] and cfg["policy"] == EXIT_ON_LATER_SALE:
        reconcile_interrupted(run_id, generation, rows, done)
    outcomes = []
    for event in sorted(rows, key=lambda row: row["side"] != "RESOLVE"):
        stop_entry = cfg["policy"] == EXIT_ON_LATER_SALE and event["side"] == "BUY" and increase_superseded(event, rows)
        decision = observe(run_id, event, source="public", generation=generation, superseded=stop_entry)
        if decision == "recorded":
            recover(run_id, generation=generation)
        outcomes.append(decision)
    with connect() as db:
        _, current = read(db, run_id, locked=True)
        check_generation(current, generation)
        settle_due(db, run_id, current, done)
        current["last_poll_ms"] = done
        current["latest_resolution_evidence"] = resolutions
        save(db, run_id, current)
        append(db, run_id, "public_poll", done, dict(count=len(rows), clipped=clipped, duplicates=outcomes.count("duplicate"),
                                                   floor_ms=floor, resolutions=resolutions))
    return dict(observed=len(rows), clipped=clipped, observed_ms=done, decisions=outcomes)
