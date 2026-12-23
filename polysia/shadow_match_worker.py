"""Keep Nautilus on a process main thread during concurrent supervised polls."""

from concurrent.futures import ProcessPoolExecutor
from concurrent.futures.process import BrokenProcessPool
from multiprocessing import get_context
from queue import Empty, LifoQueue
from threading import current_thread, main_thread
from time import monotonic


# At most two public runs are supervised. Independent slots isolate failures and
# can service later rounds even when the polling threads have been replaced.
_slots = LifoQueue(maxsize=2)
for _ in range(_slots.maxsize):
    _slots.put(None)
# A local research replay must not take either of the supervised reader slots.
_research = LifoQueue(maxsize=1)
_research.put(None)


def _calculate(history, budget):
    from polysia.shadow_match import match_history
    return match_history(history, budget)


# Installed by the instrumented process composition. The matcher imports no diagnostic SDK.
observe_match = None


def _timed_calculation(history, budget):
    started = monotonic()
    value = _calculate(history, budget)
    return value, started, monotonic()


def match(history, budget, *, research=False):
    slots = _research if research else _slots
    if observe_match is None:
        return _match(history, budget, None, slots)
    with observe_match("worker", "shadow_match") as sample:
        return _match(history, budget, sample, slots)


def _match(history, budget, sample, slots):
    if current_thread() is main_thread():
        if sample is None:
            return _calculate(history, budget)
        value, started, ended = _timed_calculation(history, budget)
        sample.matcher_time(0, ended - started, 0)
        return value
    try:
        pool = slots.get_nowait()
    except Empty as error:
        if sample is not None:
            sample.result("capacity")
        raise RuntimeError("No matching slot available. The reservation remains pending.") from error
    try:
        dispatch = monotonic()
        if pool is None:
            pool = ProcessPoolExecutor(max_workers=1, mp_context=get_context("spawn"))
        if sample is None:
            return pool.submit(_calculate, history, budget).result(timeout=30)
        value, started, ended = pool.submit(_timed_calculation, history, budget).result(timeout=30)
        sample.matcher_time(started - dispatch, ended - started, monotonic() - ended)
        return value
    except (BrokenProcessPool, TimeoutError, OSError) as error:
        if pool is not None:
            pool.kill_workers()
            pool = None
        raise RuntimeError("Shadow matching interrupted. Reconcile the saved reservation.") from error
    finally:
        slots.put_nowait(pool)
