"""Local diagnostics may narrow work but never grant installed authority."""

import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from tools import check


class FocusedFeedback(unittest.TestCase):
    def test_consumers_follow_real_imports_and_configuration_broadens(self):
        commands, consumers, pending = check.select({"polysia/pricing.py"})
        self.assertIn("polysia/shadow_cycle.py", consumers)
        self.assertIn("tests/test_strategy_policy.py", consumers)
        self.assertIn("installed Python fixtures", pending)
        self.assertTrue(any("test_strategy_policy.py" in c for c in commands))
        self.assertFalse(any("tools/tests" in c or "test_shadow_cycle.py" in c for c in commands))
        commands, _, pending = check.select({"contracts/polysia.openapi.json", "new/unknown"})
        self.assertTrue(any("verify-contracts" in c for c in commands))
        self.assertTrue(any("tests/host/required-host.js" in c for c in commands))
        self.assertIn("unknown, shared or removed input", pending)

    def test_unfinished_group_precedes_others_and_input_drift_is_incomplete(self):
        first = ("root", *check.PYTHON, "tests", "test_a.py")
        second = ("root", *check.PYTHON, "tests", "test_b.py")
        tree = ("head", "base", {"tests/test_a.py"}, {"README.md"}, b"tree")
        changed = (*tree[:-1], b"new")
        with tempfile.TemporaryDirectory() as d, patch.dict(os.environ, {}, clear=True), \
                patch.object(check, "git", return_value=os.fsencode(d)), \
                patch.object(check, "snapshot", side_effect=[tree, tree, changed, tree, tree]), \
                patch.object(check, "select", return_value=([first, second], set(), set())), \
                patch.object(check.subprocess, "run") as run:
            run.side_effect = [type("Result", (), {"returncode": code}) for code in (0, 9, 0, 0, 0, 0)]
            self.assertEqual(check.check(False), 9)
            with self.assertRaisesRegex(ValueError, "changed"):
                check.check(False)
            self.assertEqual(run.call_args_list[2].args[0], list(second[1:]))
            self.assertEqual(check.check(False), 0)
            self.assertEqual(run.call_count, 6)
            self.assertFalse(list(Path(d).iterdir()))
        with patch.dict(os.environ, {"POLYSIA_TEST_URL": "https://example.invalid"}):
            with self.assertRaisesRegex(ValueError, "local shell"):
                check.check(False)
