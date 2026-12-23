"""What a scheduled search paid and what each selection method could know by its deadline."""

from dataclasses import dataclass, field
from time import monotonic_ns
from typing import get_args, Literal

from polysia.research import Strict

Method = Literal["research", "board", "weekly", "pnl", "turnover", "seed"]
CORE = ("all", "week", "sample")


@dataclass
class Work:
    started: int = field(default_factory=monotonic_ns)
    reads: list = field(default_factory=list)
    demand: dict = field(default_factory=dict)
    charged: int = 0

    def elapsed(self):
        return (monotonic_ns() - self.started + 999999) // 1000000

    def request(self, method, *sources):
        requests = self.demand.setdefault(method, {})
        at = self.elapsed()
        for source in sources:
            requests.setdefault(source, at)

    def begin(self):
        # All six arms request the audit frame at admission. Follow-up demand
        # is recorded separately once each arm can identify its own candidates.
        for method in get_args(Method):
            self.request(method, *CORE, "settle")

    def read(self, source, operation, *args):
        start = monotonic_ns()
        before = self.charged
        result = operation(*args)
        if source == "settle" and not result["asked"]:
            return result
        duration = (monotonic_ns() - start + 999999) // 1000000
        self.reads.append(
            dict(
                source=source,
                available=(start - self.started + 999999) // 1000000,
                duration=duration,
                units=self.charged - before,
            )
        )
        return result


def compare_requests(requests, deadline, limit, *, processing=0):
    """Cold starts are independent. Shared physical charges come only from the grant counter."""
    answers = {}
    for method, facts in requests.items():
        spent = ready = 0
        seen = set()
        for request in sorted(facts, key=lambda x: x["at"]):
            if request["source"] in seen:
                continue
            seen.add(request["source"])
            cost = request["units"]
            if not cost or spent + cost > limit:
                # A warm physical read does not establish a cold price or latency.
                ready = spent = None
                break
            spent += cost
            ready = max(ready, max(request["at"], request.get("available", 0)) + request["duration"])
        if ready is not None:
            ready += processing
        answers[method] = dict(units=spent, ready=ready, timely=ready is not None and ready <= deadline)
    return answers


def costs(work, slots, audit, remaining, limit, *, delivered=None):
    if not work or not set(CORE) <= {r["source"] for r in work.reads}:
        return {}
    # The audit needs both boards and the same public frame for every method.
    # A method only gets charged for optional follow-up it could use.
    requests = {}
    for method, picks in slots.items():
        demand = work.demand.get(method, {})
        facts = [r for r in work.reads if r["source"] in (*CORE, "settle", *picks, *audit)]
        if all(r["source"] in demand for r in facts):
            requests[method] = [dict(r, at=demand[r["source"]]) for r in facts]
    last = max(r["available"] + r["duration"] for r in work.reads)
    # Include the observed tail through simulation, matching and delivery to the archive.
    processing = max(0, max(work.elapsed(), delivered or 0) - last)
    return compare_requests(requests, remaining, limit, processing=processing)


class Qualified(Strict):
    counts: list[int]
    confirmed: int
    possible: int
    unknown: int
    expired: int
    first: int
    retained: int
    recovered: int
    lost: int
    first_ms: int | None
    startup_per_first: tuple[int, int] | None
    upkeep_per_observation: tuple[int, int] | None
    comparable_units: int | None
    comparable_observations: int | None
    timely_inputs: int
    priced_checks: int
    audit_misses: int
    audit_unknown: int


def current(indexed, name, reviews, first, total):
    """Count each enrolled wallet once at each fixed review, even after it leaves the page."""
    enrolled, ever, active, failed = set(), set(), set(), set()
    counts = []
    first_ms = None
    unknown = expired = retained = recovered = lost = timely = priced = units = comparable = 0
    selected_at, expiry = {}, {}
    audit, missed, unresolved = set(), set(), set()
    for slot in range(reviews):
        record = indexed.get(slot)
        if record is None or record["sealed_ms"] > record.get("review_ms", record["sealed_ms"]):
            counts.append(0)
            unknown += len(enrolled)
            unresolved.update(audit - enrolled)
            active.clear()
            continue
        estimate = record.get("costs", {}).get(name)
        if estimate and estimate["units"] is not None:
            priced += 1
            units += estimate["units"]
            timely += int(estimate["timely"])
        for address in record["slots"][name]:
            selected_at.setdefault(address, record.get("cycle", slot + 1))
            enrolled.add(address)
        audit.update(record.get("audit", ()))
        cutoff = record.get("review_ms", record["sealed_ms"])
        decisions = record.get("qualifications", {})
        seen = set()
        for address in enrolled | audit:
            item = decisions.get(address, {})
            state = item.get("state", "unknown")
            if item.get("expires_ms"):
                expiry[address] = item["expires_ms"]
            # The fixed cutoff is independent of the reader's clock.
            if (state in ("confirmed", "waiting", "unknown") and address in expiry
                    and cutoff >= expiry[address]):
                state = "expired"
            if address in audit:
                # Retain the original audit even when the wallet leaves both boards.
                if state == "confirmed" and (
                    address not in enrolled or selected_at[address] > item["selected_cycle"]
                ):
                    missed.add(address)
                if address not in enrolled and state in ("unknown", "waiting"):
                    unresolved.add(address)
                else:
                    unresolved.discard(address)
            if address not in enrolled:
                continue
            if state == "confirmed" and selected_at[address] > item.get("selected_cycle", 0):
                state = "unknown"
            if state == "confirmed":
                seen.add(address)
            elif state in ("expired", "failed"):
                expired += int(state == "expired")
                lost += int(address in active)
                if address in ever:
                    failed.add(address)
                active.discard(address)
            else:
                unknown += 1
        retained += len(active & seen)
        recovered += len(failed & seen)
        active = seen
        failed.difference_update(seen)
        ever.update(seen)
        counts.append(len(seen))
        if estimate and estimate["timely"]:
            comparable += len(seen)
        if seen and first_ms is None:
            first_ms = record["sealed_ms"] - first["created_ms"]
    confirmed = sum(counts)
    return Qualified(
        counts=counts,
        confirmed=confirmed,
        possible=confirmed + unknown,
        unknown=unknown,
        expired=expired,
        first=len(ever),
        retained=retained,
        recovered=recovered,
        lost=lost,
        first_ms=first_ms,
        startup_per_first=(first["attempts"], len(ever)) if ever else None,
        upkeep_per_observation=(total - first["attempts"], confirmed) if confirmed else None,
        comparable_units=units if priced == reviews else None,
        timely_inputs=timely,
        comparable_observations=comparable if priced == reviews else None,
        priced_checks=priced,
        audit_misses=len(missed),
        audit_unknown=len(unresolved - missed),
    )
