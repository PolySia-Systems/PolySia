"""One explicit, bounded public Data API activity read and at most four book lookups."""

import asyncio
from decimal import Decimal
from hashlib import sha256
import json
from uuid import uuid4

from polymarket import PolymarketError
from polysia.public_sdk import borrowed, protected_read, public_client
from polysia.read_limits import QUOTE_PAIRS
from polymarket.errors import UnexpectedResponseError
from polymarket.models.data.activity import TradeActivity
from pydantic import ValidationError

from polysia.strategy_policy import EXIT_ON_LATER_SALE
from polysia.foundation import connect
from polysia.public_identity import binary_payouts, condition_key, same_condition, decimal_text, public_trade_key, same_source_facts
from polysia import public_books, read_limits
from polysia.pricing import MAX_DELAY_MS, milliseconds
from polysia.shadow_evidence import public_page, received_page
from polysia.shadow_cycle import control, hold_conflicting_payouts, observe, _process_observation, recover, settle_due
from polysia.clock import now_ms
from polysia.operating import remaining_poll_ms
from polysia.shadow_store import PollOwner, append, cancel_unsent, check_generation, read, save


ACTIVITY_PAGE_SIZE = 64


class ActivityUnavailable(RuntimeError):
    """The activity page failed while independently available settlement evidence survived."""

    def __init__(self, cause, rows, received, resolutions):
        super().__init__(type(cause).__name__)
        self.rows = rows
        self.received = received
        self.resolutions = resolutions


def continuity(holder, previous, received, issue):
    """Advance the read cutoff only. A network fault can never change a permission."""
    within = (0 <= received - previous <= MAX_DELAY_MS and
              received >= holder.get("interrupted_ms", previous))
    if within and issue in ("TimeoutError", "ConnectionError", "ConnectionLostError", "TransportError",
                            "PublicQuotaExhausted", "RateLimitError"):
        holder.setdefault("interrupted_ms", received)
        return "interrupted"
    interrupted = holder.pop("interrupted_ms", None)
    if issue or not within:
        return "gap"
    if interrupted:
        holder["recovered_ms"] = received
        return "recovered"
    return "continuous"


def record_continuity(run_id, generation, previous, received, issue=None, resolutions=None):
    """Keep transient holds distinct from completed coverage, even across a restart."""
    with connect() as db:
        _, current = read(db, run_id, locked=True)
        check_generation(current, generation)
        interrupted = current.get("interrupted_ms")
        status = continuity(current, previous, received, issue)
        changed = interrupted != current.get("interrupted_ms")
        updated = resolutions is not None and resolutions != current.get("latest_resolution_evidence")
        if changed or updated:
            evidence = dict(status=status, previous_ms=previous)
            if updated:
                evidence["resolutions"] = current["latest_resolution_evidence"] = resolutions
            if status == "interrupted":
                cancel_unsent(db, run_id, current, "public coverage interrupted", received)
            append(db, run_id, "public_continuity", received, evidence)
            save(db, run_id, current)
        return status


async def activity_rows(client, cfg, floor_ms, lots):
    async with asyncio.timeout(16):
        page, arrival = await public_books.public_read(client, "list_activity", user=cfg["leader"], sort_direction="DESC",
                                          page_size=ACTIVITY_PAGE_SIZE, start=floor_ms // 1000)
    if len(page.items) > ACTIVITY_PAGE_SIZE:
        raise ValueError("Activity response exceeds the requested page size")
    rows = []
    sale_policy = cfg["policy"] == EXIT_ON_LATER_SALE
    waiting = []
    for row in reversed(page.items):
        if row.wallet.lower() != cfg["leader"]:
            raise ValueError("Activity includes another participant")
        source_ms = milliseconds(row.timestamp)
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
                         and Decimal(lot["size"]) > 0 and same_condition(lot["condition"],event["condition"])
                         and lot["outcome_index"] == event["outcome_index"])
            if ((event["side"] == "BUY" or open_sale) and not page.next_cursor and
                    floor_ms < source_ms <= arrival and arrival - source_ms <= MAX_DELAY_MS):
                key = (row.asset_id, row.condition_id, row.slug, row.outcome, row.outcome_index)
                waiting.append((key, event, row))
        rows.append(event)
    # Spend scarce quote requests on held-position exits first. Event order stays unchanged.
    requested = {}
    for key, event, row in sorted(waiting, key=lambda item: item[1]["side"] != "SELL"):
        if len(requested) < QUOTE_PAIRS:
            requested.setdefault(key, row)
    results = await asyncio.gather(*(public_books.executable_book(client, row, allow_one_sided=sale_policy)
                                     for row in requested.values()))
    books = dict(zip(requested, results, strict=True))
    for key, event, row in waiting:
        book, issue, event_id = books.get(key, (None, None, None))
        if event_id and row.event_slug == requested[key].event_slug:
            event["event_id"] = event_id
        event["book"] = book
        if issue:
            event["book_issue"] = issue
    return public_page(rows, sale_policy=sale_policy), bool(page.next_cursor)


async def resolved_holdings(client, cfg, lots):
    rows = []
    open_lots = {asset: lot for asset, lot in lots.items()
                 if condition_key(lot.get("condition")) and (lot.get("monitor_resolution") or lot["resolved"] or Decimal(lot["size"]) > 0)}
    resolution_states = {}
    if open_lots:
        resolution_states = {condition_key(lot["condition"]): {"status": "unavailable"} for lot in open_lots.values()}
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
            key = condition_key(resolved.condition_id)
            if key not in resolution_states:
                continue
            status = str(resolved.status)
            payouts = resolved.payouts
            valid = binary_payouts(payouts)
            pair = tuple(decimal_text(v) for v in payouts) if valid else ()
            detail = dict(status=status, disputed=resolved.was_disputed, updated=resolved.last_updated_at.isoformat(),
                          payouts_available=payouts is not None, payouts_valid=valid, payouts=list(pair))
            # Compare distinct financial claims even if the provider delivers the same condition twice.
            by_fact = claims.setdefault(key, {})
            fact = (status, pair, payouts is not None)
            old = by_fact.get(fact)
            if old is None or (detail["updated"], detail["disputed"]) > (old["updated"], old["disputed"]):
                by_fact[fact] = detail
            if status != "resolved" or not valid:
                continue
            for asset, lot in open_lots.items():
                if key != condition_key(lot["condition"]) or lot["outcome_index"] not in (0, 1):
                    continue
                # Observation is verified now; original resolution time stays distinct.
                arrived = now_ms()
                rows.append(dict(id="resolution:" + asset, asset=asset, leader=cfg["leader"], side="RESOLVE",
                                 source_ms=milliseconds(resolved.last_updated_at), received_ms=arrived, payout=pair[lot["outcome_index"]],
                                 lifecycle=str(resolved.status), condition=resolved.condition_id, outcome_index=lot["outcome_index"],
                                 provider_updated=resolved.last_updated_at.isoformat(),
                                 resolved_at=resolved.resolved_at.isoformat() if resolved.resolved_at else None))
        for condition, by_fact in claims.items():
            facts = [by_fact[key] for key in sorted(by_fact)]
            resolution_states[condition] = facts[0] if len(facts) == 1 else dict(status="multiple", claims=facts)
    return rows, resolution_states


async def fetch(cfg, floor_ms, lots):
    delivery = read_limits.Acquisition("shadow")
    try:
        with read_limits.acquisition.set(delivery):
            result = await _fetch(cfg, floor_ms, lots)
            rows, clipped, _, resolutions = result
            delivery.verified = (
                not clipped
                and not any(row.get("book_issue") or ("book" in row and not row["book"]) for row in rows)
                and all(item["status"] not in ("invalid", "multiple", "unavailable")
                        and (item["status"] != "resolved" or item["payouts_valid"])
                        for item in resolutions.values())
            )
            return result
    finally:
        if delivery.received:
            await asyncio.to_thread(delivery.record, delivery.outcome())


async def _fetch(cfg, floor_ms, lots):
    async with borrowed(public_client) as client:
        activity, settlement = await asyncio.gather(activity_rows(client, cfg, floor_ms, lots),
                                                  resolved_holdings(client, cfg, lots), return_exceptions=True)
    if isinstance(settlement, BaseException):
        raise settlement
    resolved, resolutions = settlement
    done = now_ms()
    resolved = public_page((dict(event, received_ms=done) for event in resolved), sale_policy=False)
    if isinstance(activity, (TimeoutError, PolymarketError, ValueError)):
        raise ActivityUnavailable(activity, resolved, done, resolutions) from activity
    if isinstance(activity, BaseException):
        raise activity
    rows, clipped = activity
    return received_page(rows, done) + resolved, clipped, done, resolutions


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
               and same_condition(sale.get("condition"),event.get("condition"))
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
        pending = current["pending"]
    if pending:
        recover(run_id, generation=generation)


def poll_owned(guard, run_id, generation, cfg, state):
    if state["pending"] and cfg["policy"] != EXIT_ON_LATER_SALE:
        recover(run_id, generation=generation)
        cfg, state = read(guard, run_id)
        check_generation(state, generation)
    floor = max(state["floor_ms"], (state["last_poll_ms"] or cfg["start_ms"]) - MAX_DELAY_MS)
    previous = max(state["last_poll_ms"] or 0, state["floor_ms"])
    if not 0 <= now_ms() - previous <= MAX_DELAY_MS and not state["gap"]:
        control(run_id, "gap", generation=generation, reason="missing or reversed observation clock")
        state["gap"] = True
    try:
        rows, clipped, done, resolutions = protected_read(fetch(cfg, floor, state["lots"]))
        rows = public_page(rows, sale_policy=cfg["policy"] == EXIT_ON_LATER_SALE)
    except Exception as exc:
        partial = isinstance(exc, ActivityUnavailable)
        issue = str(exc) if partial else type(exc).__name__
        result = record_continuity(run_id, generation, previous,
                                   exc.received if partial else now_ms(), issue,
                                   exc.resolutions if partial else None)
        if result == "gap" and not state["gap"]:
            control(run_id, "gap", generation=generation, reason="public read failed: " + issue)
        if partial:
            rows = public_page(exc.rows, sale_policy=cfg["policy"] == EXIT_ON_LATER_SALE)
            hold_conflicting_payouts(run_id, rows, generation, exc.received, exc.resolutions)
            for event in rows:
                observe(run_id, event, source="public", generation=generation)
        with connect() as db:
            _, current = read(db, run_id, locked=True)
            check_generation(current, generation)
            when = now_ms()
            if settle_due(db, run_id, current, when):
                save(db, run_id, current)
        if result == "interrupted":
            raise RuntimeError("Public read interrupted. Check continuity at the next poll.") from exc
        raise RuntimeError("Public read failed. Inspect the run and resume from a fresh cutoff.") from exc
    hold_conflicting_payouts(run_id, rows, generation, done, resolutions)
    result = record_continuity(run_id, generation, previous, done, "clipped" if clipped else None)
    if result == "gap" and not state["gap"]:
        control(run_id, "gap", generation=generation,
                reason=f"activity continuation remains after one page (limit {ACTIVITY_PAGE_SIZE})"
                if clipped else "missing or reversed observation clock")
    if state["pending"] and cfg["policy"] == EXIT_ON_LATER_SALE:
        reconcile_interrupted(run_id, generation, rows, done)
    outcomes = []
    for event in sorted(rows, key=lambda row: row["side"] != "RESOLVE"):
        stop_entry = cfg["policy"] == EXIT_ON_LATER_SALE and event["side"] == "BUY" and increase_superseded(event, rows)
        outcomes.append(_process_observation(run_id, event, source="public", generation=generation, superseded=stop_entry))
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
