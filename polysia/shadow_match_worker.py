"""Keep Nautilus on a process main thread during concurrent supervised polls."""

from concurrent.futures import ProcessPoolExecutor
from concurrent.futures.process import BrokenProcessPool
from multiprocessing import get_context
from queue import Empty, LifoQueue
from threading import current_thread, main_thread


# At most two public runs are supervised. Independent slots isolate failures and
# can service later rounds even when the polling threads have been replaced.
_slots = LifoQueue(maxsize=2)
for _ in range(_slots.maxsize):
    _slots.put(None)


def _calculate(history, budget):
    from polysia.shadow_match import match_history
    return match_history(history, budget)


def match(history, budget):
    if current_thread() is main_thread():
        return _calculate(history, budget)
    try:
        pool = _slots.get_nowait()
    except Empty as error:
        raise RuntimeError("Both Shadow matchers are busy. The reservation remains pending.") from error
    try:
        if pool is None:
            pool = ProcessPoolExecutor(max_workers=1, mp_context=get_context("spawn"))
        return pool.submit(_calculate, history, budget).result(timeout=30)
    except (BrokenProcessPool, TimeoutError, OSError) as error:
        if pool is not None:
            pool.kill_workers()
            pool = None
        raise RuntimeError("Shadow matching interrupted. Reconcile the saved reservation.") from error
    finally:
        _slots.put_nowait(pool)
