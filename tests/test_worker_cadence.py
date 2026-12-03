import contextlib
from io import StringIO
from threading import Event
from time import monotonic
import unittest
from unittest.mock import patch

from polysia import shadow_worker


class RollingPolling(unittest.TestCase):
    def test_slow_run_does_not_hold_a_healthy_siblings_next_poll(self):
        rows = [("joint",1,True), ("independent",1,False)]
        release = Event()
        fast_polls = []
        slow_finished = []
        def execute(row):
            if row[2]:
                slow_finished.append(release.wait(2))
            else:
                fast_polls.append(monotonic())
                if len(fast_polls) == 2:
                    release.set()
            return {"run":row[0]}
        with patch.object(shadow_worker, "subscriptions", return_value=rows), \
                patch.object(shadow_worker, "poll_one",side_effect=execute), \
                patch.object(shadow_worker, "CADENCE", .05), contextlib.redirect_stdout(StringIO()):
            shadow_worker.run(cycles=2)
        self.assertEqual(slow_finished, [True])
        self.assertEqual(len(fast_polls), 2)
