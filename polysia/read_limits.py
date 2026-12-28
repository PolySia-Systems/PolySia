"""One installation-wide admission row. Never hold a transaction across provider I/O."""
from contextlib import contextmanager, nullcontext
from contextvars import ContextVar
from enum import Enum
import os
from time import monotonic
from typing import Annotated, Literal

import psycopg
from psycopg.types.json import Jsonb
from pydantic import Field, model_validator

from polysia import diagnostics
from polysia.errors import Failure, WorkspaceError
from polysia.foundation import ORDER_RUNTIME, connect
from polysia.lifetime import instance_stamp
from polysia.value_types import Identifier, Revision, Strict
from polysia.operating import POLL_INTERVAL_MS, READER_LIMIT

ACQUISITION_MS = 12_000
WINDOW_MS = 10_000
MAX_CONCURRENT = 4
# Conservative common envelope below individual endpoint ceilings. Per reader,
# protect one activity, one settlement and four pairs of market and book reads.
QUOTE_PAIRS = 4
ATTEMPTS = 2
PROTECTED = ATTEMPTS * READER_LIMIT * (2 + 2 * QUOTE_PAIRS)
MAX_UNITS = 100 - PROTECTED
SEND_MS = 10_000
LEASE_MS = 2 * SEND_MS
MAX_WAITERS = 32
GROUPS = ("data", "gamma", "book", "perps", "restriction")


def setting(unit, maximum):
    return Field(ge=1, le=maximum, json_schema_extra={"x-setting": dict(
        owner="Operations", category="operator", scope="installation discretionary public reads",
        unit=unit, default="Auto", operation="apply or reset", timing="next admission")})


Concurrency = Annotated[int, setting("in flight", MAX_CONCURRENT)] | None
Budget = Annotated[int, setting("request units per 10 seconds", MAX_UNITS)] | None


class ReadCaps(Strict):
    concurrency: Concurrency
    budget: Budget


class ReadPatch(Strict):
    concurrency: Concurrency = None
    budget: Budget = None

    @model_validator(mode="after")
    def explicit(self):
        if not self.model_fields_set:
            raise ValueError("Select a limit to change or reset.")
        return self


class ReadChange(Strict):
    lifetime: Identifier
    revision: Revision
    reference: Identifier
    change: ReadPatch


class Pressure(Strict):
    route: Literal[*GROUPS]
    cap: int
    retry_at_ms: int
    total_starts: int
    total_outcomes: int
    attempts: int
    retries: int
    successes: int
    errors: int
    limited: int
    elapsed_ms: int
    wait_ms: int
    previous: int
    window_start_ms: int
    healthy: int = 0
    unavailable: int = 0
    timeouts: int = 0
    denied: int = 0
    bytes_received: int = 0
    slow: int = 0
    reduced_at_ms: int = 0
    recover_after_ms: int = 0
    waiting: int = 0
    oldest_ms: int = 0


class LimitReceipt(Strict):
    request: ReadChange
    before: ReadCaps
    after: ReadCaps
    resulting_revision: Revision
    committed: bool
    authority: Literal["host"] | Identifier | None = None


class DeliveryWindow(Strict):
    workload: Literal[*GROUPS, "market-sample", "shadow"]
    window_start_ms: int
    deadline_ms: int
    valid_on_time: int
    late: int
    unverified: int


class ReadStatus(Strict):
    deliveries: list[DeliveryWindow]
    recent: list[LimitReceipt]
    lifetime: Identifier
    revision: Revision
    applied: Revision | None
    requested: ReadCaps
    maximum: ReadCaps
    effective: ReadCaps
    permitted: bool
    held: bool
    unresolved: int
    outstanding: int
    spent: int
    reserved_units: int
    protected_spent: int
    protected_active: int
    next_unit_ms: int | None
    window_ms: int
    observed_ms: int
    reason: Literal["unresolved", "restore", "draining", "pressure", "budget", "operator", "automatic"]
    routes: list[Pressure]


@contextmanager
def locked(*, write=False):
    with connect() as db:
        state = db.execute("""SELECT instance_id::text,revision,caps,traffic,held FROM
            read_policy CROSS JOIN (SELECT instance_id FROM schema_metadata) s WHERE singleton"""
                           + (" FOR UPDATE OF read_policy" if write else "")).fetchone()
        if not state:
            raise WorkspaceError(Failure.UNAVAILABLE, "Read admission unavailable.")
        lifetime, revision, caps, traffic, held = state
        now = db.execute("SELECT floor(extract(epoch FROM clock_timestamp())*1000)::bigint").fetchone()[0]
        yield db, lifetime, revision, ReadCaps(**caps), traffic, held, now


def current(traffic, now):
    active, unresolved = {}, {}
    for key, row in traffic.get("active", {}).items():
        (active if row[0] > now else unresolved)[key] = row
    charges = [row for row in traffic.get("charges", []) if row[0] > now - WINDOW_MS]
    return active, unresolved, charges


def inspect(authority):
    with locked() as (db, lifetime, revision, caps, traffic, held, now):
        active, unresolved, charges = current(traffic, now)
        occupied = sum(not x[1] for x in active.values())
        spent = sum(cost for _, cost, protected in charges if not protected)
        maximum = ReadCaps(concurrency=MAX_CONCURRENT, budget=MAX_UNITS)
        effective = ReadCaps(concurrency=caps.concurrency or MAX_CONCURRENT, budget=caps.budget or MAX_UNITS)
        routes = []
        for item in traffic.get("routes", {}).values():
            route = Pressure(**item)
            queue = [now-q[0] for q in traffic.get("waiting", {}).values()
                     if q[1] == route.route and 0 <= now-q[0] < SEND_MS]
            route.waiting, route.oldest_ms = len(queue), max(queue, default=0)
            routes.append(route)
        reason = ("unresolved" if unresolved else "restore" if held else "draining" if occupied >= effective.concurrency
                  else "budget" if spent >= effective.budget
                  else "pressure" if any(r.cap < effective.concurrency or r.retry_at_ms > now for r in routes)
                  else "operator" if caps.concurrency or caps.budget else "automatic")
        permitted = bool(authority(lifetime))
        recent = [LimitReceipt.model_validate(row[0]) for row in db.execute(
            "SELECT evidence FROM read_changes WHERE evidence->'request'->>'lifetime'=%s "
            "AND revision<=%s ORDER BY revision DESC,reference LIMIT 8", (lifetime, revision))] if permitted else []
        windows = [DeliveryWindow(**row) for row in traffic.get("deliveries", {}).values()]
        return ReadStatus(deliveries=windows, recent=recent, lifetime=lifetime, revision=revision,
                          applied=traffic.get("applied", 0),
                          requested=caps, maximum=maximum, effective=effective, held=held or bool(unresolved),
                          unresolved=len(unresolved),
                          permitted=permitted, outstanding=occupied, spent=spent,
                          reserved_units=PROTECTED, protected_active=len(active)-occupied,
                          protected_spent=sum(r[1] for r in charges if r[2]),
                          next_unit_ms=next((r[0]+WINDOW_MS for r in charges if not r[2]), None),
                          window_ms=WINDOW_MS, observed_ms=now, reason=reason, routes=routes)


def change(request, authority, *, commit=False, authorize=nullcontext):
    with locked(write=commit) as (db, lifetime, rev, caps, traffic, held, now):
        if request.lifetime != lifetime or held or current(traffic, now)[1]:
            raise WorkspaceError(Failure.CONFLICT, "Installation changed or recovery is held.")
        grant = authority(lifetime)
        if not grant:
            raise PermissionError
        prior = db.execute("SELECT evidence FROM read_changes WHERE reference=%s", (request.reference,)).fetchone()
        if prior:
            receipt = LimitReceipt.model_validate(prior[0])
            if receipt.request.model_dump(exclude_unset=True) != request.model_dump(exclude_unset=True):
                raise WorkspaceError(Failure.CONFLICT, "That reference belongs to a different edit.")
            return receipt
        if request.revision != rev:
            raise WorkspaceError(Failure.CONFLICT, "Limits changed. Review the current revision.")
        after = ReadCaps(**(caps.model_dump() | request.change.model_dump(exclude_unset=True)))
        target = rev + int(caps != after)
        receipt = LimitReceipt(request=request, before=caps, after=after, resulting_revision=target,
                               committed=commit, authority=grant if commit else None)
        if commit:
            db.execute("UPDATE read_policy SET caps=%s, revision=%s WHERE singleton",
                       (Jsonb(after.model_dump()), target))
            db.execute("INSERT INTO read_changes VALUES (%s,%s,%s)",
                       (request.reference, target, Jsonb(receipt.model_dump(exclude_unset=True))))
            with authorize():
                if authority(lifetime) != grant:
                    raise PermissionError
                db.commit()
        return receipt


def update(db, traffic):
    db.execute("UPDATE read_policy SET traffic=%s WHERE singleton", (Jsonb(traffic),))


acquisition = ContextVar("public_acquisition", default=None)
# A discretionary consumer may impose a tighter durable ceiling. Run its debit
# inside the same transaction as the shared physical admission, including retries.
research_debit = ContextVar("research_debit", default=None)


class Acquisition:
    """One producer, possibly several physical responses. No keys or payloads survive."""

    def __init__(self, workload):
        self.workload = workload
        self.deadline_ms = POLL_INTERVAL_MS if workload == "shadow" else ACQUISITION_MS
        self.started = monotonic()
        self.received = False
        self.verified = False
        self.failure = None
        self.wait_cancelled = False

    def outcome(self):
        if not self.verified:
            return "unverified"
        return "valid_on_time" if 0 <= (monotonic() - self.started) * 1000 < self.deadline_ms else "late"

    def record(self, outcome):
        # Only producers with an actual HTTP success can claim a delivery.
        # Cache hits, coalesced waiters and unmetered fixtures earn no credit.
        if not self.received:
            return
        try:
            with locked(write=True) as (db, _, _, _, traffic, held, now):
                if held or now < traffic.get("last", 0):
                    return
                windows = traffic.setdefault("deliveries", {})
                row = windows.get(self.workload)
                if not row or now - row["window_start_ms"] >= WINDOW_MS:
                    row = windows[self.workload] = DeliveryWindow(
                        workload=self.workload, window_start_ms=now, deadline_ms=self.deadline_ms,
                        valid_on_time=0, late=0, unverified=0).model_dump()
                row[outcome] += 1
                update(db, traffic)
        except (psycopg.Error, WorkspaceError, OSError):
            diagnostics.report_degraded()


def advance_window(data, now):
    # Starts and completions use their own event times. Late outcomes remain
    # visible in both the completion window and the cumulative counters.
    if now - data["window_start_ms"] >= WINDOW_MS:
        data.update(window_start_ms=now, attempts=0, retries=0, successes=0,
                    limited=0, errors=0, elapsed_ms=0, wait_ms=0, bytes_received=0,
                    unavailable=0, denied=0, timeouts=0, slow=0)


class Refusal(Enum):
    FULL = "capacity"
    EXPIRED = "read_wait_expired"
    CLOCK = "read_clock"
    RESTORE = "read_restore"
    UNRESOLVED = "read_unresolved"
    DUPLICATE = "read_duplicate"


@contextmanager
def reader_fence():
    """Keep the installed volume open through dispatch, cancellation and final repair."""
    descriptor = os.open(ORDER_RUNTIME, os.O_RDONLY | os.O_DIRECTORY)
    try:
        yield descriptor
    finally:
        os.close(descriptor)


def reader_stamp(descriptor, lifetime, token, row):
    stat = os.fstat(descriptor)
    return instance_stamp(lifetime, "physical_read", token, [stat.st_dev, stat.st_ino, row[:5]])


def quiescent(descriptor, lifetime, unresolved):
    """Prove the entire expired set stopped on this mount while holding the policy row."""
    import fcntl
    if descriptor is None or any(row[5:] != [reader_stamp(descriptor, lifetime, key, row)]
                                 for key, row in unresolved.items()):
        return False
    try:
        fcntl.flock(descriptor, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        return False
    # Admissions serialize on the same row. Drop exclusivity before any commit,
    # including a cooldown or a refusal, so another reader can proceed immediately.
    fcntl.flock(descriptor, fcntl.LOCK_UN)
    return True


def admit(token, route, protected, *, cost=1, retry=False, wait_ms=0, owner=None, reader=None):
    """Zero grants this attempt. A positive delay never grants permission to send."""
    if route not in GROUPS or type(cost) is not int or cost < 1:
        raise ValueError("Invalid public request group or weight")
    with locked(write=True) as (db, lifetime, rev, caps, traffic, held, now):
        if held:
            return Refusal.RESTORE
        if now < traffic.get("last", 0):
            return Refusal.CLOCK
        active, unresolved, charges = current(traffic, now)
        if unresolved:
            if active or token in unresolved or not quiescent(reader, lifetime, unresolved):
                return Refusal.UNRESOLVED
            # No HTTP outcome, delivery, refund, retry or order evidence is inferred.
            traffic["interrupted"] = dict(source=lifetime, at=now, count=len(unresolved),
                digest=instance_stamp(lifetime, "stopped_reads", now, unresolved))
        queued = traffic.get("waiting", {}).get(token)
        if token in active or queued and (queued[1:3]!=[route,protected] or queued[4:]!=[owner]):
            return Refusal.DUPLICATE
        if wait_ms >= SEND_MS or queued and now-queued[0] >= SEND_MS:
            return Refusal.EXPIRED
        changed = traffic.get("applied") != rev
        waiting = traffic["waiting"] = {k:v for k,v in traffic.get("waiting", {}).items()
                                        if now-v[0] < SEND_MS}
        traffic.update(active=active, charges=charges, applied=rev, last=now)
        groups = traffic.setdefault("routes", {})
        data = groups.setdefault(route, dict(route=route, cap=MAX_CONCURRENT, previous=MAX_CONCURRENT,
            retry_at_ms=0, window_start_ms=now, attempts=0, retries=0, successes=0,
            limited=0, errors=0, elapsed_ms=0, wait_ms=0, total_starts=0, total_outcomes=0))
        advance_window(data, now)
        cooldown = max(0, data["retry_at_ms"]-now)
        delay = cooldown
        same = sum(item[2] == route for item in active.values())
        if data["retry_at_ms"] and same:
            delay = max(delay, 50)
        if not protected:
            if (sum(not v[1] for v in active.values()) >= (caps.concurrency or MAX_CONCURRENT)
                    or same >= data["cap"]):
                delay = max(delay, 35)
        windows = [(charges, MAX_UNITS + PROTECTED)]
        if not protected:
            windows.append(([r for r in charges if not r[2]], caps.budget or MAX_UNITS))
        for entries, ceiling in windows:
            if sum(item[1] for item in entries)+cost > ceiling:
                delay = max(delay, entries[0][0]+WINDOW_MS-now if entries else WINDOW_MS)
        # A waiter is eligible only inside its own deadline and route. Blocked
        # siblings never head the queue for a healthy route or priority reader.
        if not protected and not delay:
            ready = [key for key, q in waiting.items() if q[1] == route and not q[2] and q[3] <= now]
            if ready and min(ready, key=lambda k: (waiting[k][0], k)) != token:
                delay = 35
        if delay:
            if token not in waiting and len(waiting) >= MAX_WAITERS:
                return Refusal.FULL
            start = waiting.get(token, [now-wait_ms])[0]
            eligible = now + delay if delay > 50 else now
            row = [start, route, protected, eligible, owner]
            if changed or waiting.get(token) != row and (token not in waiting or delay > 50):
                waiting[token] = row
                update(db, traffic)
            # A route cooldown cannot end early. Capacity and budget can change,
            # so continue to recheck those waits without waking during cooldown.
            return max(cooldown, min(delay, 500))
        debit = research_debit.get()
        if debit and (protected or not debit(db, lifetime, now, cost)):
            return Refusal.EXPIRED
        waiting.pop(token, None)
        charges.append([now, cost, protected])
        entry = active[token] = [now+LEASE_MS, protected, route, now, owner]
        if reader is not None:
            import fcntl
            # Publish the lease only after acquiring the lock for this attempt.
            fcntl.flock(reader, fcntl.LOCK_SH | fcntl.LOCK_NB)
            entry.append(reader_stamp(reader, lifetime, token, entry))
        data["total_starts"] += 1
        data["attempts"] += 1
        data["retries"] += int(retry)
        data["wait_ms"] += wait_ms
        update(db, traffic)
        return 0


def unsent(token, owner):
    """Only the still pre-dispatch owner may close a charge without an HTTP outcome."""
    with locked(write=True) as (db, _, _, _, traffic, held, _):
        if held:
            return
        for bucket in ("waiting", "active"):
            entries = traffic.get(bucket, {})
            if token in entries and len(entries[token]) in (5, 6) and entries[token][4] == owner:
                del entries[token]
                update(db, traffic)
                return


def finish(token, status, cooldown_ms=0, size=0, *, owner=None):
    with locked(write=True) as (db, _, _, _, traffic, held, now):
        entry = traffic.get("active", {}).get(token)
        if held or not entry or len(entry) not in (5, 6) or entry[4] != owner:
            return
        del traffic["active"][token]
        route, started = entry[2:4]
        data = traffic["routes"][route]
        advance_window(data, now)
        data["total_outcomes"] += 1
        elapsed = max(0, now-started)
        data["elapsed_ms"] += elapsed
        for key, value in (("bytes_received", size), ("timeouts", status == 0),
                           ("unavailable", status >= 500), ("denied", status in (401,403)),
                           ("slow", elapsed >= 2000)):
            data[key] = data.get(key, 0) + int(value)
        ok = 200 <= status < 300
        data["successes" if ok else "errors"] += 1
        data["limited"] += int(status == 429)
        if status in (0, 429, 502, 503, 504) or elapsed >= 2000:
            if data["retry_at_ms"] and not ok and started >= data["retry_at_ms"]:
                cooldown_ms = max(cooldown_ms, 500)
            # Responses from one in-flight wave are one slowdown signal.
            if started > data.get("reduced_at_ms", -1):
                data.update(previous=data["cap"], cap=max(1, data["cap"]//2), reduced_at_ms=now)
            if elapsed >= 2000:
                data["recover_after_ms"] = now + max(elapsed, WINDOW_MS//4)
            data["healthy"] = 0
            if cooldown_ms:
                data["retry_at_ms"] = max(data["retry_at_ms"], now+cooldown_ms)
        elif ok and started >= data["retry_at_ms"]:
            data["retry_at_ms"] = 0
            data["healthy"] = data.get("healthy", 0)+1
            if data["healthy"] >= 3 and data["cap"] < MAX_CONCURRENT and now >= data.get("recover_after_ms", 0):
                data.update(previous=data["cap"], cap=data["cap"]+1, healthy=0)
        update(db, traffic)
