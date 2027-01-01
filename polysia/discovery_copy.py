"""Read the same Independent Replay journal as Shadow. Never run or amend a simulation."""

from collections import Counter, defaultdict
from decimal import Decimal
from operator import is_none
from typing import Annotated, Literal

from pydantic import Field, model_validator

from polysia import discovery_measures as metrics
from polysia import discovery_peers
from polysia.discovery_sample import digest
from polysia.pricing import fee, MAX_DELAY_MS
from polysia.public_identity import condition_key, outcome_key, valid_event_id
from polysia.value_types import Address, Strict
from polysia.clock import DAY
from polysia.shadow_period import NON_POSTINGS, Ledger, check_cash_receipts, equity_boundaries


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


class ReplayWindow(Strict):
    outcomes: Outcomes
    gap: metrics.Gap | None


class Participation(Strict):
    complete: metrics.Count
    partial: metrics.Count
    unfilled: metrics.Count
    skipped: metrics.Count
    unknown: metrics.Count


class ReplayContext(Strict):
    tags: list[str]
    events: metrics.Count
    gains: metrics.Count
    net: metrics.Signed


class ArrivalSample(Strict):
    count: metrics.Count
    median_ms: str
    p95_ms: int | None


def arrival_sample(delays):
    """One scoped replay cohort. Half-ms medians stay exact, p95 uses nearest rank."""
    from polysia.clock import duration_statistics
    if summary := duration_statistics(delays):
        count, median, p95 = summary
        return ArrivalSample(count=count, median_ms=median, p95_ms=p95)


class ReplayProof(Strict):
    arrivals: ArrivalSample = Field(default=None, exclude_if=is_none)
    contexts: list[ReplayContext]
    arrival_max_ms: int
    expires_with_extra_second: metrics.Count
    settings: metrics.Key
    observations: metrics.Key
    entry: metrics.Signed
    fixed: bool
    participation: Participation
    event_count: metrics.Count
    strongest: metrics.Signed | None
    without_best: metrics.Signed | None
    positive: metrics.Signed | None
    adverse: metrics.Signed | None


class CopyResult(Strict):
    proof: ReplayProof = Field(default=None, exclude_if=is_none)
    leader: Address
    run: str
    reference_run: str | None
    sequence: int
    terms: metrics.Key
    capital: metrics.Signed
    start_ms: int
    through_ms: int
    daily: Annotated[list[metrics.Signed | None], Field(min_length=14, max_length=14)]
    # Only the contiguous prefix of a completely covered 30 or 90 day window.
    prior_daily: Annotated[list[metrics.Signed], Field(min_length=16, max_length=76)] = Field(
        default=None, exclude_if=is_none
    )
    full: ReplayWindow
    recent: Literal["full"] | ReplayWindow
    reference_status: str
    interrupted: bool
    fees: metrics.Signed
    return_percent: metrics.Percentage | None

    @model_validator(mode="after")
    def check_windows(self):
        if self.prior_daily is not None:
            days = len(self.prior_daily) + len(self.daily)
            if (days not in (30, 90) or self.interrupted or None in self.daily
                    or self.start_ms > (self.through_ms // DAY - days) * DAY):
                raise ValueError("unverified daily history")
        if (self.full.outcomes.markets <= 20) != (self.recent == "full"):
            raise ValueError("unexpected recent replay window")
        if self.recent != "full" and self.recent.outcomes.markets != 20:
            raise ValueError("incomplete recent replay window")
        return self


def micro(value):
    scaled = Decimal(value) * 1_000_000
    if not scaled.is_finite() or scaled != int(scaled):
        raise ValueError("unsupported settlement precision")
    return int(scaled)


def require(condition):
    if not condition:
        raise ValueError("unreconciled simulation")


def source_stamp(observations):
    return digest(sorted(observations.items()))


def proof(cfg, entries, observations, outcomes, activity):
    # A linked group contributes once, including all of its losses. A cash
    # total can remain known when a grouping or timing fact is unavailable.
    groups = defaultdict(int)
    identities = {}
    tags = {}
    ages = []
    attributable = outcomes.net is not None
    for key, entry in entries.items():
        row = observations[key]
        ages.append(row["received_ms"] - row["source_ms"])
        event = row.get("event_id")
        if not valid_event_id(event) or identities.setdefault(entry["condition"], event) != event:
            attributable = False
        elif entry["net"] is not None:
            groups[event] += entry["net"]
            topic = tuple(sorted(set(row["tags"]))) if row.get("tags_complete") and row.get("tags") else ()
            if tags.setdefault(event, topic) != topic:
                tags[event] = ()
    values = list(groups.values()) if attributable else []
    strongest = max([0, *values])
    by_topic = defaultdict(list)
    if attributable:
        for event, value in groups.items():
            by_topic[tags[event]].append(value)
    # Exact settings across periods. The journal identity and the time of
    # each simulation are reported separately and never used as strategy terms.
    settings = {k:v for k,v in cfg.items() if k not in ("start_ms", "reference_run", "draft", "leader", "research")}
    for k in ("budget", "entry"):
        settings[k] = micro(settings[k])
    return ReplayProof(
        settings=digest(settings),
        contexts=[ReplayContext(tags=list(topic), events=len(ns), gains=sum(n > 0 for n in ns), net=str(sum(ns)))
                  for topic, ns in sorted(by_topic.items())],
        arrival_max_ms=max(ages), arrivals=arrival_sample(ages),
        expires_with_extra_second=sum(age <= MAX_DELAY_MS < age+1000 for age in ages),
        observations=source_stamp(observations), entry=str(micro(cfg["entry"])),
        fixed=cfg.get("sizing", {}).get("mode", "fixed") == "fixed" and not cfg.get("rules"),
        participation=Participation(**{k:activity[k] for k in ("complete","partial","unfilled","skipped")},
                                    unknown=len(entries)-sum(activity.values())),
        event_count=len(groups) if attributable else 0,
        strongest=str(strongest) if values else None,
        without_best=str(sum(values)-strongest) if values else None,
        positive=str(sum(v for v in values if v>0)) if values else None,
        adverse=str(min([0,*values])) if values else None,
    )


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


def daily(points, start, end, covered, days):
    # The supplied tape is the universe. A missing mark affects its two adjacent
    # changes. The first date before activation cannot borrow the initial balance.
    stop = end // DAY * DAY
    first = stop - days * DAY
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


def daily_receipt(changes):
    # A missing day breaks the longer interval, never the shorter suffix.
    result = {"daily": changes[-14:]}
    for days in (90, 30):
        if len(changes) >= days and None not in changes[-days:]:
            result["prior_daily"] = changes[-days:-14]
            break
    return result


def project(run, cfg, state, rows, observations):
    """Attribute actual postings once. Unrelated or ambiguous source identities cannot be paired."""
    start, end = cfg["start_ms"], state["cursor_ms"]
    require(cfg["source"] == "replay" and cfg["mode"] == "shadow" and cfg["policy"] == "hold_to_resolution")
    require(
        rows
        and rows[0][1:] == ("activated", start, cfg)
        and start < end
        and not any(state.get(k) for k in ("truncated", "disputes", "pending", "interrupted_ms"))
    )
    require(
        not any(
            k
            in {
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
    targets, activity = {}, Counter()
    payouts = {}
    asset_keys = {}
    coverage = []
    interruptions = []
    blocked = None
    for seq, kind, at, d in rows:
        require(seq > sequence and start <= at <= end)
        sequence = seq
        if kind in {"gap", "pause"}:
            if blocked is None:
                blocked = at
            continue
        if kind == "resume":
            if blocked is not None:
                interruptions.append((blocked, at))
                blocked = None
            continue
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
            if event["side"] == "TICK":
                left = event.get("covered_from_ms")
                if left is not None and start <= left < event["source_ms"]:
                    coverage.append((left, event["source_ms"]))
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
                activity["skipped"] += 1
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
            targets[key] = Decimal(d["size"])
        elif kind == "matched":
            key = intents[d["intent_id"]]
            entry, event = entries[key], observations[key]
            fills = d["result"]["fills"]
            require(
                d["result"]["status"] in ("FILLED", "CANCELED")
                and Decimal(d["fee_usd"]) == fee(Decimal(d["gross_usd"]))
            )
            units = sum((Decimal(f["size"]) for f in fills), Decimal(0))
            # Compare with the submitted target, not the leader's quantity.
            target = targets.pop(key)
            require(0 <= units <= target)
            activity["unfilled" if not units else "complete" if units == target else "partial"] += 1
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
    recent = None
    if full.markets > 20:
        markets = metrics.recent_markets((o["condition"], o["first_ms"], o["order"]) for o in orders)
        recent = totals({market: grouped[market] for market in markets})
    if blocked is not None:
        interruptions.append((blocked, end + 1))
    require((blocked is not None) == bool(state["gap"] or state.get("paused")))
    interrupted = any(right > min(o["first_ms"] for o in orders) for _, right in interruptions)
    # A recorded interval can span several days. A pause affects exactly
    # the intersecting UTC intervals. Never fill a blank day from a trade.
    covered = set()
    through = end // DAY * DAY
    spans = sorted(coverage)
    elapsed = (through - start) // DAY
    days = 14 if interrupted or elapsed < 30 else 30 if elapsed < 90 else 90
    for midnight in range(through - days * DAY, through, DAY):
        if any(a < midnight + DAY and b > midnight for a, b in interruptions):
            continue
        cursor = midnight
        for a, b in spans:
            if a <= cursor:
                cursor = max(cursor, b)
        if cursor >= midnight + DAY:
            covered.add(midnight)
    terms = digest(
        {
            k: (str(micro(v)) if k in ("budget", "entry") else v)
            for k, v in cfg.items()
            if k not in ("sizing", "draft", "reference_run", "research")
        }
    )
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
    unmatched = {
        item["decision"] for key, item in entries.items()
        if last_buy.get(key) != Decimal(observations[key]["shares"]) or item["execution"] != 0
    }
    return dict(
        account=account,
        orders=orders,
        manifest=manifest,
        mirror=cfg.get("sizing", {}).get("mode") == "mirror",
        unmatched=unmatched,
        interrupted=interrupted,
        events=list(observations.values()),
        full=full,
        recent=recent,
        result=dict(
            proof=proof(cfg, entries, observations, full, activity),
            run=str(run),
            sequence=sequence,
            interrupted=interrupted,
            terms=terms,
            capital=str(basis["capital"]),
            fees=str(micro(ledger.fees)),
            return_percent=metrics.percent(full.net, basis["capital"]),
            start_ms=start,
            through_ms=end,
            **daily_receipt(daily(points, start, end, covered, days)),
        ),
    )


def compatible_orders(copy, reference):
    """The common journal manifest owns the universe. A missing attribution stays missing."""
    expected = {o["decision"]: o for o in copy["orders"]}
    supplied = reference["orders"]
    return (len(expected) == len(copy["orders"]) == sum(e["side"] == "BUY" for e in copy["manifest"])
            and len({o["decision"] for o in supplied}) == len(supplied)
            and all(expected.get(o["decision"]) == o for o in supplied))


def compare(copy, reference):
    result = copy["result"]
    first = recent = None
    status = "missing_reference"
    if reference:
        subject = copy["account"]["address"]
        if reference["interrupted"] or copy["interrupted"]:
            status = "interrupted"
        elif not reference["mirror"]:
            status = "unmatched_reference"
        elif (
            copy["manifest"] != reference["manifest"]
            or not compatible_orders(copy, reference)
            or copy["account"]["basis"] != reference["account"]["basis"]
        ):
            status = "different_basis"
        else:
            matched = {o["decision"] for o in reference["orders"]} - reference["unmatched"]
            account = reference["account"]
            pair = metrics.Comparison(
                opportunities=copy["orders"],
                reference=dict(account, entries=[e for e in account["entries"] if e["decision"] in matched]),
                follower=copy["account"],
                error_bound=1,
            )
            first, recent = metrics.gaps(metrics.Subject(address=subject, comparison=pair), pair.follower.basis)
            status = "paired"
    return CopyResult(
        **result,
        leader=copy["account"]["address"],
        reference_run=reference["account"]["id"] if reference else None,
        full=ReplayWindow(outcomes=copy["full"], gap=first),
        recent="full" if copy["recent"] is None else ReplayWindow(outcomes=copy["recent"], gap=recent),
        reference_status=status,
    )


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


def available(db, addresses, cutoff, previous=None, cycle=0):
    """Bound journal work, never select by outcome. The caller holds one read-only snapshot."""
    if not addresses:
        return {}, None, {}, {}
    # Empty and inapplicable runs cannot displace a usable recording. Prefer
    # explicitly paired followers, then the latest start. Never resolve a tie
    # by profitability, arrival order or an arbitrary UUID.
    rows = db.execute(
        """
        WITH eligible AS (
            SELECT id, config->>'leader' AS wallet, (config->>'start_ms')::bigint AS start_ms,
                   coalesce(config#>>'{sizing,mode}','fixed')='mirror' AS mirror,
                   config->>'reference_run' AS paired
            FROM shadow_runs r WHERE config->>'source'='replay' AND NOT config ? 'research'
                AND config->>'policy'='hold_to_resolution' AND config->>'mode'='shadow'
                AND config->>'leader'=ANY(%s) AND (state->>'cursor_ms')::bigint<=%s
                AND EXISTS (SELECT FROM shadow_observations WHERE run_id=r.id AND event->>'side'='BUY')
        ), candidates AS (
            SELECT *,row_number() OVER (PARTITION BY wallet ORDER BY (paired IS NOT NULL) DESC,start_ms DESC,id) AS pos
            FROM eligible WHERE NOT mirror
        )
        SELECT c.wallet,c.id,c.paired,c.start_ms,
               (SELECT array_agg(id) FROM (SELECT id FROM eligible e WHERE e.mirror AND e.wallet=c.wallet
                   AND e.start_ms=c.start_ms AND (c.paired IS NULL OR e.id::text=c.paired) LIMIT 2) m)
        FROM candidates c WHERE pos<=2 ORDER BY wallet,pos""",
        (list(addresses), cutoff),
    ).fetchall()
    choices = {}
    for wallet, run, paired, started, refs in rows:
        if wallet not in choices:
            choices[wallet] = (run, paired, started, refs or [])
        else:
            old = choices[wallet]
            if old[2] == started and bool(old[1]) == bool(paired):
                choices[wallet] = None
    answers = {a: dict(copy_status="ambiguous_replay") for a, v in choices.items() if not v}
    queue = [a for a, v in choices.items() if v]
    if not queue:
        return answers, None, {}, {}
    limit = 24
    offset = (cycle * limit) % len(queue) if len(queue) > limit else 0
    selected = (queue[offset:] + queue[:offset])[:limit]
    for address in set(queue) - set(selected):
        answers[address] = dict(copy_status="capacity")
    ids = []
    for address in selected:
        run, _, _, refs = choices[address]
        ids.append(run)
        if len(refs) == 1:
            ids.extend(refs)
    records = db.execute(
        """SELECT id,config,state,(SELECT max(seq) FROM shadow_journal WHERE run_id=r.id)
                           FROM shadow_runs r WHERE id=ANY(%s) ORDER BY id""",
        (ids,),
    ).fetchall()
    stamp = digest(
        [
            sorted(addresses),
            answers,
            [[str(k), cfg, state, seq] for k, cfg, state, seq in records],
            [[a, len(choices[a][3])] for a in selected],
        ]
    )
    if previous and "peer_inputs" in previous and previous.get("replay_stamp") == stamp:
        return {
            key: {k: v for k, v in entry.items() if k in ("copy_status", "copy_result", "panel")}
            for key, entry in previous["automatic"].items()
        }, stamp, previous.get("panels", {}), previous["peer_inputs"]
    sources = {key: (cfg, state) for key, cfg, state, _ in records}

    def resolve(run):
        try:
            return read_leg(db, run, *sources[run])
        except ValueError, TypeError, KeyError, ArithmeticError, IndexError:
            return None

    peers = {}
    for address in selected:
        run, paired, _, refs = choices[address]
        follower = resolve(run)
        if not follower:
            answers[address] = dict(copy_status="incomplete_replay")
            continue
        reference = resolve(refs[0]) if len(refs) == 1 else None
        result = compare(follower, reference)
        if (refs or paired) and reference is None:
            result.reference_status = "ambiguous_reference" if len(refs) > 1 else "unverified_reference"
        answers[address] = dict(copy_result=result.model_dump(), copy_status="recorded_replay")
        if not follower["interrupted"]:
            peers[address] = follower
    inputs = discovery_peers.inputs(peers)
    comparisons, panels = discovery_peers.matched(inputs)
    for address, panel_id in comparisons.items():
        answers[address]["panel"] = panel_id
    return answers, stamp, panels, inputs
