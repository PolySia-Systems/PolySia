"""A same-file omission, exclusion or rename must reach independent review."""

import unittest

from tests.coverage_changes import browser_cases, changes, python_declarations


class CoverageChanges(unittest.TestCase):
    def test_python_review_exposes_weaker_bodies_and_alternatives(self):
        original = "class A:\n def test_limit(self): self.assertEqual(value, 2)\n"
        before = python_declarations(original)
        self.assertEqual(list(before), ["A.test_limit"])
        for variant in ("class A: pass", original.replace("test_limit", "test_amount"),
                        original.replace("self.assertEqual(value, 2)", "pass")):
            self.assertTrue(list(changes(before, python_declarations(variant))))
        self.assertEqual(len(python_declarations(original * 2)["A.test_limit"]), 2)
        fallback = original.replace("test_limit", "runTest")
        self.assertIn("A.runTest", python_declarations(fallback))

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
