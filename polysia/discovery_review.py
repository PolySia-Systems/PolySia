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

from pydantic import Field

from polysia import discovery_sample as sample
from polysia.discovery_measures import Percentage, percent
from polysia.errors import Failure, WorkspaceError
from polysia.pricing import milliseconds
from polysia.public_identity import binary_payouts, outcome_key
from polysia.research import Address, Allocation, Identifier, ObservationId, Strict
from polysia.storage_schema import MAX_CYCLES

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


class Review(Strict):
    source: Publication
    later: Later = None
    addresses: Annotated[list[Address], Field(max_length=SLOTS)] = []


class Track(Strict):
    observed: int
    ambiguous: int
    settled: int
    positive: int
    gross: str | None
    without_best: str | None
    largest_gain: str | None
    worst: str | None
    conclusion: Literal["insufficient", "negative", "concentrated", "recurring"]


class TradingProfile(Strict):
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
    direction: Track
    matched_events: int
    matched_lower_micro: str | None
    matched_without_best_micro: str | None
    net_trading_micro: str | None
    copy_net_micro: str | None
    copy_after_best_micro: str | None
    copy_run: Identifier | None
    copy_sequence: int | None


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
    address: Address
    prior: Track
    later: Track
    excluded: int
    result: Literal["repeated", "contradicted", "unknown"]


class Control(Strict):
    method: Literal["research", "board", "weekly", "turnover", "seed"]
    eligible: int
    picks: list[Address]
    off_board: int
    sparse: int
    repeated: int
    contradicted: int
    unknown: int
    unused: int


class Report(Strict):
    method: Literal["observed-first-buys.v1"]
    source: Publication
    observed_at: str
    sealed_ms: int | None
    attempts: int
    population: int
    outside: int
    excluded_rows: int
    more: bool
    settlements: Literal["off", "empty", "deferred", "checked", "stale", "unavailable"]
    settlement_at: str | None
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
    prior_decision: ObservationId


def number(value):
    return format(value, "f") if value is not None else None


def directional(groups, outcomes):
    # One equal-share observed entry per named event, including unresolved slots.
    # A missing opening inventory never becomes an inferred opening position.
    values = []
    ambiguous = 0
    for group in groups.values():
        first = min(group, key=lambda row: row["at"])
        key = outcome_key(first)
        if (not key or len({(e["asset"], outcome_key(e)) for e in group}) != 1
                or sum(e["at"] == first["at"] for e in group) != 1):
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
    complete = len(values) == len(groups) and len(values) >= 2
    conclusion = ("insufficient" if not complete else "negative" if total <= 0 else
                  "concentrated" if total <= best else "recurring")
    return Track(observed=len(groups), ambiguous=ambiguous, settled=len(values),
                 positive=sum(v > 0 for v in values), gross=number(total) if values else None,
                 without_best=number(total-best) if values else None, largest_gain=number(best) if values else None,
                 worst=number(min(values, default=None)), conclusion=conclusion)


def overlap(a, b, groups):
    one, two = groups[a], groups[b]
    common = one.keys() & two.keys()
    union = len(one.keys() | two.keys())
    parallel = opposing = 0
    for key in common:
        x, y = ({(r["asset"],outcome_key(r)) for r in rows[key]} for rows in (one, two))
        if len(x) != 1 or len(y) != 1:
            continue
        (token, side), (other, opposite) = next(iter(x)), next(iter(y))
        if side and opposite and side[0] == opposite[0]:
            parallel += int(side == opposite and token == other)
            opposing += int(side != opposite and token != other)
    return Overlap(left=a,right=b,union=union,common=len(common),parallel=parallel,opposing=opposing,
                   unresolved=len(common)-parallel-opposing,ratio=percent(len(common),union))


class Frame:
    def __init__(self, snapshot, previous=None):
        (all_time, weekly, page), frame, self.attempts, self.sealed = snapshot
        self.revision = frame["revision"]
        self.basis = frame["basis"]
        self.boards = [{r["address"]:r for r in b["rows"]} for b in (all_time,weekly)]
        self.groups = defaultdict(lambda: defaultdict(list))
        self.rows = defaultdict(list)
        self.excluded = Counter()
        self.seen = set()
        self.unknown = Counter()
        self.at = page["observed_at"]
        self.cutoff = datetime.fromisoformat(self.at)
        self.settlements = page.get("settlements", {})
        self.outcomes = self.settlements.get("outcomes", {})
        self.auto = page.get("automatic", {})
        self.profiles = {}
        self.lost = 0
        # First isolate conflicting outcome mappings across the entire page.
        assets, identities, names = defaultdict(set), defaultdict(set), defaultdict(set)
        for row in page["rows"]:
            key = outcome_key(row)
            if key:
                assets[row["asset"]].add(key)
                identities[key].add(row["asset"])
            if row.get("event"):
                names[row["condition"]].add(row["event"].strip())
        for row in page["rows"]:
            at = datetime.fromisoformat(row["at"])
            if not self.cutoff-timedelta(days=sample.LIGHT_DAYS) <= at <= self.cutoff:
                self.lost += 1
                continue
            wallet = row["address"]
            slug = (row["event"] or "").strip()
            links = {("condition",row["condition"]),("token",row["asset"]),("tx",row["transaction"])}
            if slug:
                links.add(("event",slug))
            self.seen.update(links)
            if row["side"] != "BUY":
                continue
            if previous and (milliseconds(at) <= previous.sealed or not links.isdisjoint(previous.seen)):
                self.excluded[wallet] += 1
                continue
            self.rows[wallet].append(row)
            if not slug:
                self.unknown[wallet] += 1
                continue
            if (len(assets[row["asset"]]) != 1 or len(identities[outcome_key(row)]) != 1
                    or len(names[row["condition"]]) != 1):
                row = dict(row, outcome_index=None)
            self.groups[wallet][slug].append(row)
        self.population = set(self.rows).union(*self.boards)
        self.outside = self.population.difference(*self.boards)

    def profile(self, address):
        if address in self.profiles:
            return self.profiles[address]
        raw, groups = self.rows[address], self.groups[address]
        stamps = [r["at"] for r in raw]
        bands = [0]*5
        for row in raw:
            bands[min(4,int(Decimal(row["price"])*5))] += 1
        latest = max(stamps,default=None)
        automatic = self.auto.get(address, {})
        panel = self.basis.get("panels",{}).get(automatic.get("panel")) or {}
        priority = next((m["priority"] for m in panel.get("members",[]) if m["address"]==address),None) or {}
        wallet = (automatic.get("wallet_inventory") or {}).get("result",{})
        replay = automatic.get("copy_result") or {}
        closed = replay if not replay.get("interrupted") else {}
        profile = TradingProfile(address=address,board_rank=self.boards[0].get(address,{}).get("rank"),
            weekly_rank=self.boards[1].get(address,{}).get("rank"),days=len({s[:10] for s in stamps}),
            buys=len(raw),markets=len({r["condition"] for r in raw}),first_at=min(stamps,default=None),
            latest_at=latest,price_bands=bands,unlinked=self.unknown[address],
            activity=sample.priority(self.cutoff,datetime.fromisoformat(latest) if latest else None),
            direction=directional(groups,self.outcomes),matched_events=priority.get("events",0),
            matched_lower_micro=priority.get("lower"),matched_without_best_micro=priority.get("without_best"),
            net_trading_micro=wallet.get("net"),copy_net_micro=closed.get("full",{}).get("outcomes",{}).get("net"),
            copy_after_best_micro=(closed.get("proof") or {}).get("without_best"),
            copy_run=replay.get("run"),copy_sequence=replay.get("sequence"))
        self.profiles[address] = profile
        return profile

    def ordering(self):
        def seed(address):
            return sample.digest([sample.SEED, address])

        def priority(address):
            item = self.profile(address)
            # Never compare percentile scales from unrelated replay panels.
            return (item.direction.conclusion != "recurring",
                    item.matched_without_best_micro is None or int(item.matched_without_best_micro)<=0,
                    item.activity != "recent", -item.direction.settled, seed(address))

        eligible = {a for a in self.population if self.groups[a]}
        order = sorted(eligible,key=priority)
        board, weekly = (sorted(rows,key=lambda a:(rows[a]["rank"],seed(a))) for rows in self.boards)
        # A board's share volume is not cash turnover. Only the same reconciled
        # USD window across the candidates can support a turnover control.
        windows = defaultdict(dict)
        for a in self.population:
            inventory = self.auto.get(a,{}).get("wallet_inventory")
            if inventory:
                result = inventory["result"]
                if result["net"] is not None and int(result["turnover"] or 0)>0:
                    windows[inventory["start_ms"],inventory["end_ms"]][a] = Fraction(
                        int(result["net"]),int(result["turnover"]))
        ratios = next(iter(windows.values())) if len(windows)==1 else {}
        return dict(research=order,board=board,weekly=weekly,
                    turnover=sorted(ratios,key=lambda a:(-ratios[a],seed(a))),
                    seed=sorted(self.population,key=seed))


def report(review, frame, following=None):
    if len(set(review.addresses))!=len(review.addresses) or not set(review.addresses)<=frame.population:
        raise WorkspaceError(Failure.INVALID,"Choose distinct wallets from this observation.")
    arms = frame.ordering()
    picks = arms["research"][:SLOTS]
    audit = [a for a in arms["seed"] if a not in picks and
             (a in frame.outside or len(frame.groups[a])<=1)][:SLOTS]
    selected = review.addresses or picks
    slots = {name:pool[:SLOTS] for name,pool in arms.items()}
    # Freeze all contenders including misses before inspecting the later page.
    frozen = sample.digest([METHOD,frame.revision,frame.sealed,frame.attempts,slots,audit])
    later = Frame(following,previous=frame) if following else None
    tests = {}
    if later:
        for address in sorted(set(audit).union(*slots.values(),selected)):
            prior = frame.profile(address).direction
            subsequent = later.profile(address).direction
            result = "unknown"
            if (prior.conclusion=="recurring" and subsequent.conclusion!="insufficient"
                    and not frame.unknown[address] and not later.unknown[address]):
                result = "repeated" if subsequent.conclusion=="recurring" else "contradicted"
            tests[address] = Check(address=address,prior=prior,later=subsequent,
                                   excluded=later.excluded[address],result=result)
    controls = []
    for name,pool in arms.items():
        cohort = slots[name]
        outcomes = Counter(tests[a].result for a in cohort if a in tests)
        controls.append(Control(method=name,eligible=len(pool),picks=cohort,
            off_board=len(frame.outside.intersection(cohort)),sparse=sum(len(frame.groups[a])==1 for a in cohort),
            repeated=outcomes["repeated"],contradicted=outcomes["contradicted"],
            unknown=len(cohort)-outcomes["repeated"]-outcomes["contradicted"],unused=SLOTS-len(cohort)))
    receipt = frame.settlements
    return Report(method=METHOD,source=review.source,observed_at=frame.at,sealed_ms=frame.sealed,
        attempts=frame.attempts,population=len(frame.population),outside=len(frame.outside),
        excluded_rows=frame.lost+frame.basis["rejected"],more=frame.basis["more"] or any(
            b["more"] for b in frame.basis["boards"]),settlements=receipt.get("status","off"),
        settlement_at=receipt.get("observed_at"),pending=len(receipt.get("queue",[])),
        omitted=receipt.get("omitted",0),picks=picks,audit=audit,profiles=[frame.profile(a) for a in selected],
        overlap=[overlap(a,b,frame.groups) for a,b in combinations(selected,2)],controls=controls,
        common=len(set.intersection(*(set(v) for v in arms.values() if v))) if any(arms.values()) else 0,
        later=review.later,later_at=later.at if later else None,
        additional_attempts=later.attempts-frame.attempts if later else None,
        checks=list(tests.values()),prior_decision=frozen)


class FixedPlan(Allocation):
    address: Address


class Suggestion(Strict):
    source: Publication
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
    differences: list[Literal["budget_usd","entry_usd","policy","sizing","rules"]]
    state: Literal["changed", "dated", "sampled_fit", "not_proposed"]


def suggestion(source, frame, decision):
    """Offer one exploratory draft. A price check does not imply transfer."""
    wallet = decision["address"]
    profile = frame.profile(wallet)
    replay = frame.auto.get(wallet,{}).get("copy_result")
    status = "missing"
    if replay:
        proof = replay.get("proof")
        if (not proof or replay["interrupted"] or profile.copy_net_micro is None
                or replay["leader"]!=wallet):
            status = "incomplete"
        elif (proof["fixed"] and decision["policy"]=="hold_to_resolution"
              and Decimal(decision["entry_usd"])*1_000_000==int(proof["entry"])
              and Decimal(decision["budget_usd"])*1_000_000==int(replay["capital"])):
            status = "same_allocation"
        else:
            status = "different_terms"
    track = profile.direction
    negative_copy = status=="same_allocation" and (
        int(profile.copy_net_micro)<=0 or (profile.copy_after_best_micro is not None
                                          and int(profile.copy_after_best_micro)<=0))
    matched = profile.matched_without_best_micro
    if decision["status"]=="no_match":
        action = "no_fit"
    elif decision["status"]!="observed_fit":
        action = "need_evidence"
    elif (negative_copy or track.conclusion in ("negative","concentrated")
          or (profile.net_trading_micro is not None and int(profile.net_trading_micro)<=0)
          or (matched is not None and int(matched)<=0)):
        action = "counterevidence"
    elif (track.conclusion=="recurring" and not profile.unlinked) or (matched and int(matched)>0):
        action = "review_fixed"
    else:
        action = "need_evidence"
    proposal = None
    expiry = None
    if action=="review_fixed":
        proposal = FixedPlan(**{k:decision[k] for k in FixedPlan.model_fields})
        evidence = decision["sample"]
        book = evidence["book"]
        expiry = min(milliseconds(datetime.fromisoformat(evidence["trade_at"])),book["source_ms"],
                     book["received_ms"])+decision["age_limit_ms"]
    return Suggestion(source=source,profile=profile,action=action,simulation=status,
                      valid_through_ms=expiry,proposal=proposal).model_dump(exclude_unset=True)


def decision_link(evidence, draft, terms_id, now):
    """Compare the reviewed draft with a saved budget receipt, preserving its original date."""
    from polysia.discovery_schema import observation_identity
    record = evidence.get("budget_review")
    if (not record or not record.get("suggestion") or record.get("address")!=draft["address"]
            or observation_identity(record,"budget")!=record.get("observation_id")):
        return
    proposal = record["suggestion"]["proposal"]
    changes = [k for k in ("budget_usd","entry_usd","policy") if draft[k]!=record[k]]
    if draft.get("sizing",{}).get("mode","fixed")!="fixed":
        changes.append("sizing")
    if draft.get("rules"):
        changes.append("rules")
    state = "not_proposed"
    if proposal:
        state = ("changed" if changes else "sampled_fit" if
                 record["decision_ms"]<=now<=record["suggestion"]["valid_through_ms"] else "dated")
    return DecisionLink(observation_id=record["observation_id"],source=record["suggestion"]["source"],
                        terms_id=terms_id,decision_ms=record["decision_ms"],differences=changes,state=state)
