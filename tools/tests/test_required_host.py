"""Exercise native host outcomes without importing or contacting the product."""

from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest


class RequiredHost(unittest.TestCase):
    def test_native_results(self):
        valid = 'test("case", {plan:1}, t => t.assert.ok(true));'
        for name, source in (
            ("valid", valid),
            ("failure", valid.replace("true", "false")),
            ("skip", valid.replace("plan:1", "plan:1, skip:true")),
            ("todo", valid.replace("plan:1", "plan:1, todo:true")),
            ("no assertion", 'test("case", {plan:1}, t => {});'),
            ("cancel", 'test("case", {plan:1, signal:AbortSignal.timeout(10)}, async t => { t.assert.ok(true); await new Promise(resolve => setTimeout(resolve, 100)); });'),
            ("omitted", valid + '\nif (false) ' + valid.replace('"case"', '"missing"')),
            ("duplicate", valid + valid),
            ("substitution", valid.replace('"case"', '"case" + "other"')),
            ("empty", ""),
            ("absent", None),
        ):
            with self.subTest(name=name), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                shutil.copy("tests/host/required-host.js", root)
                (root / "package.json").write_text('{"type":"module"}')
                if source is not None:
                    (root / "sample.test.js").write_text('import test from "node:test";\n' + source)
                result = subprocess.run(["node", "required-host.js"], cwd=root, capture_output=True,
                                        text=True, timeout=15)
                self.assertEqual(result.returncode == 0, name == "valid", result.stderr)
                if name == "failure":
                    self.assertIn("Failed case", result.stderr)
                    self.assertIn("sample.test.js:2:", result.stderr)
