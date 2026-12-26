"""Keep Nautilus on a process main thread during concurrent supervised polls."""

from concurrent.futures import ProcessPoolExecutor
from concurrent.futures.process import BrokenProcessPool
from multiprocessing import get_context, Pipe
from queue import Empty, LifoQueue
from threading import current_thread, main_thread, RLock
from contextvars import ContextVar
from contextlib import contextmanager
from functools import cache
from hashlib import sha256
from importlib.metadata import version
import os
import sys
from pathlib import Path
import tomllib
from time import monotonic
from typing import NotRequired, TypedDict

from polysia import foundation, pricing, strategy_terms
from polysia.errors import EngineUnavailable, IncompatibleMatch, MatchCapacity, MatchDeadline, MatchInterrupted


# Immutable image facts. Preview reads the intended rules without importing Nautilus.
@cache
def _contract():
    root = Path(__file__).parent
    dependencies = tomllib.loads((root.parent / "pyproject.toml").read_text())["project"]["dependencies"]
    pins = dict(item.split("==") for item in dependencies if "==" in item)
    try:
        # These immutable owners determine how a pending approval will be interpreted.
        # An unrelated release (for example a Wallets wording change) can still resume.
        owners = ("shadow_match", "shadow_match_worker", "pricing", "shadow_evidence", "public_identity",
                  "strategy_policy", "strategy_terms", "shadow_cycle", "joint_tape", "joint_shadow",
                  "joint_forward", "execution")
        packages = tomllib.loads((root.parent / "uv.lock").read_text(encoding="utf-8"))["package"]
        artifacts = {p["name"]: sorted(w["hash"] for w in p["wheels"]) for p in packages
                     if p["name"] in ("nautilus-trader", "polymarket-client")
                     and p["version"] == pins[p["name"]]}
        sources = {name: sha256((root / f"{name}.py").read_bytes()).hexdigest() for name in owners}
        adapter = (strategy_terms.terms_digest([sources, artifacts])
                   if len(artifacts) == 2 and all(artifacts.values()) else None)
    except (OSError, KeyError, ValueError):
        adapter = None
    return pins["nautilus-trader"], pins["polymarket-client"], adapter


def engine_label():
    return f"NautilusTrader {_contract()[0]}"


def interpretation():
    return (*_contract(), strategy_terms.RULE_VERSION, pricing.BOOK_PLACES, pricing.SIZE_PLACES,
            str(pricing.CENT), str(pricing.FEE_RATE), str(pricing.MICRO), "IOC/cash/net/receipt-ns-v1")


def binding(config):
    # Keep runtime provenance independent of financial state and of the release revision.
    facts = {k: config[k] for k in ("engine", "engine_version", "sdk_version", "book_model",
             "policy", "evidence_model", "fee_model", "priority", "mode", "source") if k in config}
    return strategy_terms.terms_digest([interpretation(), facts])


_guard = RLock()
_failed = False
_worker_failed = False
_qualified = None
_deadline = ContextVar("recording_deadline", default=None)


def available():
    packages = foundation.installed_release()["packages"]
    return (_contract()[2] is not None and not _failed and not _worker_failed
            and sys.modules.get("polysia.shadow_match", True) is not None
            and os.getenv("POLYSIA_MATCHING_DISABLED", "0") == "0"
            and (packages.get("nautilus-trader"), packages.get("polymarket-client")) == _contract()[:2])


def observe_supervisor(failed):
    global _worker_failed, _qualified
    with _guard:
        _worker_failed = failed
        if failed:
            _qualified = None


def retire():
    global _failed, _qualified
    with _guard:
        _failed = True
        _qualified = None


def _qualify():
    from polysia.shadow_match import match_history
    from nautilus_trader import __version__
    if (__version__ != foundation.required_package_version("nautilus-trader")
            or (version("nautilus-trader"), version("polymarket-client")) != _contract()[:2]):
        raise EngineUnavailable("Native version differs from the locked image.")
    return match_history


def runtime():
    return foundation.installed_release().get("source_revision"), interpretation()


def matched_by():
    # The child verifies this same release at startup and the caller fences its reply.
    revision = runtime()[0]
    return {"matched_by": revision} if revision else {}


def initialize_child(expected, lifetime):
    # The spawned child alone retains this pipe end after startup. Its exit
    # signals EOF even if the executor has not noticed the loss yet.
    global _child_lifetime
    _child_lifetime = lifetime
    if runtime() != expected:
        retire()


def capability():
    global _qualified
    with _guard:
        if not available():
            _qualified = None
            raise EngineUnavailable("Matching unavailable. Check the locked image and restart before reconciliation.")
        identity = runtime()
        warm = (_qualified is not None and _qualified[0] == identity
                and getattr(sys.modules.get("polysia.shadow_match"), "match_history", None) is _qualified[1])
        main = current_thread() is main_thread()
        if warm and (_qualified[2] or not main):
            return _qualified[1]
        try:
            matcher = _qualified[1] if warm else _qualify()
            if main:
                from polysia.shadow_match import new_engine
                new_engine().dispose()
            if identity != runtime() or not available():
                raise EngineUnavailable("Matching identity changed during qualification.")
            _qualified = identity, matcher, main
            return matcher
        except (ImportError, AttributeError, OSError, RuntimeError, ValueError) as error:
            retire()
            raise EngineUnavailable("Matching unavailable. Repair the locked image and reconcile.") from error


def compatible(config):
    if (config.get("matching") != binding(config)
            or config.get("engine", engine_label()) != engine_label()
            or config.get("engine_version", _contract()[0]) != _contract()[0]
            or config.get("sdk_version", _contract()[1]) != _contract()[1]):
        raise IncompatibleMatch("Matching terms changed. Reconcile the original run before a new review.")
    return capability()


def recording_deadline(deadline):
    return _deadline.set(deadline)


def remaining():
    deadline = _deadline.get()
    if deadline is None:
        return 30
    left = deadline - monotonic()
    if left <= 0:
        raise MatchDeadline("The recording deadline has passed.")
    return min(30, left)


# At most two public runs are supervised. Independent slots isolate failures and
# can service later rounds even when the polling threads have been replaced.
_slots = LifoQueue(maxsize=2)
for _ in range(_slots.maxsize):
    _slots.put(None)
# A local research replay must not take either of the supervised reader slots.
_research = LifoQueue(maxsize=1)
_research.put(None)
# Shared Replay retains its separate one-process limit.
_replay = LifoQueue(maxsize=1)
_replay.put(None)


_lease = ContextVar("matching_slot", default=None)


@contextmanager
def poll_slot(*, research=False):
    """Lazily pin the first admitted child across the commit and dispatch."""
    slots = _research if research else _slots
    local = LifoQueue(maxsize=1)
    with _lease.set((slots, local)):
        try:
            if research:
                capability()
                if current_thread() is not main_thread() or _deadline.get() is not None:
                    with process(slots):
                        pass
            yield
        finally:
            if not local.empty():
                slots.put_nowait(local.get_nowait())


def _probe():
    capability()
    return runtime()


def prepare(config):
    """Cold admission qualifies the matching process. Warm decisions use its local receipt."""
    compatible(config)
    if current_thread() is main_thread() and _deadline.get() is None:
        return
    if config.get("mode") == "joint_shadow_replay":
        slots = _replay
    elif "research" in config or config.get("mode") == "live":
        slots = _research
    else:
        slots = _slots
    with process(slots):
        pass
    compatible(config)


def shutdown():
    for slots in (_replay, _research, _slots):
        idle = []
        while True:
            try:
                idle.append(slots.get_nowait())
            except Empty:
                break
        for pool in idle:
            if pool:
                pool.kill_workers()
            slots.put_nowait(None)



class Order(TypedDict):
    id: str
    asset: str
    side: str
    size: str
    limit: str
    book: dict
    book_model: str
    result: NotRequired[dict]


def project(history) -> list[Order]:
    """Only independent orders have outer approval fields. Shared already supplies this form."""
    orders = []
    for index, row in enumerate(history):
        order = Order(id=row["id"], asset=row["asset"], side=row["side"], size=row["size"],
                      limit=row["limit"], book=row["book"], book_model=row["book_model"])
        if index < len(history) - 1:
            if row.get("result") is None:
                raise ValueError("Missing historical match result")
            order["result"] = row["result"]
        elif "result" in row:
            raise ValueError("Expected one pending order")
        orders.append(order)
    return orders


def calculate(history, budget, **options):
    if current_thread() is not main_thread():
        # A concurrent local Replay can call the ledger directly, without the
        # HTTP step owner. Keep its transaction here and use the same Replay slot.
        if options:
            raise MatchInterrupted("Use the isolated final admission path.")
        return _match(history, budget, None, _replay)
    try:
        return capability()(history, budget, **options)
    except EngineUnavailable:
        retire()
        raise


# Installed by the instrumented process composition. The matcher imports no diagnostic SDK.
observe_match = None


def _timed_calculation(history, budget):
    started = monotonic()
    value = calculate(history, budget)
    return value, started, monotonic()


def match(history, budget, *, research=False):
    slots = _research if research else _slots
    if observe_match is None:
        return _match(history, budget, None, slots)
    with observe_match("worker", "shadow_match") as sample:
        return _match(history, budget, sample, slots)


class _Admission:
    """Only the normalized order crosses back. The peer stays in the caller."""

    def __init__(self, channel, fee_schedule):
        self.channel = channel
        self.fee_schedule = fee_schedule
        self.refusal = False

    def authorize(self, intent, client_id, size, price):
        self.channel.send((intent, client_id, size, price))
        if not self.channel.poll(30):
            raise TimeoutError("Final admission interrupted")
        approved = self.channel.recv() is True
        self.refusal = not approved
        return approved


def _isolated(history, budget, channel, fee_schedule):
    with channel:
        return calculate(history, budget, final=_Admission(channel, fee_schedule))


def _admit(pool, history, budget, final):
    # A threaded request cannot safely construct native objects. Use the existing
    # local simulation slot, with one synchronous admission and no replay of a grant.
    end = monotonic() + 30
    caller, child = Pipe()
    with caller, child:
        future = pool.submit(_isolated, history, budget, child, final.fee_schedule)
        while not future.done():
            if monotonic() >= end:
                raise TimeoutError("Isolated simulation interrupted")
            if caller.poll(0.01):
                approved = final.authorize(*caller.recv())
                caller.send(approved)
                break
        result = future.result(timeout=max(0, end - monotonic()))
        if result is not None and not final.accepted:
            raise MatchInterrupted("Missing final admission. Reconcile the original reservation.")
        return result


def exercise(history, budget, *, final):
    if current_thread() is main_thread():
        return calculate(history, budget, final=final)
    return _match(history, budget, None, _research, final=final)


def _match(history, budget, sample, slots, *, final=None):
    if not available():
        raise EngineUnavailable("Matching unavailable. Repair the locked image and reconcile.")
    remaining()
    if current_thread() is main_thread() and _deadline.get() is None:
        if sample is None:
            return calculate(history, budget)
        value, started, ended = _timed_calculation(history, budget)
        sample.matcher_time(0, ended - started, 0)
        return value
    with process(slots, sample, probe=False) as pool:
        if "reserve" in history[-1]:
            history = project(history)
        dispatch = monotonic()
        remaining()
        if final is None:
            task = calculate if sample is None else _timed_calculation
            future = pool.submit(task, history, budget)
            value = future.result(timeout=remaining())
        else:
            value = _admit(pool, history, budget, final)
        if sample is not None:
            value, started, ended = value
            sample.matcher_time(started - dispatch, ended - started, monotonic() - ended)
        return value


@contextmanager
def process(slots, sample=None, *, probe=True):
    lease = _lease.get()
    destination = lease[1] if lease and lease[0] is slots else slots
    try:
        pool = (slots if destination.empty() else destination).get_nowait()
    except Empty as error:
        if sample is not None:
            sample.result("capacity")
        raise MatchCapacity("No matching slot available. Check the original reservation.") from error
    sender = None
    try:
        identity = runtime()
        if not available():
            raise EngineUnavailable("Matching unavailable. Check the locked image.")
        if pool is not None and pool.identity != identity:
            pool.kill_workers()
            pool = None
        if pool is None:
            receiver, sender = Pipe(duplex=False)
            pool = ProcessPoolExecutor(max_workers=1, mp_context=get_context("spawn"),
                                       initializer=initialize_child, initargs=(identity, sender))
            pool.identity = identity
            pool.exited = receiver.poll
            if probe:
                remaining()
                if pool.submit(_probe).result(timeout=remaining()) != identity or identity != runtime() or not available():
                    raise EngineUnavailable("Matching identity changed during child qualification.")
                sender.close()
                sender = None
        if pool.exited():
            raise EngineUnavailable("Matching process exited. Restart and reconcile before continuing.")
        yield pool
        if sender is not None:
            # A direct calculation qualified the child as part of its first job.
            sender.close()
            sender = None
        if identity != runtime() or not available():
            raise EngineUnavailable("Matching runtime changed. Reconcile the reservation.")
    except IncompatibleMatch:
        raise
    except (BrokenProcessPool, TimeoutError, OSError, EOFError, EngineUnavailable, MatchCapacity) as error:
        if isinstance(error, (BrokenProcessPool, EngineUnavailable)):
            retire()
        if pool is not None:
            pool.kill_workers()
            pool = None
        if isinstance(error, (EngineUnavailable, MatchCapacity)):
            raise
        if isinstance(error, TimeoutError) and _deadline.get() is not None:
            remaining()
        raise MatchInterrupted("Shadow matching interrupted. Reconcile the saved reservation.") from error
    finally:
        if sender is not None:
            sender.close()
            if pool is not None:
                pool.kill_workers()
                pool = None
        destination.put_nowait(pool)
