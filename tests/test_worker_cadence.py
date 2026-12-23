import contextlib
from io import StringIO
import json
from threading import Event
import unittest
from unittest.mock import patch

import psycopg

from polysia import shadow_worker


class RollingPolling(unittest.TestCase):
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

    def test_invalid_scan_is_not_treated_as_transient(self):
        with (patch.object(shadow_worker, "subscriptions", side_effect=psycopg.ProgrammingError("invalid query")),
              patch.object(shadow_worker, "poll_one") as attempt, contextlib.redirect_stdout(StringIO())):
            with self.assertRaises(psycopg.ProgrammingError):
                shadow_worker.run(cycles=1)
        attempt.assert_not_called()
