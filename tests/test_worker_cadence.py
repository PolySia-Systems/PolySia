import contextlib
from io import StringIO
import json
from threading import Event
import unittest
from unittest.mock import Mock, patch

import psycopg

from polysia import shadow_worker


class RollingPolling(unittest.TestCase):
    def test_source_checkout_does_not_invent_a_producing_release(self):
        from polysia import shadow_match_worker as worker
        with patch.object(worker, "runtime", return_value=(None, worker.interpretation())):
            self.assertEqual(worker.matched_by(), {})
        with patch.object(worker, "runtime", return_value=("a" * 40, worker.interpretation())):
            self.assertEqual(worker.matched_by(), {"matched_by": "a" * 40})

    def test_one_process_qualification_and_invalidation(self):
        from concurrent.futures import ThreadPoolExecutor
        from polysia import shadow_match_worker as worker, pricing
        from polysia.errors import EngineUnavailable

        with (patch.object(worker, "_qualified", None), patch.object(worker, "_failed", False),
              patch.object(worker, "_qualify", wraps=worker._qualify) as qualify):
            with ThreadPoolExecutor(4) as threads:
                matchers = list(threads.map(lambda _: worker.capability(), range(16)))
            self.assertEqual(len(set(matchers)), 1)
            self.assertEqual(qualify.call_count, 1)
            with patch.object(pricing, "BOOK_PLACES", 3):
                worker.capability()
                self.assertEqual(qualify.call_count, 2)
            worker.capability()
            self.assertEqual(qualify.call_count, 3)
            worker.retire()
            for _ in range(3):
                with self.assertRaises(EngineUnavailable):
                    worker.capability()
            self.assertEqual(qualify.call_count, 3)

    def test_unavailable_child_prevents_approval_and_is_not_restarted_per_poll(self):
        from concurrent.futures import ThreadPoolExecutor
        from queue import LifoQueue
        from polysia import shadow_match_worker as worker
        from polysia.errors import EngineUnavailable

        cfg = {"mode": "shadow", "source": "public"}
        cfg["matching"] = worker.binding(cfg)
        slots = LifoQueue(1)
        slots.put(None)
        with (patch.object(worker, "_slots", slots), patch.object(worker, "_failed", False),
              patch.object(worker, "ProcessPoolExecutor") as pool, ThreadPoolExecutor(1) as thread):
            pool.return_value.submit.return_value.result.side_effect = EngineUnavailable("child initialization")
            for _ in range(3):
                with self.assertRaises(EngineUnavailable):
                    thread.submit(worker.prepare, cfg).result()
            pool.assert_called_once()
            pool.return_value.kill_workers.assert_called_once()
            self.assertIsNone(slots.get_nowait())

    def test_idle_child_exit_invalidates_admission_before_another_submission(self):
        from concurrent.futures import ThreadPoolExecutor
        from multiprocessing import active_children
        from multiprocessing.connection import wait
        from queue import LifoQueue
        from polysia import shadow_match_worker as worker
        from polysia.errors import EngineUnavailable

        cfg = {"mode": "shadow", "source": "public"}
        cfg["matching"] = worker.binding(cfg)
        slots = LifoQueue(1)
        slots.put(None)
        sent = []
        submit = worker.ProcessPoolExecutor.submit

        def record(pool, fn, *args, **kwargs):
            sent.append(fn)
            return submit(pool, fn, *args, **kwargs)

        def prepare():
            with worker.poll_slot():
                worker.prepare(cfg)
                worker.prepare(cfg)

        with (patch.object(worker, "_slots", slots), patch.object(worker.ProcessPoolExecutor, "submit", record),
              ThreadPoolExecutor(1) as thread):
            before = set(active_children())
            with patch.object(worker, "_failed", False):
                thread.submit(prepare).result()
                child, = set(active_children()) - before
                self.assertEqual(sent, [worker._probe])
                # The executor owns join. Wait for the OS exit signal without
                # racing its manager thread to reap the same child.
                child.kill()
                self.assertEqual(wait([child.sentinel], 5), [child.sentinel])
                for _ in range(2):
                    with self.assertRaises(EngineUnavailable):
                        thread.submit(prepare).result()
                self.assertEqual(sent, [worker._probe])
                self.assertFalse(worker.available())
            # Simulate the clean parent after operator recovery.
            thread.submit(prepare).result()
            replacement = slots.get_nowait()
            self.addCleanup(replacement.shutdown)
            self.assertEqual(sent, [worker._probe, worker._probe])
            self.assertFalse(replacement.exited())

    def test_competing_poll_cannot_take_the_admitted_process(self):
        from concurrent.futures import ThreadPoolExecutor
        from queue import LifoQueue
        from unittest.mock import Mock
        from polysia import shadow_match_worker as worker

        cfg = {"mode": "shadow", "source": "public"}
        cfg["matching"] = worker.binding(cfg)
        slots = LifoQueue(2)
        slots.put(None)
        warm = Mock(identity=worker.runtime())
        warm.exited.return_value = False
        warm.submit.return_value.result.return_value = {"matched": True}
        slots.put(warm)
        admitted, competing, done = Event(), Event(), Event()

        def poll(run, generation):
            if run == "first":
                worker.prepare(cfg)
                admitted.set()
                self.assertTrue(competing.wait(5))
                try:
                    return worker.match([{"id": run}], "20")
                finally:
                    done.set()
            with worker.process(slots):
                competing.set()
                self.assertTrue(done.wait(5))
            return {}

        reader = Mock()
        reader.poll.return_value = False
        with (patch.object(worker, "Pipe", return_value=(reader, Mock())),
              patch.object(worker, "_slots", slots), patch.object(shadow_worker, "poll", poll),
              patch.object(worker, "ProcessPoolExecutor") as cold, ThreadPoolExecutor(2) as threads):
            def receive(fn, *args):
                task = Mock()
                task.result.return_value = worker.runtime() if fn is worker._probe else {"matched": False}
                return task
            cold.return_value.submit.side_effect = receive
            first = threads.submit(shadow_worker.poll_one, ("first", 1, False))
            self.assertTrue(admitted.wait(5))
            second = threads.submit(shadow_worker.poll_one, ("second", 1, False))
            self.assertEqual(first.result(), {"run": "first", "matched": True})
            self.assertEqual(second.result(), {"run": "second"})
            self.assertEqual(slots.qsize(), 2)
            warm.submit.assert_called_once_with(worker.calculate, [{"id": "first"}], "20")
            cold.return_value.submit.assert_called_once_with(worker._probe)

    def test_independent_worker_arguments_and_empty_slot(self):
        from concurrent.futures import ThreadPoolExecutor
        from queue import LifoQueue
        from unittest.mock import Mock
        from polysia import shadow_match_worker as worker
        from polysia.errors import MatchCapacity

        history = [dict(id=str(n), side="BUY", asset="A", size="1", limit="0.4",
                        book=dict(received_ms=100), reserve="1", condition="C", received_ms=101,
                        source_id=str(n), source_entry_ms=90, outcome_index=0, book_model="L1_MBP")
                   for n in range(2)]
        with self.assertRaisesRegex(ValueError, "historical"):
            worker.project(history)
        history[0]["result"] = dict(fills=[], events=["OrderCanceled"], status="CANCELED")
        for research in (False, True):
            slots = LifoQueue(maxsize=1)
            with (patch.object(worker, "_research" if research else "_slots", slots),
                  patch.object(worker, "project", wraps=worker.project) as project, ThreadPoolExecutor(1) as thread):
                with self.assertRaises(MatchCapacity):
                    thread.submit(worker.match, history, "20", research=research).result()
                project.assert_not_called()
                pool = Mock(identity=worker.runtime())
                pool.exited.return_value = False
                slots.put(pool)
                for sample in (None, Mock()):
                    result = object()
                    pool.submit.return_value.result.return_value = (result, 1, 2) if sample else result
                    actual = thread.submit(worker._match, history, "20", sample, slots).result()
                    self.assertIs(actual, result)
                    _, sent, amount = pool.submit.call_args.args
                    self.assertEqual(amount, "20")
                    self.assertEqual(set(sent[1]), {"id","side","asset","size","limit","book","book_model"})
                    self.assertEqual(set(sent[0]), set(sent[1]) | {"result"})
                    self.assertIs(sent[0]["result"], history[0]["result"])
                    self.assertIs(sent[1]["book"], history[1]["book"])
                    self.assertEqual([row["id"] for row in sent], ["0", "1"])
                self.assertEqual(project.call_count, 2)

    def test_poll_links_only_bounded_failures_and_propagates_invariants(self):
        with patch.object(shadow_worker, "poll", side_effect=[
            RuntimeError("private upstream detail"), {"ok": True}, AssertionError("invalid state")
        ]):
            failed = shadow_worker.poll_one(("first", 1, False))
            self.assertRegex(failed["reference"], r"^[0-9a-f]{32}$")
            self.assertEqual(failed["error"], "RuntimeError")
            self.assertNotIn("private", json.dumps(failed))
            self.assertEqual(shadow_worker.poll_one(("second", 1, False)), {"ok": True, "run": "second"})
            with self.assertRaisesRegex(AssertionError, "invalid state"):
                shadow_worker.poll_one(("broken", 1, False))

    def test_idle_scan_reports_no_work(self):
        with (patch.object(shadow_worker, "subscriptions", return_value=[]),
              patch.object(shadow_worker, "poll_one") as attempt, contextlib.redirect_stdout(StringIO()) as output):
            shadow_worker.run(1)
        self.assertEqual(json.loads(output.getvalue()), {"subscriptions": 0, "in_flight": 0, "polls": []})
        attempt.assert_not_called()

    def test_scheduled_round_rechecks_an_early_admission_at_most_once(self):
        row = ("run", 7, False)
        early = {"run": row[0], "deferred": "poll cadence", "retry_after_ms": 3}
        with patch.object(shadow_worker, "subscriptions", return_value=[row]), \
                patch.object(shadow_worker, "poll_one", return_value=early) as attempt, \
                patch.object(shadow_worker, "sleep") as wait, contextlib.redirect_stdout(StringIO()):
            shadow_worker.run(cycles=1)
        wait.assert_called_once_with(.003)
        self.assertEqual([call.args for call in attempt.call_args_list], [(row,), (row,)])

    def test_later_round_owns_a_deadline_beyond_this_tick(self):
        row = ("run", 7, True)
        early = {"run": row[0], "deferred": "poll cadence", "retry_after_ms": 10_001}
        with patch.object(shadow_worker, "subscriptions", return_value=[row]), \
                patch.object(shadow_worker, "poll_one", return_value=early) as attempt, \
                patch.object(shadow_worker, "sleep") as wait, contextlib.redirect_stdout(StringIO()):
            shadow_worker.run(cycles=1)
        wait.assert_not_called()
        attempt.assert_called_once_with(row)

    def test_slow_run_does_not_hold_a_healthy_siblings_next_poll(self):
        rows = [("joint",1,True), ("independent",1,False)]
        slow_started, release = Event(), Event()
        fast_polls = []
        slow_finished = []

        def execute(row):
            if row[2]:
                slow_started.set()
                slow_finished.append(release.wait(2))
            else:
                fast_polls.append(slow_started.is_set())
                if len(fast_polls) == 2 and fast_polls[-1]:
                    release.set()
            return {"run":row[0]}
        with patch.object(shadow_worker, "subscriptions", return_value=rows), \
                patch.object(shadow_worker, "poll_one",side_effect=execute), \
                patch.object(shadow_worker, "CADENCE", .05), contextlib.redirect_stdout(StringIO()):
            shadow_worker.run(cycles=2)
        self.assertEqual(slow_finished, [True])
        self.assertEqual(len(fast_polls), 2)
        self.assertTrue(fast_polls[1], "Second healthy poll must overlap the slow poll")

    def test_database_outage_does_not_exhaust_worker_restarts(self):
        row = ("run", 9, True)
        scans = [psycopg.OperationalError("temporary outage") for _ in range(4)] + [[row]]
        with (patch.object(shadow_worker, "subscriptions", side_effect=scans) as scan,
              patch.object(shadow_worker, "poll_one", return_value={"run": row[0]}) as attempt,
              patch.object(shadow_worker, "sleep") as wait, contextlib.redirect_stdout(StringIO()) as output):
            shadow_worker.run(cycles=5)
        records = [json.loads(line) for line in output.getvalue().splitlines()]
        self.assertEqual(records[:4], [{"deferred": "database unavailable", "polls": []}] * 4)
        self.assertEqual(records[4]["subscriptions"], 1)
        self.assertEqual(scan.call_count, 5)
        self.assertEqual(wait.call_count, 4)
        attempt.assert_called_once_with(row)

    def test_scan_distinguishes_quiet_from_incomplete_and_previous_subscription(self):
        from pathlib import Path
        row = ("one",1,False)
        successes = {}
        with patch.object(Path,"write_text") as output,patch("os.replace"):
            def progress(rows,results,now):
                shadow_worker.publish_progress(rows,results,successes,now)
                return int(output.call_args.args[0])
            self.assertEqual(progress([],[],100),100)
            self.assertEqual(progress([row],[(row,dict(error="failure"))],110),0)
            self.assertEqual(progress([row],[(row,dict(observed=0))],120),120)
            self.assertEqual(progress([row],[(row,dict(observed=2,clipped=True))],130),120)
            self.assertEqual(progress([("one",2,False)],[(row,dict(observed=1))],140),0)

    def test_supervision_never_writes_to_a_full_stdout(self):
        stopping = Mock()
        stopping.is_set.side_effect = [False, False, True]
        with (patch.object(shadow_worker, "subscriptions", side_effect=[psycopg.OperationalError(), []]),
              patch.object(shadow_worker.shadow_match_worker, "available", return_value=True),
              patch.object(shadow_worker,"print",create=True,side_effect=BlockingIOError()) as output):
            shadow_worker.run(stopping=stopping)
        output.assert_not_called()
        self.assertEqual(stopping.wait.call_count, 2)

    def test_invalid_scan_is_not_treated_as_transient(self):
        with (patch.object(shadow_worker, "subscriptions", side_effect=psycopg.ProgrammingError("invalid query")),
              patch.object(shadow_worker, "poll_one") as attempt, contextlib.redirect_stdout(StringIO())):
            with self.assertRaises(psycopg.ProgrammingError):
                shadow_worker.run(cycles=1)
        attempt.assert_not_called()
