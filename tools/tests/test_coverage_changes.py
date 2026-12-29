"""A same-file omission, exclusion or rename must reach independent review."""

from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from tests.coverage_changes import browser_inputs, changed_fields, changes, host_cases, inventory, python_declarations


class CoverageChanges(unittest.TestCase):
    def test_python_review_exposes_weaker_bodies_and_alternatives(self):
        original = "class A:\n def test_limit(self): self.assertEqual(value, 2)\n"
        before = python_declarations(original)
        self.assertEqual(list(before), ["A.test_limit"])
        for variant in ("class A: pass", original.replace("test_limit", "test_amount"),
                        original.replace("self.assertEqual(value, 2)", "pass")):
            self.assertTrue(list(changes(before, python_declarations(variant))))
        self.assertEqual(len(python_declarations(original * 2)["A.test_limit"]), 2)
        with TemporaryDirectory() as directory:
            root = Path(directory)
            path = root / "tools/tests/fixture.py"
            path.parent.mkdir(parents=True)
            path.write_text("class Shared:\n def setUp(self): self.fee = 1\n"
                            " def confirm(self): self.assertGreater(self.fee, 0)")
            before = inventory(root)
            self.assertFalse(list(changes(before, inventory(root))))
            path.write_text("class Shared:\n def setUp(self): self.fee = 0\n def confirm(self): pass")
            self.assertEqual({key[1] for key, *_ in changes(before, inventory(root))},
                             {"Shared.setUp", "Shared.confirm"})
            path.unlink()
            self.assertIn(("tools/tests/fixture.py", "Shared.confirm"),
                          [key for key, *_ in changes(before, inventory(root))])
        fallback = original.replace("test_limit", "runTest")
        self.assertIn("A.runTest", python_declarations(fallback))

    def test_unchanged_browser_title_and_shared_fixture_cannot_hide_a_weaker_body(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            path = root / "frontend/tests/client.spec.ts"
            path.parent.mkdir(parents=True)
            helper = path.with_name("fixture.ts")
            helper.write_text("export const denied = true")
            path.write_text('test("grant", () => expect(denied).toBe(true))')
            before = browser_inputs(root)
            path.write_text('test("grant", () => {})')
            helper.unlink()
            self.assertEqual({key[0] for key, *_ in changes(before, browser_inputs(root))},
                             {"frontend/tests/client.spec.ts", "frontend/tests/fixture.ts"})

    def test_contract_review_reports_only_changed_fields(self):
        before = {"paths": {"/api/a": [{"minimum": 1}]}, "retained": 3, "a~b": None}
        after = {"retained": 3, "paths": {"/api/a": [{"minimum": True}]}}
        self.assertEqual(list(changed_fields(before, after)), ["/a~0b", "/paths/~1api~1a/0/minimum"])
        self.assertEqual(list(changed_fields(after, dict(reversed(after.items())))), [])

    def test_host_inventory_reports_moves_and_omissions(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            current = root / "tests/host/verify-target.test.js"
            current.parent.mkdir(parents=True)
            current.write_text('test("kept", {plan:1}, fn); test("original", {plan:2}, fn);',
                              encoding="utf-8")
            helper = current.with_name("verify-target.js")
            helper.write_text("export function validate(x) { return x === 1 }")
            baseline = inventory(root)
            source = current.read_text()
            current.write_text(source.replace("fn", "noop"))
            helper.unlink()
            self.assertEqual({key[0] for key, *_ in changes(baseline, inventory(root))},
                             {"tests/host/verify-target.js", "tests/host/verify-target.test.js"})
            self.assertIn(("tests/host/verify-target.js", "validate"), baseline)
            current.write_text(source)
            before = host_cases(root)
            kept = ("tests/host/verify-target.test.js", "kept")
            original = ("tests/host/verify-target.test.js", "original")
            renamed = ("tests/host/verify-target.test.js", "renamed")
            self.assertEqual(before, {kept: 1, original: 2})
            moved = current.with_name("another.test.js")
            current.rename(moved)
            self.assertEqual(len(list(changes(before, host_cases(root)))), 4)
            moved.rename(current)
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
