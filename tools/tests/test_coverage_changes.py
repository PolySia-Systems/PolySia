"""A same-file omission, exclusion or rename must reach independent review."""

from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from tests.coverage_changes import changes, host_cases, python_declarations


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

    def test_host_inventory_preserves_move_and_reports_omissions(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            legacy = root / "tests/browser/verify-target.test.js"
            legacy.parent.mkdir(parents=True)
            legacy.write_text('test("kept", {plan:1}, fn); test("original", {plan:2}, fn);',
                              encoding="utf-8")
            before = host_cases(root)
            kept = ("tests/host/verify-target.test.js", "kept")
            original = ("tests/host/verify-target.test.js", "original")
            renamed = ("tests/host/verify-target.test.js", "renamed")
            self.assertEqual(before, {kept: 1, original: 2})
            current = root / kept[0]
            current.parent.mkdir()
            legacy.rename(current)
            self.assertEqual(list(changes(before, host_cases(root))), [])
            current.write_text('test("kept", {plan:1}, fn);', encoding="utf-8")
            self.assertEqual(list(changes(before, host_cases(root))), [(original, 2, None)])
            current.write_text('test("kept", {plan:1}, fn); test("renamed", {plan:2}, fn);',
                               encoding="utf-8")
            self.assertEqual(list(changes(before, host_cases(root))),
                             [(original, 2, None), (renamed, None, 2)])
            current.write_text('test("kept", {plan:1}, fn); test("original", {plan:1}, fn);',
                               encoding="utf-8")
            self.assertEqual(list(changes(before, host_cases(root))), [(original, 2, 1)])
