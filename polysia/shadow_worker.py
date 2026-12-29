"""Supervise explicitly subscribed public Shadow runs with bounded independent polls."""

from concurrent.futures import ThreadPoolExecutor
import json
import signal
from threading import Event
from polysia.public_sdk import worker_connections
from time import monotonic, sleep

import psycopg

from polysia.foundation import MaintenanceActive, connect
from polysia import diagnostics, joint_forward, shadow_match_worker
from polysia.shadow_public import poll
from polysia.errors import EngineUnavailable, MatchConflict, MatchInterrupted
from polysia.operating import POLL_INTERVAL_MS, READER_LIMIT, ObsoletePoll


CADENCE = POLL_INTERVAL_MS / 1000


def poll_one(row):
    run_id, generation, shared = row
    with diagnostics.operation("worker", "shadow_poll") as sample:
        try:
            with shadow_match_worker.poll_slot():
                result = joint_forward.poll(run_id, generation) if shared else poll(run_id, generation=generation)
        except ObsoletePoll:
            result = dict(deferred="subscription or worker ownership changed")
        except (EngineUnavailable, MatchConflict, MatchInterrupted) as exc:
            result = dict(error=type(exc).__name__, next_action="inspect the locked engine and reconcile pending work")
        except (RuntimeError, ValueError, psycopg.Error) as exc:
            # Keep independent runs eligible. A failed operation retains its durable commitments.
            result = dict(error=type(exc).__name__, next_action="inspect run status, gap and pending intent")
        if result.get("deferred"):
            sample.result("deferred")
        elif result.get("error"):
            sample.result("failed")
            result["reference"] = sample.reference
        return dict(run=str(run_id), **result)


def scheduled_poll(row, deadline, stopping=None):
    result = poll_one(row)
    if result.get("deferred") == "poll cadence":
        delay = result["retry_after_ms"] / 1000
        if 0 < delay < deadline - monotonic():
            # The first attempt has released its locks. Recheck the same generation at admission.
            if stopping is None:
                sleep(delay)
            elif stopping.wait(delay):
                return result
            result = poll_one(row)
    return result


def subscriptions():
    with connect() as db:
        return db.execute("SELECT id,(state->>'generation')::integer,false FROM shadow_runs "
                          "WHERE state->>'supervised'='true' UNION ALL "
                          "SELECT id,(state->>'generation')::integer,true FROM shadow_shared_accounts "
                          "WHERE config->>'mode'='joint_shadow_forward' AND state->>'supervised'='true' "
                          "AND state->>'restore_hold'='false' ORDER BY id LIMIT %s", (READER_LIMIT,)).fetchall()


def serve(cycles, enable_monitoring, *, discretionary=None):
    stopping = Event()
    previous = signal.signal(signal.SIGTERM, lambda *_: stopping.set())
    try:
        # App startup owns schema initialization. Never scan an uninitialized database.
        from polysia.foundation import status
        while not status().get("core_ready"):
            if stopping.wait(2):
                return
        providers = enable_monitoring("polysia-shadow-worker")
        try:
            from polysia.execution_worker import supervision
            with supervision(stopping):
                return run(cycles, stopping=stopping, discretionary=discretionary)
        finally:
            diagnostics.flush_before_exit(providers or ())
    finally:
        signal.signal(signal.SIGTERM, previous)


def publish_progress(rows, completed, successes, now):
    """Only retain the last successful observation of each current subscription."""
    from pathlib import Path
    from os import replace
    path = Path("/dev/shm/polysia-scan")
    current = {str(key):generation for key,generation,_ in rows}
    for key in list(successes):
        if successes[key][0] != current.get(key):
            del successes[key]
    for row,result in completed:
        key,generation,_ = row
        if (current.get(str(key)) == generation and "observed" in result and not
                any(result.get(field) for field in ("error","deferred","issues","clipped"))):
            successes[str(key)] = generation,now
    # Bounded container tmpfs only. No account identifiers leave this process.
    stamp = min((successes.get(key,(None,0))[1] for key in current),default=now)
    try:
        temporary = path.with_suffix(".next")
        temporary.write_text(str(int(stamp)),encoding="ascii")
        replace(temporary,path)
    except OSError:
        pass


def run(cycles=1, *, stopping=None, discretionary=None):
    if not 1 <= cycles <= 24:
        raise ValueError("Choose between one and 24 worker cycles")
    def log(result):
        # Continuous supervision already emits bounded diagnostics. A blocked
        # stdout must never delay the next scan or the shutdown path.
        if stopping is None:
            print(json.dumps(result, sort_keys=True), flush=True)

    def observe_research(future):
        try:
            result = future.result()
        except Exception:
            # A discretionary failure cannot terminate supervision or expose
            # provider content. The durable lease owns any subsequent recovery.
            result = "interrupted"
        if result in ("interrupted","deferred"):
            log(dict(research=result))

    active, scheduled, successes = {}, {}, {}
    from contextlib import ExitStack
    from threading import Lock
    guard = Lock()

    def initialize():
        with guard:
            resources.enter_context(worker_connections())

    research = None
    outage = None
    with ExitStack() as resources, ThreadPoolExecutor(max_workers=READER_LIMIT+int(discretionary is not None), initializer=initialize) as pool:
        while (cycles > 0 if stopping is None else not stopping.is_set()):
            started = monotonic()
            finished = [(scheduled.pop(key),active.pop(key).result()) for key in list(active) if active[key].done()]
            completed = [result for _,result in finished]
            try:
                with diagnostics.operation("worker", "subscription_scan") as scan:
                    try:
                        rows = subscriptions()
                        if stopping is not None and not shadow_match_worker.available():
                            from polysia.foundation import database, MATCHING_OUTAGE
                            if outage is None or outage.closed:
                                outage = resources.enter_context(database())
                                outage.autocommit = True
                                outage.execute("SELECT pg_advisory_lock_shared(%s)", (MATCHING_OUTAGE,))
                    except MaintenanceActive:
                        scan.result("deferred")
                        raise
                    except psycopg.Error:
                        scan.result("database_unavailable")
                        raise
                    if not rows:
                        scan.result("idle")
                if stopping is not None:
                    publish_progress(rows,finished,successes,started)
                for row in rows:
                    if stopping is not None and stopping.is_set():
                        break
                    if len(active) < READER_LIMIT and row[0] not in active:
                        scheduled[row[0]] = row
                        active[row[0]] = pool.submit(scheduled_poll, row, started + CADENCE, stopping)
                if discretionary is not None and (research is None or research.done()):
                    if research is not None:
                        observe_research(research)
                    if stopping is None or not stopping.is_set():
                        research = pool.submit(discretionary)
                log(dict(subscriptions=len(rows), in_flight=len(active), polls=completed))
            except MaintenanceActive:
                log(dict(deferred="workspace update in progress", polls=completed))
            except psycopg.OperationalError:
                # The read-only scan failed. Do not schedule from stale subscriptions.
                # The next cadence opens a fresh connection and rechecks durable ownership.
                log(dict(deferred="database unavailable", polls=completed))
            cycles -= 1
            delay = max(0, CADENCE - (monotonic() - started))
            if stopping is not None:
                stopping.wait(delay)
            elif cycles > 0:
                sleep(delay)
        if active:
            log(dict(polls=[future.result() for future in active.values()]))
        if research is not None:
            observe_research(research)
