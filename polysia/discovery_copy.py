"""Read the same Independent Replay journal as Shadow. Never run or amend a simulation."""

from collections import Counter, defaultdict
from decimal import Decimal
from typing import Annotated

from pydantic import Field

from polysia import discovery_measures as metrics
from polysia import discovery_peers
from polysia.discovery_sample import digest
from polysia.pricing import fee
from polysia.public_identity import condition_key, outcome_key
from polysia.research import Strict
from polysia.shadow_period import (
    DAY,
    NON_POSTINGS,
    Ledger,
    check_cash_receipts,
    equity_boundaries,
)


class Ratio(Strict):
    numerator: metrics.Signed
    denominator: metrics.Signed


class Outcomes(Strict):
    markets: int
    wins: int
    losses: int
    flats: int
    skipped: int
    unresolved: int
    net: metrics.Signed | None
    win_rate: metrics.Percentage | None
    gross_wins: metrics.Signed
    gross_losses: metrics.Signed
    profit_factor: Ratio | None
    average_payoff: Ratio | None
    subtotal: metrics.Signed


class CopyResult(Strict):
    run: str
    sequence: int
    terms: metrics.Key
    capital: metrics.Signed
    start_ms: int
    through_ms: int
    daily: Annotated[list[metrics.Signed | None], Field(min_length=14, max_length=14)]
    full: Outcomes
    recent: Outcomes
    gap: metrics.Gap | None
    recent_gap: metrics.Gap | None
    reference_status: str
    fees: metrics.Signed
    return_percent: metrics.Percentage | None


def micro(value):
    scaled = Decimal(value) * 1_000_000
    if not scaled.is_finite() or scaled != int(scaled):
        raise ValueError("unsupported settlement precision")
    return int(scaled)


def require(condition):
    if not condition:
        raise ValueError("unreconciled simulation")


def totals(grouped):
    classified = Counter()
    wins = losses = 0
    for items in grouped.values():
        if any(x["net"] is None for x in items):
            classified["unresolved"] += 1
            continue
        result = sum(x["net"] for x in items)
        if result > 0:
            classified["wins"] += 1
            wins += result
        elif result < 0:
            classified["losses"] += 1
            losses -= result
        elif any(x["filled"] for x in items):
            classified["flats"] += 1
        else:
            classified["skipped"] += 1
    closed = classified["wins"] + classified["losses"]
    return Outcomes(
        markets=len(grouped),
        wins=classified["wins"],
        losses=classified["losses"],
        flats=classified["flats"],
        skipped=classified["skipped"],
        unresolved=classified["unresolved"],
        net=None if classified["unresolved"] else str(wins - losses),
        win_rate=metrics.percent(classified["wins"], closed),
        gross_wins=str(wins),
        gross_losses=str(losses),
        subtotal=str(wins - losses),
        profit_factor=Ratio(numerator=str(wins), denominator=str(losses)) if losses else None,
        average_payoff=Ratio(
            numerator=str(wins * classified["losses"]), denominator=str(losses * classified["wins"])
        )
        if losses and wins
        else None,
    )


def daily(points, start, end, covered):
    # The supplied tape is the universe. A missing mark affects its two adjacent
    # changes. The first date before activation cannot borrow the initial balance.
    stop = end // DAY * DAY
    first = stop - 14 * DAY
    boundaries = list(
        equity_boundaries(
            Ledger().snapshot(), points, min(first, start // DAY * DAY), stop, start, end, None, None
        )
    )
    values = []
    for at in range(first, stop + DAY, DAY):
        latest = next(b for b in reversed(boundaries) if b["at_ms"] <= at)
        values.append(
            None if latest["equity_usd"] is None else micro(latest["equity_usd"]) - micro(latest["allocation_usd"])
        )
    return [
        str(b - a) if at in covered and a is not None and b is not None else None
        for at, a, b in zip(range(first, stop, DAY), values[:-1], values[1:], strict=True)
    ]


def project(run, cfg, state, rows, observations):
    """Attribute actual postings once. Unrelated or ambiguous source identities cannot be paired."""
    start, end = cfg["start_ms"], state["cursor_ms"]
    require(cfg["source"] == "replay" and cfg["mode"] == "shadow" and cfg["policy"] == "hold_to_resolution")
    require(
        rows
        and rows[0][1:] == ("activated", start, cfg)
        and start < end
        and not state["gap"]
        and not any(state.get(k) for k in ("truncated", "disputes", "pending", "interrupted_ms"))
    )
    require(
        not any(
            k
            in {
                "pause",
                "resume",
                "gap",
                "restored_paused",
                "copy_result_truncated",
                "observation_capacity",
                "conflicting_identity",
            }
            for _, k, _, _ in rows
        )
    )
    postings = [r for r in rows if r[1] not in NON_POSTINGS]
    errors, checked = check_cash_receipts(postings, end + 1)
    require(not errors and not checked["missing"])
    ledger = Ledger()
    entries, assets, intents, points = {}, {}, {}, {}
    sequence, clock = 0, start
    orders, manifest, recorded = [], [], set()
    last_buy = {}
    payouts = {}
    asset_keys = {}
    covered = set()
    for seq, kind, at, d in rows:
        require(seq > sequence and start <= at <= end)
        sequence = seq
        if kind == "observed":
            key = d["source_id"]
            event = observations[key]
            require(
                key not in recorded
                and event["id"] == key
                and event["leader"] == cfg["leader"]
                and event["asset"] == d["asset"]
                and event["side"] == d["action"]
                and event["source_ms"] <= event["received_ms"] == at
            )
            recorded.add(key)
            # Within a gap-free replay, require a recorded source observation
            # in each day plus a cursor through the closing boundary. A jump
            # in the clock cannot turn an empty part of the tape into zero.
            covered.add(event["source_ms"] // DAY * DAY)
            if event["side"] == "TICK":
                continue
            require(event["side"] in ("BUY", "SELL", "RESOLVE"))
            manifest.append(
                {
                    k: event.get(k)
                    for k in (
                        "id",
                        "source_ms",
                        "asset",
                        "side",
                        "condition",
                        "outcome_index",
                        "price",
                        "shares",
                        "payout",
                        "transaction",
                    )
                }
            )
            if event["side"] == "BUY":
                require(outcome_key(event) and not event.get("unsupported") and start <= event["source_ms"])
                market = condition_key(event["condition"])
                require(asset_keys.setdefault(event["asset"], outcome_key(event)) == outcome_key(event))
                orders.append(
                    dict(
                        decision=digest([cfg["leader"], key]),
                        condition=market,
                        first_ms=event["source_ms"],
                        order=len(orders),
                    )
                )
                entries[key] = dict(
                    decision=orders[-1]["decision"],
                    condition=market,
                    net=None,
                    execution=None,
                    missed=micro(event["shares"]),
                    filled=False,
                )
            elif event["side"] == "RESOLVE":
                value = Decimal(event["payout"])
                require(0 <= value <= 1 and payouts.setdefault(event["asset"], value) == value)
            continue
        if kind == "skipped":
            key = d["source_id"]
            require(key in recorded)
            if key in entries:
                require(entries[key]["net"] is None and key not in intents.values())
                entries[key].update(net=0, execution=0)
            continue
        require(kind not in NON_POSTINGS and clock <= at)
        clock = at
        before = ledger.cash
        ledger.post(kind, d)
        require(ledger.cash >= 0 and not ledger.disputes)
        if kind == "approved":
            key = d["source_id"]
            event = observations[key]
            require(
                key in entries
                and key not in intents.values()
                and entries[key]["net"] is None
                and d["id"] not in intents
                and d["side"] == "BUY"
                and d["asset"] == event["asset"]
                and outcome_key(d) == outcome_key(event)
                and d["source_entry_ms"] == event["source_ms"]
            )
            intents[d["id"]] = key
        elif kind == "matched":
            key = intents[d["intent_id"]]
            entry, event = entries[key], observations[key]
            fills = d["result"]["fills"]
            require(
                d["result"]["status"] in ("FILLED", "CANCELED")
                and Decimal(d["fee_usd"]) == fee(Decimal(d["gross_usd"]))
            )
            units = sum((Decimal(f["size"]) for f in fills), Decimal(0))
            require(all(Decimal(f["size"]) > 0 and 0 <= Decimal(f["price"]) <= 1 for f in fills))
            common = min(units, Decimal(event["shares"]))
            # A split with unequal prices cannot infer execution on a subset.
            cost = None
            if units <= common or len({f["price"] for f in fills}) <= 1:
                cost = micro(
                    (Decimal(d["gross_usd"]) if units <= common else common * Decimal(fills[0]["price"]))
                    - common * Decimal(event["price"])
                )
            entry.update(
                net=micro(ledger.cash - before),
                filled=bool(units),
                execution=cost,
                missed=micro(Decimal(event["shares"]) - common),
            )
            if units:
                assets.setdefault(event["asset"], []).append((key, units))
                if all(Decimal(f["price"]) == Decimal(event["price"]) for f in fills):
                    last_buy[key] = units
        elif kind == "modeled_resolution":
            require(payouts[d["asset"]] == Decimal(d["payout"]))
        elif kind == "modeled_capital_return":
            # A single settlement can pay several purchases of one outcome.
            # Attribute each leg from its own fill quantity and verify the sum.
            returned = 0
            for key, units in assets.pop(d["asset"]):
                amount = micro(payouts[d["asset"]] * units)
                entries[key]["net"] += amount
                returned += amount
            require(returned == micro(ledger.cash - before))
        points[(at // DAY + 1) * DAY] = ledger.snapshot()
    require(
        recorded == observations.keys()
        and entries
        and not ledger.pending
        and ledger.cash == Decimal(state["cash"])
        and ledger.allocated == Decimal(cfg["budget"])
        and ledger.fees == Decimal(state["fees"])
    )
    for purchases in assets.values():
        for key, _ in purchases:
            entries[key]["net"] = None
    grouped = defaultdict(list)
    for item in entries.values():
        grouped[item["condition"]].append(item)
    full = totals(grouped)
    if full.net is not None:
        require(int(full.net) == micro(ledger.cash - ledger.allocated))
    recent = totals(
        {
            market: grouped[market]
            for market in metrics.recent_markets((o["condition"], o["first_ms"], o["order"]) for o in orders)
        }
    )
    terms = digest({k: v for k, v in cfg.items() if k not in ("sizing", "draft")})
    basis = dict(
        start_ms=start, end_ms=end + 1, capital=micro(ledger.allocated), currency="USD", fees="net", terms=terms
    )
    account = dict(
        id=str(run),
        address=cfg["leader"],
        basis=basis,
        full_opening=True,
        recent_opening=True,
        entries=[{k: v for k, v in x.items() if k != "filled"} for x in entries.values()],
    )
    mirror = all(
        key in last_buy and last_buy[key] == Decimal(observations[key]["shares"]) and item["execution"] == 0
        for key, item in entries.items()
    )
    return dict(
        account=account,
        orders=orders,
        manifest=manifest,
        mirror=mirror,
        events=list(observations.values()),
        result=dict(
            run=str(run),
            sequence=sequence,
            terms=terms,
            capital=str(basis["capital"]),
            fees=str(micro(ledger.fees)),
            return_percent=metrics.percent(full.net, basis["capital"]),
            start_ms=start,
            through_ms=end,
            daily=daily(points, start, end, covered),
            full=full,
            recent=recent,
        ),
    )


def compare(copy, reference):
    result = copy["result"]
    first = recent = None
    status = "missing_reference"
    if reference:
        subject = copy["account"]["address"]
        if not reference["mirror"]:
            status = "unmatched_reference"
        elif (
            copy["manifest"] != reference["manifest"]
            or copy["orders"] != reference["orders"]
            or copy["account"]["basis"] != reference["account"]["basis"]
        ):
            status = "different_basis"
        else:
            pair = metrics.Comparison(
                opportunities=copy["orders"],
                reference=reference["account"],
                follower=copy["account"],
                error_bound=1,
            )
            first, recent = metrics.gaps(metrics.Subject(address=subject, comparison=pair), pair.follower.basis)
            status = first.status
    return CopyResult(**result, gap=first, recent_gap=recent, reference_status=status)


def read_leg(db, run, cfg, state):
    rows = db.execute(
        """SELECT seq,kind,occurred_ms,evidence FROM shadow_journal
                       WHERE run_id=%s ORDER BY seq LIMIT 4097""",
        (run,),
    ).fetchall()
    observations = db.execute(
        """SELECT source_id,event FROM shadow_observations
                               WHERE run_id=%s LIMIT 513""",
        (run,),
    ).fetchall()
    require(len(rows) <= 4096 and len(observations) <= 512)
    return project(run, cfg, state, rows, dict(observations))


def available(db, addresses, cutoff, previous=None):
    """Select a single independent follower per wallet, never a favorable run.

    The caller owns a repeatable read-only snapshot. Fetch the journals only
    for bounded candidates and keep unavailable references local to the gap.
    """
    if not addresses:
        return {}, None
    candidates = defaultdict(lambda: defaultdict(list))
    rows = db.execute(
        """
        SELECT id,config,state,(SELECT max(seq) FROM shadow_journal WHERE run_id=r.id) FROM (
          SELECT id,config,state,row_number() OVER (
            PARTITION BY config->>'leader',coalesce(config#>>'{sizing,mode}','fixed')='mirror'
            ORDER BY id) AS candidate
          FROM shadow_runs WHERE config->>'source'='replay'
            AND config->>'leader'=ANY(%s) AND (state->>'cursor_ms')::bigint<=%s
        ) r WHERE candidate<=2 ORDER BY config->>'leader',id""",
        (list(addresses), cutoff),
    ).fetchall()
    stamp = digest([sorted(addresses), [[str(run), cfg, state, seq] for run, cfg, state, seq in rows]])
    if previous and previous.get("replay_stamp") == stamp:
        return {
            key: {k: v for k, v in entry.items() if k in ("copy_status", "copy_result", "priority")}
            for key, entry in previous["automatic"].items()
        }, stamp
    for run, cfg, state, _ in rows:
        role = "reference" if cfg.get("sizing", {}).get("mode") == "mirror" else "copy"
        candidates[cfg["leader"]][role].append((run, cfg, state))

    def resolve(runs):
        if len(runs) != 1:
            return None
        try:
            return read_leg(db, *runs[0])
        except ValueError, TypeError, KeyError, ArithmeticError, IndexError:
            return None

    answers = {}
    peers = {}
    for index, (address, roles) in enumerate(candidates.items()):
        if index >= 24:
            answers[address] = dict(copy_status="capacity")
            continue
        follower = resolve(roles["copy"])
        reference = resolve(roles["reference"])
        if follower or reference:
            peers[address] = follower or reference
        if follower:
            result = compare(follower, reference)
            if roles["reference"] and result.reference_status == "missing_reference":
                result.reference_status = (
                    "ambiguous_reference" if len(roles["reference"]) > 1 else "unverified_reference"
                )
            answers[address] = dict(copy_result=result.model_dump(), copy_status="recorded_replay")
        else:
            answers[address] = dict(
                copy_status="ambiguous_replay"
                if len(roles["copy"]) > 1
                else "incomplete_replay"
                if roles["copy"]
                else "no_replay"
            )
    for address, rank in discovery_peers.priorities(peers).items():
        answers[address]["priority"] = rank.model_dump()
    return answers, stamp
