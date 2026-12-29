"""One dated decision frame over captured boards, purchases and verified receipts.

Search priority is descriptive. No research read may dispatch, refresh or choose
a trading policy. Subsequent outcomes never participate in initial selection.
"""

from collections import Counter, defaultdict
from datetime import datetime, timedelta
from decimal import Decimal
from fractions import Fraction
from itertools import combinations
from typing import Annotated, Literal

from pydantic import Field, field_validator

from polysia import discovery_cost, discovery_peers
from polysia import discovery_sample as sample
from polysia.discovery_copy import ArrivalSample, Participation, ReplayContext
from polysia.discovery_history import PurchaseFacts
from polysia.discovery_models import conflict, require_distinct
from polysia.discovery_measures import Percentage, Qualification, percent
from polysia.errors import Failure, WorkspaceError
from polysia.pricing import milliseconds
from polysia.public_identity import binary_payouts, outcome_key
from polysia.strategy_models import Allocation
from polysia.value_types import Address, Identifier, ObservationId, Strict
from polysia.search_contract import MAX_CYCLES, SEED

type Cycle = Annotated[int, Field(ge=1, le=MAX_CYCLES)]
SLOTS = 3
METHOD = "observed-first-buys.v1"


class Publication(Strict):
    reference: Identifier
    revision: ObservationId
    cycle: Cycle = None


class Later(Strict):
    cycle: Cycle
    revision: ObservationId

    def require_after(self, source):
        if source is None:
            raise WorkspaceError(Failure.INVALID, "Choose the original check before comparing later results.")
        if not source.cycle or self.cycle <= source.cycle:
            raise conflict()


class Review(Strict):
    source: Publication
    later: Later = None
    addresses: Annotated[list[Address], Field(max_length=SLOTS)] = Field(default_factory=list)

    @field_validator("addresses")
    @classmethod
    def distinct(cls, addresses):
        return require_distinct(addresses, "Choose distinct wallets from this observation.")


class Track(Strict):
    observed: int
    ambiguous: int
    settled: int
    positive: int
    gross: str | None
    without_best: str | None
    largest_gain: str | None
    worst: str | None
    cost_to_erase: Percentage | None
    conclusion: Literal["insufficient", "negative", "concentrated", "recurring"]


class CopyCoverage(Strict):
    start_ms: int
    through_ms: int
    fees_micro: str
    participation: Participation


class TradingProfile(Strict):
    qualification: Qualification | None = None
    address: Address
    board_rank: int | None
    weekly_rank: int | None
    days: int
    buys: int
    markets: int
    first_at: str | None
    latest_at: str | None
    price_bands: list[int]
    activity: Literal["recent", "light", "unknown"]
    unlinked: int
    leader_before_rebates_micro: str | None
    copy_concentration: Percentage | None
    copy_contexts: list[ReplayContext]
    arrivals: ArrivalSample | None = None
    arrival_max_ms: int | None
    expires_with_extra_second: int | None
    role_unknown: int
    coverage: Literal["rejected", "unlinked", "fragmented", "observed"]
    direction: Track
    matched_events: int
    matched_lower_micro: str | None
    matched_without_best_micro: str | None
    net_trading_micro: str | None
    copy_net_micro: str | None
    copy_after_best_micro: str | None
    copy_run: Identifier | None
    copy_sequence: int | None
    copy_coverage: CopyCoverage = None


class Overlap(Strict):
    left: Address
    right: Address
    union: int
    common: int
    parallel: int
    opposing: int
    unresolved: int
    ratio: Percentage | None


class Check(Strict):
    qualification: Qualification | None = None
    address: Address
    updated_prior: Track
    revisions: int
    copy_status: Literal["missing", "incompatible", "linked", "incomplete", "loss", "concentrated", "positive"]
    later_run: Identifier | None
    later_net_micro: str | None
    later_after_best_micro: str | None
    later_matched_events: int
    later_matched_after_best_micro: str | None
    prior: Track
    later: Track
    excluded: int
    result: Literal["repeated", "contradicted", "unknown"]


class Control(Strict):
    method: discovery_cost.Method
    eligible: int
    picks: list[Address]
    off_board: int
    sparse: int
    repeated: int
    contradicted: int
    unknown: int
    unused: int
    common_picks: list[Address]
    later_positive_copies: int


class ReviewYield(Strict):
    method: str
    qualification: discovery_cost.Qualified
    observed: int
    possible: int
    first: int
    first_ms: int | None
    retained: int
    lost: int
    recovered: int
    unknown: int
    empty_slots: int
    attempts_per_observation: tuple[int, int] | None


class Schedule(Strict):
    planned: int
    unmeasured_runs: int
    run_count: int
    recording_bytes: int
    compute_ms: int
    retained_bytes: int
    interval_ms: int
    reviews: int
    completed: int
    missing: int
    attempts: int
    initial_attempts: int
    methods: list[ReviewYield]


def schedule(records, *, as_of=None, spent=None):
    """Keep the original gross screen separate from the dated joint decision.

    A missed slot contributes no observed signal. The empty slot count stays
    separate from tested failures and from unknown outcomes of actual picks.
    """
    if not records:
        return None
    first = records[0]
    interval = first["interval_ms"]
    indexed = {(r.get("review_ms", r["sealed_ms"]) - r["created_ms"]) // interval: r for r in records}
    reviews = max(indexed) + 1
    planned = first.get("planned",reviews)
    if as_of is not None:
        # A check has its full lease through the deadline, even when the first publication was late.
        elapsed = as_of - first["created_ms"]
        if "review_ms" in first:
            cutoff = (first["review_ms"] - first["created_ms"]) % interval
            elapsed += interval - cutoff - 1
        reviews = max(reviews, min(planned, elapsed // interval))
    total_cost = records[-1]["attempts"] if spent is None else spent
    summaries = []
    for name in first["slots"]:
        ever, prior = set(), set()
        observed = retained = lost = recovered = unknown = empty = 0
        first_ms = None
        for slot in range(reviews):
            item = indexed.get(slot)
            if not item:
                unknown += len(prior)
                continue
            cohort = item["slots"][name]
            current = {a for a in cohort if item["signals"][a] == "recurring"}
            unknown += sum(item["signals"][a] == "insufficient" for a in cohort)
            empty += SLOTS - len(cohort)
            observed += len(current)
            retained += len(current & prior)
            lost += len(prior - current)
            recovered += len((current & ever) - prior)
            ever.update(current)
            prior = current
            if current and first_ms is None:
                first_ms = item["sealed_ms"] - first["created_ms"]
        summaries.append(
            ReviewYield(
                method=name,
                qualification=discovery_cost.current(indexed,name,reviews,first,total_cost),
                observed=observed,
                possible=observed + unknown,
                first=len(ever),
                first_ms=first_ms,
                retained=retained,
                lost=lost,
                recovered=recovered,
                unknown=unknown,
                empty_slots=empty,
                attempts_per_observation=(total_cost, observed) if observed else None,
            )
        )
    usage = records[-1].get("usage", {})
    return Schedule(
        planned=planned,
        unmeasured_runs=usage.get("pending", 0),
        run_count=max(item.get("runs",0) for item in records),
        recording_bytes=usage.get("bytes", 0),
        retained_bytes=sum(item.get("retained_bytes",0) for item in records),
        compute_ms=usage.get("compute_ms", 0),
        interval_ms=interval,
        reviews=reviews,
        completed=len(records),
        missing=reviews - len(indexed),
        attempts=total_cost,
        initial_attempts=first["attempts"],
        methods=summaries,
    )


class Report(Strict):
    schedule: Schedule | None
    method: Literal["observed-first-buys.v1"]
    source: Publication
    observed_at: str
    sealed_ms: int | None
    attempts: int
    population: int
    outside: int
    excluded_rows: int
    more: bool
    settlements: Literal["off", "empty", "deferred", "reused", "checked", "stale", "unavailable"]
    settlement_at: str | None
    reused: int
    earliest_retained_at: str | None
    pending: int
    omitted: int
    picks: list[Address]
    audit: list[Address]
    profiles: list[TradingProfile]
    overlap: list[Overlap]
    controls: list[Control]
    common: int
    later: Later | None
    later_at: str | None
    additional_attempts: int | None
    checks: list[Check]
    frozen: bool
    elapsed_ms: int | None
    common_methods: list[str]
    missed_repeats: list[Address]
    prior_decision: ObservationId


def number(value):
    return format(value, "f") if value is not None else None


def directional(groups, outcomes, *, covered, facts=None):
    # One equal-share observed entry per named event, including unresolved slots.
    # A missing opening inventory never becomes an inferred opening position.
    values = []
    ambiguous = 0
    for group in groups.values():
        first = min(group, key=lambda row: row["at"])
        key = outcome_key(first)
        if (
            not key
            or (facts is not None and any(facts.conflicts(row) for row in group))
            or len({(e["asset"], outcome_key(e)) for e in group}) != 1
            or sum(e["at"] == first["at"] for e in group) != 1
        ):
            ambiguous += 1
            continue
        payout = outcomes.get(key[0])
        if not payout or datetime.fromisoformat(payout["resolved"]) <= datetime.fromisoformat(first["at"]):
            continue
        pair = tuple(map(Decimal, payout["payouts"]))
        if binary_payouts(pair):
            values.append(pair[key[1]] - Decimal(first["price"]))
    total = sum(values, Decimal(0))
    best = max([Decimal(0), *values])
    complete = covered and len(values) == len(groups) and len(values) >= 2
    conclusion = (
        "insufficient"
        if not complete
        else "negative"
        if total <= 0
        else "concentrated"
        if total <= best
        else "recurring"
    )
    erosion = Fraction(total) / len(values) if total > 0 and len(groups) == len(values) else None
    return Track(
        cost_to_erase=percent(erosion.numerator, erosion.denominator) if erosion else None,
        observed=len(groups),
        ambiguous=ambiguous,
        settled=len(values),
        positive=sum(v > 0 for v in values),
        gross=number(total) if values else None,
        without_best=number(total - best) if values else None,
        largest_gain=number(best) if values else None,
        worst=number(min(values, default=None)),
        conclusion=conclusion,
    )


def overlap(a, b, groups):
    one, two = groups[a], groups[b]
    common = one.keys() & two.keys()
    union = len(one.keys() | two.keys())
    parallel = opposing = 0
    for key in common:
        x, y = ({(r["asset"], outcome_key(r)) for r in rows[key]} for rows in (one, two))
        if len(x) != 1 or len(y) != 1:
            continue
        (token, side), (other, opposite) = next(iter(x)), next(iter(y))
        if side and opposite and side[0] == opposite[0]:
            parallel += int(side == opposite and token == other)
            opposing += int(side != opposite and token != other)
    return Overlap(
        left=a,
        right=b,
        union=union,
        common=len(common),
        parallel=parallel,
        opposing=opposing,
        unresolved=len(common) - parallel - opposing,
        ratio=percent(len(common), union),
    )


class Frame:
    def __init__(self, snapshot, previous=None):
        (all_time, weekly, page), frame, self.attempts, self.sealed = snapshot
        self.record = frame.get("review")
        self.schedule = frame.get("schedule")
        self.revision = frame["revision"]
        self.basis = frame["basis"]
        self.boards = [{r["address"]: r for r in b["rows"]} for b in (all_time, weekly)]
        self.groups = defaultdict(lambda: defaultdict(list))
        self.rows = defaultdict(list)
        self.excluded = Counter()
        self.inputs = page.get("peer_inputs")
        links = [discovery_peers.identifiers(r) for r in page["rows"]]
        excluded = set()
        if previous:
            excluded.update(previous.seen)
            # Old trades first delivered on the later page still link their whole event.
            for row, keys in zip(page["rows"], links, strict=True):
                if milliseconds(datetime.fromisoformat(row["at"])) <= previous.sealed:
                    excluded.update(keys)
        self.seen, blocked = discovery_peers.linkage(
            links + discovery_peers.replay_links(self.inputs), excluded
        )
        self.blocked = blocked
        self.fresh = (
            discovery_peers.follow_up(previous.inputs, self.inputs, previous.sealed, blocked)
            if previous
            else {}
        )
        self.unknown = Counter()
        self.fragmented = set()
        self.at = page["observed_at"]
        self.cutoff = datetime.fromisoformat(self.at)
        self.settlements = page.get("settlements", {})
        self.outcomes = self.settlements.get("reused", {}) | self.settlements.get("outcomes", {})
        self.auto = page.get("automatic", {})
        self.profiles = {}
        self.lost = 0
        self.observations = page["rows"]
        self.facts = frame.get("purchase_facts") or PurchaseFacts(
            previous.observations if previous else (), self.observations
        )
        for row, keys in zip(page["rows"], links, strict=True):
            at = datetime.fromisoformat(row["at"])
            if not self.cutoff - timedelta(days=sample.LIGHT_DAYS) <= at <= self.cutoff:
                self.lost += 1
                continue
            wallet = row["address"]
            slug = (row["event"] or "").strip()
            if row["side"] != "BUY":
                continue
            if previous and not keys.isdisjoint(blocked):
                self.excluded[wallet] += 1
                continue
            self.rows[wallet].append(row)
            if not slug:
                self.unknown[wallet] += 1
                continue
            if not keys.isdisjoint(blocked) or self.facts.conflicts(row):
                row = dict(row, outcome_index=None)
            self.groups[wallet][slug].append(row)
        for wallet, rows in self.rows.items():
            legs = [(r["transaction"], r["asset"]) for r in rows]
            if len(set(legs)) != len(legs):
                self.fragmented.add(wallet)
        self.population = set(self.rows).union(*self.boards)
        self.outside = self.population.difference(*self.boards)

    def profile(self, address):
        if address in self.profiles:
            return self.profiles[address]
        raw, groups = self.rows[address], self.groups[address]
        stamps = [r["at"] for r in raw]
        bands = [0] * 5
        for row in raw:
            bands[min(4, int(Decimal(row["price"]) * 5))] += 1
        latest = max(stamps, default=None)
        automatic = self.auto.get(address, {})
        panel = self.basis.get("panels", {}).get(automatic.get("panel")) or {}
        priority = (
            next((m["priority"] for m in panel.get("members", []) if m["address"] == address), None) or {}
        )
        inventory = automatic.get("wallet_inventory") or {}
        wallet = inventory.get("result", {})
        rebates = inventory.get("rebates")
        net = wallet.get("net")
        ex_rebate = str(int(net) - int(rebates)) if net is not None and rebates is not None else None
        replay = automatic.get("copy_result") or {}
        closed = replay if not replay.get("interrupted") else {}
        proof = closed.get("proof") or {}
        coverage = (
            "rejected"
            if self.basis["rejected"]
            else "unlinked"
            if self.unknown[address]
            else "fragmented"
            if address in self.fragmented
            else "observed"
        )
        profile = TradingProfile(
            qualification=automatic.get("qualification"),
            address=address,
            leader_before_rebates_micro=ex_rebate,
            copy_concentration=percent(proof.get("strongest"), proof.get("positive")),
            copy_contexts=proof.get("contexts", []),
            arrivals=proof.get("arrivals"),
            arrival_max_ms=proof.get("arrival_max_ms"),
            expires_with_extra_second=proof.get("expires_with_extra_second"),
            role_unknown=len(raw),
            coverage=coverage,
            board_rank=self.boards[0].get(address, {}).get("rank"),
            weekly_rank=self.boards[1].get(address, {}).get("rank"),
            days=len({s[:10] for s in stamps}),
            buys=len(raw),
            markets=len({r["condition"] for r in raw}),
            first_at=min(stamps, default=None),
            latest_at=latest,
            price_bands=bands,
            unlinked=self.unknown[address],
            activity=sample.priority(self.cutoff, datetime.fromisoformat(latest) if latest else None),
            direction=directional(groups, self.outcomes, covered=coverage == "observed"),
            matched_events=priority.get("events", 0),
            matched_lower_micro=priority.get("lower"),
            matched_without_best_micro=priority.get("without_best"),
            net_trading_micro=wallet.get("net"),
            copy_net_micro=closed.get("full", {}).get("outcomes", {}).get("net"),
            copy_after_best_micro=(closed.get("proof") or {}).get("without_best"),
            copy_run=replay.get("run"),
            copy_sequence=replay.get("sequence"),
            **({"copy_coverage": CopyCoverage(
                start_ms=closed["start_ms"], through_ms=closed["through_ms"],
                fees_micro=closed["fees"], participation=proof["participation"],
            )} if proof else {}),
        )
        self.profiles[address] = profile
        return profile

    def ordering(self):
        def seed(address):
            return sample.digest([SEED, address])

        def priority(address):
            item = self.profile(address)
            # Never compare percentile scales from unrelated replay panels.
            return (
                item.direction.conclusion != "recurring",
                item.matched_without_best_micro is None or int(item.matched_without_best_micro) <= 0,
                item.activity != "recent",
                -item.direction.settled,
                seed(address),
            )

        eligible = {a for a in self.population if self.groups[a]}
        order = sorted(eligible, key=priority)
        board, weekly = (sorted(rows, key=lambda a: (rows[a]["rank"], seed(a))) for rows in self.boards)
        # A board's share volume is not cash turnover. Only the same reconciled
        # USD window across the candidates can support a turnover control.
        windows = defaultdict(dict)
        for a in self.population:
            inventory = self.auto.get(a, {}).get("wallet_inventory")
            if inventory:
                result = inventory["result"]
                if result["net"] is not None and int(result["turnover"] or 0) > 0:
                    windows[inventory["start_ms"], inventory["end_ms"]][a] = (
                        int(result["net"]),
                        Fraction(int(result["net"]), int(result["turnover"])),
                    )
        ratios = next(iter(windows.values())) if len(windows) == 1 else {}
        return dict(
            research=order,
            board=board,
            weekly=weekly,
            turnover=sorted(ratios, key=lambda a: (-ratios[a][1], seed(a))),
            pnl=sorted(ratios, key=lambda a: (-ratios[a][0], seed(a))),
            seed=sorted(self.population, key=seed),
        )

    def decisions(self):
        arms = self.ordering()
        slots = {name: pool[:SLOTS] for name, pool in arms.items()}
        audit = [
            a
            for a in arms["seed"]
            if a not in slots["research"] and (a in self.outside or len(self.groups[a]) <= 1)
        ][:SLOTS]
        return arms, slots, audit


def qualify(page, previous, sealed, now, cycle):
    """Project one point-in-time decision. Earlier editions remain part of the dated page."""
    run = page["recording"]
    prior = (previous or {}).get("recording", {})
    anchors = {a:dict(data) for a,data in prior.get("anchors", {}).items()}
    settlements = page.get("settlements", {})
    # A correction can arrive even when the wallet is absent. Retire only
    # selections that relied on the disputed subject or matched control.
    disputed = {a for a, anchor in anchors.items() if not anchor.get("settled")
                or any(sample.disputed(settlements, *fact) for fact in anchor["settled"])}
    for address in disputed:
        del anchors[address]
    old = (previous or {}).get("automatic", {})
    inputs = page.get("peer_inputs") or {}
    # Only identities in the grant's bounded recordings need to persist across empty pages.
    seen = set(prior.get("spent", ()))
    groups = discovery_peers.replay_links({
        a: inputs[a] for a, w in run["wallets"].items() if w["status"] == "tested" and a in inputs
    })
    active = {key for group in groups for key in group}
    run["spent"] = sorted(seen | active)
    current = [discovery_peers.identifiers(row) for row in page["rows"]]
    # A cached window is not its own prior. New public aliases can still join
    # either side of its matched comparison to an already spent event.
    _, revised = discovery_peers.linkage(current + groups, seen - active)
    seen.update(k for row in (previous or {}).get("rows", ()) for k in discovery_peers.identifiers(row))
    # A linked sibling, delayed delivery or correction is economic evidence only.
    for row, keys in zip(page["rows"], current, strict=True):
        if sealed and milliseconds(datetime.fromisoformat(row["at"])) <= sealed:
            seen.update(keys)
    _, blocked = discovery_peers.linkage(current + groups, seen)
    for address, item in page.get("automatic", {}).items():
        wallet = run["wallets"].get(address, {})
        anchor = anchors.get(address)
        if anchor and anchor["cycle"]==cycle-1:
            anchor["at"] = sealed
        cached = old.get(address,{}).get("qualification")
        if wallet.get("status")=="tested":
            wallet["basis"] = sample.digest([item["wallet_inventory"]["source"],wallet["leader_after_best"],item.get("panel"),
                item.get("copy_result"),wallet.get("delay"),page["rejected"]])
        before = prior.get("wallets",{}).get(address,{})
        panel = page.get("panels",{}).get(item.get("panel"),{})
        member = next((p for p in panel.get("members",()) if p["address"]==address),{})
        participants = {address, *(pair["wallet"] for pair in member.get("pairs", ()))}
        settled = [
            inputs.get(w, {}).get("settled", {}).get(event)
            for pair in member.get("pairs", ())
            for w, event in ((address, pair["event"]), (pair["wallet"], pair["control"]))
        ]
        if address in disputed or (wallet.get("status") == "tested" and
                any(not fact or sample.disputed(settlements, *fact) for fact in settled)):
            item["qualification"] = dict(state="unknown", reason="invalid", expires_ms=None, delayed_net=None,
                                         events=0, selected_ms=anchor["at"] if anchor else None)
            continue

        def linked(excluded):
            return any(not inputs.get(w, {}).get("complete")
                       or any(not excluded.isdisjoint(group) for group in inputs[w]["links"])
                       for w in participants)

        if cached and wallet.get("basis") and wallet["basis"]==before.get("basis"):
            verdict = dict(cached)
            if verdict["expires_ms"] and now >= verdict["expires_ms"]:
                verdict.update(state="expired",reason="age")
            elif verdict["state"] in ("waiting", "confirmed") and linked(revised):
                if verdict["state"] == "waiting":
                    anchors.pop(address, None)
                    verdict["selected_ms"] = None
                verdict.update(state="unknown", reason="linked")
            item["qualification"] = verdict
            continue
        # A revised selection window cannot supply its own holdout, even after an empty check.
        if (anchor and wallet.get("status") == "tested" and run.get("start_ms")==anchor["start"]
                and wallet.get("basis")!=anchor["basis"]):
            del anchors[address]
            anchor = None
        unavailable = run["status"] if run.get("status") in ("clock","invalid","outside") else "missing"
        verdict = dict(state="unknown",reason=wallet.get("status", unavailable),expires_ms=None,
                       delayed_net=None,events=0,selected_ms=anchor["at"] if anchor else None)
        item["qualification"] = verdict
        if wallet.get("status") != "tested":
            continue
        copy = item["copy_result"]
        account = item["wallet_inventory"]
        proof = copy["proof"]
        rank = member.get("priority")
        context = sample.digest([wallet["context"],proof["settings"]])
        expires = account["end_ms"] + sample.LIGHT_DAYS * 86_400_000
        verdict.update(expires_ms=expires, events=rank["events"] if rank else 0)
        if now>=expires:
            verdict.update(state="expired", reason="age")
            continue
        if anchor and (account["start_ms"]<=anchor["at"] or context!=anchor["context"]):
            verdict.update(reason="scope")
            continue
        leader = account["result"]["net"]
        if leader is None or wallet["leader_after_best"] is None:
            verdict.update(reason="settlement")
            continue
        if int(leader)-int(account["rebates"])<=0 or int(wallet["leader_after_best"])<=0:
            verdict.update(state="failed",reason="trading")
            continue
        if not rank or rank["events"]!=proof["event_count"] or len(settled)!=2*rank["events"] or page["rejected"]:
            verdict.update(reason="coverage")
            continue
        if linked(blocked):
            verdict.update(reason="linked")
            continue
        if int(rank["without_best"])<=0:
            verdict.update(state="failed",reason="concentration")
            continue
        if int(rank["lower"])<=0:
            verdict.update(reason="uncertainty")
            continue
        if not anchor:
            anchors[address] = dict(at=now, context=context, cycle=cycle, start=account["start_ms"],
                                    basis=wallet["basis"], settled=settled)
            verdict.update(state="waiting",reason="holdout",selected_ms=now)
            continue
        delay = wallet.get("delay")
        full = copy["full"]["outcomes"]
        if (not delay or not delay["valid"] or delay["net"] is None or delay["after_best"] is None
                or copy["interrupted"] or full["net"] is None or proof["without_best"] is None
                or proof["participation"]["unknown"] or copy["leader"]!=address
                or copy["start_ms"]!=account["start_ms"] or copy["through_ms"]!=account["end_ms"]
                or not proof["fixed"] or copy["reference_status"]!="paired"):
            verdict.update(reason="execution")
            continue
        verdict.update(delayed_net=delay["net"])
        if (min(int(full["net"]),int(delay["net"]))<10_000
                or min(int(proof["without_best"]),int(delay["after_best"]))<=0
                or min(int(proof["adverse"]),int(delay["worst"])) < -int(copy["capital"])
                or proof["participation"]["complete"]+proof["participation"]["partial"]<2 or delay["filled"]<2):
            verdict.update(state="failed",reason="transfer")
            continue
        verdict.update(state="confirmed",reason="matched")
    run["anchors"] = anchors


def freeze(snapshot, search, cycle, created_ms, interval_ms):
    """Bind the schedule, full page revision, matches and all candidate slots at publication."""
    frame = Frame(snapshot)
    _, slots, audit = frame.decisions()
    signals = {}
    for address in set(audit).union(*slots.values()):
        profile = frame.profile(address)
        signals[address] = profile.direction.conclusion
    meter = snapshot[0][2].get("recording",{})
    anchors = meter.get("anchors",{})
    qualifications = {a:dict(item["qualification"],selected_cycle=anchors.get(a,{}).get("cycle",0))
                      for a,item in frame.auto.items() if item.get("qualification")}
    return dict(
        method=METHOD,
        qualifications=qualifications,
        signals=signals,
        search=str(search),
        cycle=cycle,
        revision=frame.revision,
        created_ms=created_ms,
        interval_ms=interval_ms,
        attempts=frame.attempts,
        slots=slots,
        audit=audit,
    )


def compare_copy(earlier, later, wallet):
    before, after = (frame.auto.get(wallet, {}).get("copy_result") or {} for frame in (earlier, later))
    old, new = (r.get("proof") or {} for r in (before, after))
    if not before or not after:
        return "missing"
    if (
        not old
        or not new
        or before["interrupted"]
        or after["interrupted"]
        or before["through_ms"] > earlier.sealed
        or after["through_ms"] > later.sealed
    ):
        return "incomplete"
    if before["run"] == after["run"] or after["start_ms"] <= earlier.sealed:
        return "linked"
    if not old["fixed"] or old["settings"] != new["settings"]:
        return "incompatible"
    evidence = (later.inputs or {}).get(wallet)
    if not evidence or not evidence["complete"]:
        return "incomplete"
    if any(not later.blocked.isdisjoint(group) for group in evidence["links"]):
        return "linked"
    # Removing a linked comparison must not remove a posting from the real journal.
    full = after["full"]["outcomes"]["net"]
    if full is None or new["without_best"] is None or new["participation"]["unknown"]:
        status = "incomplete"
    elif int(full) <= 0:
        status = "loss"
    elif int(new["without_best"]) <= 0:
        status = "concentrated"
    else:
        status = "positive"
    return status


def check(earlier, later, wallet, updates):
    original = earlier.profile(wallet)
    current = later.profile(wallet)
    prior = original.direction
    subsequent = current.direction
    conditions = {r["condition"] for r in earlier.rows[wallet]}

    def fact(value):
        return None if not value else (value["resolved"], value["payouts"])

    revised = {c: v for c, v in updates.items() if c in conditions and fact(v) != fact(earlier.outcomes.get(c))}
    disputed = {row["condition"] for row in earlier.rows[wallet] if later.facts.conflicts(row)}
    updated = directional(
        earlier.groups[wallet], earlier.outcomes | revised, covered=original.coverage == "observed", facts=later.facts
    )
    result = "unknown"
    if prior.conclusion == updated.conclusion == "recurring" and subsequent.conclusion != "insufficient":
        result = "repeated" if subsequent.conclusion == "recurring" else "contradicted"
    rank = later.fresh.get(wallet, {})
    return Check(
        qualification=current.qualification,
        address=wallet,
        prior=prior,
        updated_prior=updated,
        revisions=len(disputed.union(revised)),
        later=subsequent,
        excluded=later.excluded[wallet],
        result=result,
        copy_status=compare_copy(earlier, later, wallet),
        later_run=current.copy_run,
        later_net_micro=current.copy_net_micro,
        later_after_best_micro=current.copy_after_best_micro,
        later_matched_events=rank.get("events", 0),
        later_matched_after_best_micro=rank.get("without_best"),
    )


def report(review, frame, following=None):
    if not set(review.addresses) <= frame.population:
        raise WorkspaceError(Failure.INVALID, "Choose distinct wallets from this observation.")
    arms, slots, audit = frame.decisions()
    if frame.record and (frame.record["slots"] != slots or frame.record["audit"] != audit):
        raise WorkspaceError(Failure.CONFLICT, "The original selection method or evidence changed.")
    picks = slots["research"]
    selected = review.addresses or picks
    # Unscheduled grants expose current spend, not a publication-time counter.
    frozen = sample.digest([METHOD, frame.revision, slots, audit, frame.record])
    common_methods = [name for name, values in arms.items() if values]
    common = set.intersection(*(set(arms[name]) for name in common_methods)) if common_methods else set()
    later = None
    tests = {}
    if following:
        later = Frame(following, previous=frame)
        updates = dict(following[1].get("updates", {}))
        updates.update(dict.fromkeys(later.settlements.get("withheld", [])))
        updates.update(later.settlements.get("outcomes", {}))
        for address in sorted(set(audit).union(*slots.values(), selected)):
            tests[address] = check(frame, later, address, updates)
    controls = []
    for name, pool in arms.items():
        cohort = slots[name]
        outcomes = Counter(tests[a].result for a in cohort if a in tests)
        controls.append(
            Control(
                method=name,
                eligible=len(pool),
                picks=cohort,
                off_board=len(frame.outside.intersection(cohort)),
                sparse=sum(len(frame.groups[a]) == 1 for a in cohort),
                common_picks=[a for a in pool if a in common][:SLOTS],
                later_positive_copies=sum(tests[a].copy_status == "positive" for a in cohort if a in tests),
                repeated=outcomes["repeated"],
                contradicted=outcomes["contradicted"],
                unknown=len(cohort) - outcomes["repeated"] - outcomes["contradicted"],
                unused=SLOTS - len(cohort),
            )
        )
    receipt = frame.settlements
    history = following[1].get("schedule") if following else frame.schedule
    return Report(
        schedule=history,
        method=METHOD,
        source=review.source,
        observed_at=frame.at,
        sealed_ms=frame.sealed,
        attempts=frame.attempts,
        population=len(frame.population),
        outside=len(frame.outside),
        excluded_rows=frame.lost + frame.basis["rejected"],
        more=frame.basis["more"] or any(b["more"] for b in frame.basis["boards"]),
        settlements=receipt.get("status", "off"),
        reused=len(receipt.get("reused", {})),
        earliest_retained_at=min((r["verified"] for r in receipt.get("reused", {}).values()), default=None),
        settlement_at=receipt.get("observed_at"),
        pending=len(receipt.get("queue", [])),
        omitted=receipt.get("omitted", 0),
        picks=picks,
        audit=audit,
        profiles=[frame.profile(a) for a in selected],
        overlap=[overlap(a, b, frame.groups) for a, b in combinations(selected, 2)],
        controls=controls,
        common=len(common),
        common_methods=common_methods,
        frozen=bool(frame.record),
        elapsed_ms=frame.sealed - frame.record["created_ms"] if frame.record else None,
        missed_repeats=[a for a in audit if a in tests and tests[a].result == "repeated"],
        later=review.later,
        later_at=later.at if later else None,
        additional_attempts=later.attempts - frame.attempts if later else None,
        checks=list(tests.values()),
        prior_decision=frozen,
    )


class FixedPlan(Allocation):
    address: Address


class Suggestion(Strict):
    source: Publication
    later: Later = None
    comparison: Check = None
    profile: TradingProfile
    action: Literal["review_fixed", "no_fit", "need_evidence", "counterevidence"]
    simulation: Literal["missing", "incomplete", "different_terms", "same_allocation"]
    valid_through_ms: int | None
    proposal: FixedPlan | None


class DecisionLink(Strict):
    observation_id: ObservationId
    source: Publication
    terms_id: ObservationId
    decision_ms: int
    differences: list[Literal["budget_usd", "entry_usd", "policy", "sizing", "rules"]]
    state: Literal["changed", "dated", "sampled_fit", "not_proposed"]


def suggestion(source, frame, decision, report=None):
    """Offer one exploratory draft. A price check does not imply transfer."""
    wallet = decision["address"]
    profile = frame.profile(wallet)
    replay = frame.auto.get(wallet, {}).get("copy_result")
    status = "missing"
    if replay:
        proof = replay.get("proof")
        if not proof or replay["interrupted"] or profile.copy_net_micro is None or replay["leader"] != wallet:
            status = "incomplete"
        elif (
            proof["fixed"]
            and decision["policy"] == "hold_to_resolution"
            and Decimal(decision["entry_usd"]) * 1_000_000 == int(proof["entry"])
            and Decimal(decision["budget_usd"]) * 1_000_000 == int(replay["capital"])
        ):
            status = "same_allocation"
        else:
            status = "different_terms"
    follow = None
    if report and report.later:
        follow = next(c for c in report.checks if c.address == wallet)
    track = profile.direction
    adverse = ("negative", "concentrated")
    contrary = follow and (
        follow.updated_prior.conclusion in adverse
        or follow.later.conclusion in adverse
        or (follow.later_matched_after_best_micro is not None and int(follow.later_matched_after_best_micro) <= 0)
        or (status == "same_allocation" and follow.copy_status in ("loss", "concentrated"))
    )
    negative_copy = status == "same_allocation" and (
        int(profile.copy_net_micro) <= 0
        or (profile.copy_after_best_micro is not None and int(profile.copy_after_best_micro) <= 0)
    )
    matched = profile.matched_without_best_micro
    if decision["status"] == "no_match":
        action = "no_fit"
    elif decision["status"] != "observed_fit":
        action = "need_evidence"
    elif follow and follow.updated_prior.ambiguous > track.ambiguous:
        action = "need_evidence"
    elif (
        negative_copy
        or contrary
        or track.conclusion in adverse
        or (profile.net_trading_micro is not None and int(profile.net_trading_micro) <= 0)
        or (profile.leader_before_rebates_micro is not None and int(profile.leader_before_rebates_micro) <= 0)
        or (matched is not None and int(matched) <= 0)
    ):
        action = "counterevidence"
    elif (track.conclusion == "recurring" and (not follow or follow.updated_prior.conclusion == "recurring")) or (
        matched and int(matched) > 0
    ):
        action = "review_fixed"
    else:
        action = "need_evidence"
    proposal = None
    expiry = None
    if action == "review_fixed":
        proposal = FixedPlan(**{k: decision[k] for k in FixedPlan.model_fields})
        evidence = decision["sample"]
        book = evidence["book"]
        expiry = (
            min(
                milliseconds(datetime.fromisoformat(evidence["trade_at"])),
                book["source_ms"],
                book["received_ms"],
            )
            + decision["age_limit_ms"]
        )
    return Suggestion(
        source=source,
        **({"later": report.later, "comparison": follow} if follow else {}),
        profile=profile,
        action=action,
        simulation=status,
        valid_through_ms=expiry,
        proposal=proposal,
    ).model_dump(exclude_unset=True)


def decision_link(evidence, draft, terms_id, now):
    """Compare the reviewed draft with a saved budget receipt, preserving its original date."""
    from polysia.discovery_models import observation_identity

    record = evidence.get("budget_review")
    if (
        not record
        or not record.get("suggestion")
        or record.get("address") != draft["address"]
        or observation_identity(record, "budget") != record.get("observation_id")
    ):
        return
    proposal = record["suggestion"]["proposal"]
    changes = [
        k
        for k in ("budget_usd", "entry_usd", "policy")
        if draft[k] != record[k] and (k == "policy" or Decimal(draft[k]) != Decimal(record[k]))
    ]
    if draft.get("sizing", {}).get("mode", "fixed") != "fixed":
        changes.append("sizing")
    if draft.get("rules"):
        changes.append("rules")
    state = "not_proposed"
    if proposal:
        state = (
            "changed"
            if changes
            else "sampled_fit"
            if record["decision_ms"] <= now <= record["suggestion"]["valid_through_ms"]
            else "dated"
        )
    return DecisionLink(
        observation_id=record["observation_id"],
        source=record["suggestion"]["source"],
        terms_id=terms_id,
        decision_ms=record["decision_ms"],
        differences=changes,
        state=state,
    )
