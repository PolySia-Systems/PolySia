"""A same-file omission, exclusion or rename must reach independent review."""

import unittest

from tests.coverage_changes import browser_cases, changes


class CoverageChanges(unittest.TestCase):
    def test_selection_changes(self):
        def receipt(name=None, tags=()):
            specs = [{"file":"one.spec.js", "title":title, "tags":list(tags) if title == name else [],
                      "tests":[{"projectId":""}]} for title in ("kept", name) if title]
            return dict(browser_cases([{"title":"one", "specs":specs}]))

        before = receipt("old")
        old = ("one.spec.js", "one", "old", "")
        new = ("one.spec.js", "one", "new", "")
        self.assertEqual(list(changes(before, receipt())), [(old, (), None)])
        self.assertEqual(list(changes(before, receipt("old", ["public-provider"]))),
                         [(old, (), ("public-provider",))])
        self.assertEqual(list(changes(before, receipt("new"))), [(new, None, ()), (old, (), None)])
        self.assertEqual(list(changes(before, receipt("old"))), [])
