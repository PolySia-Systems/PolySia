"""Check the real required command against disposable modules and unittest loaders."""

import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


class RequiredUnittest(unittest.TestCase):
    def run_directory(self, directory, expected, message, *selected, ci=False):
        env = os.environ.copy()
        if ci:
            env["GITHUB_ACTIONS"] = "true"
        else:
            env.pop("GITHUB_ACTIONS", None)
        result = subprocess.run([sys.executable, "-B", "-m", "tests.required_unittest", directory, *selected],
                                capture_output=True, text=True, timeout=15, env=env)
        self.assertEqual(result.returncode, expected, result.stderr)
        self.assertIn(message, result.stderr)

    def run_module(self, source, expected, message="", filename="test_sample.py", support=""):
        with tempfile.TemporaryDirectory() as directory:
            Path(directory, filename).write_text("import unittest\n" + source, encoding="utf-8")
            if support:
                Path(directory, "support.py").write_text("import unittest\n" + support, encoding="utf-8")
            self.run_directory(directory, expected, message)

    def test_package_selection_cannot_hide_a_module(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "testHealth.py").write_text("import unittest\nclass Health(unittest.TestCase):\n"
                                                " def test_ok(self): pass\n", encoding="utf-8")
            (root / "contracts.py").write_text("import unittest\nclass Base(unittest.TestCase):\n"
                                               " def test_exact(self): self.assertTrue(self.exact)\n", encoding="utf-8")
            package = root / "settlement"
            package.mkdir()
            init = package / "__init__.py"
            init.write_text("", encoding="utf-8")
            child = package / "testCash.py"
            source = "import contracts as m\nclass Transfer(m.Base):\n exact = "
            child.write_text(source + "True\n", encoding="utf-8")
            self.run_directory(directory, 0, "Ran 2 tests")
            child.write_text(source + "False\n", encoding="utf-8")
            self.run_directory(directory, 1, "test_exact")
            recurse = ("from pathlib import Path\n"
                       "def load_tests(loader, tests, pattern):\n"
                       " loader.testNamePatterns = ['*']\n"
                       " return loader.discover(str(Path(__file__).parent), pattern=pattern)\n")
            init.write_text(recurse.replace("'*'", "'*other'"), encoding="utf-8")
            self.run_directory(directory, 1, "without a passing result")
            filtered = ("import unittest\nclass Selection(unittest.TestSuite):\n"
                        " def addTest(self, case):\n"
                        "  if getattr(case, 'exact', True): super().addTest(case)\n")
            init.write_text(filtered + recurse.replace("loader.testNamePatterns = ['*']",
                                                       "loader.suiteClass = Selection"), encoding="utf-8")
            self.run_directory(directory, 1, "without a passing result")
            init.write_text(recurse, encoding="utf-8")
            self.run_directory(directory, 1, "test_exact")
            child.write_text(source + "True\n", encoding="utf-8")
            self.run_directory(directory, 0, "Ran 2 tests")
            init.write_text("def load_tests(loader, tests, pattern): return tests\n", encoding="utf-8")
            self.run_directory(directory, 1, "settlement.testCash")

    def test_nested_package_is_a_native_test_source(self):
        with tempfile.TemporaryDirectory() as directory:
            package = Path(directory, "market")
            package.mkdir()
            (package / "__init__.py").write_text("", encoding="utf-8")
            orders = package / "orders"
            orders.mkdir()
            init = orders / "__init__.py"
            header = "import unittest\nclass PackageProof(unittest.TestCase):\n"
            valid = " def test_replay(self): pass\n"
            failing = header + " def test_replay(self): self.fail()\n"
            init.write_text(header + valid, encoding="utf-8")
            self.run_directory(directory, 0, "market.orders.PackageProof")
            init.write_text(failing, encoding="utf-8")
            self.run_directory(directory, 1, "test_replay")
            for shadow in (valid, header + valid):
                with self.subTest(shadow=shadow):
                    init.write_text(failing + shadow, encoding="utf-8")
                    self.run_directory(directory, 1, "Duplicate")

    def test_shadowed_definitions(self):
        for source in (
            "class A(unittest.TestCase):\n def runTest(self): self.fail()\n def runTest(self): pass",
            "class A(unittest.TestCase):\n def test_x(self): self.fail()\n def test_x(self): pass",
            "class A(unittest.IsolatedAsyncioTestCase):\n async def test_x(self): self.fail()\n"
            " async def test_x(self): pass",
            "class A(unittest.TestCase):\n def test_x(self): self.fail()\n"
            "class A(unittest.TestCase):\n def test_y(self): pass",
        ):
            with self.subTest(source=source):
                self.run_module(source, 1, "Duplicate")

    def test_native_filenames_and_support_classes(self):
        shadow = "class A(unittest.TestCase):\n def test_x(self): self.fail()\n def test_x(self): pass"
        for filename in ("test.py", "testSample.py"):
            with self.subTest(filename=filename):
                self.run_module(shadow, 1, "Duplicate", filename)
        self.run_module("class Helper:\n def testable(self): return True\n"
                        "class Mixin:\n def test_x(self): self.assertTrue(Helper().testable())\n"
                        "class Actual(Mixin, unittest.TestCase): pass", 0, "Ran 1 test")

    def test_imported_cases_and_helper_data(self):
        support = "class Base(unittest.TestCase):\n ok = True\n def test_x(self): self.assertTrue(self.ok)"
        self.run_module("from support import Base\nclass Child(Base): pass", 0, "Ran 2 tests", support=support)
        self.run_module("from support import Base\nclass Child(Base): ok = False", 1, "AssertionError",
                        support=support)

    def test_discovery_and_outcomes(self):
        valid = ("class Helper: pass\nclass A(unittest.TestCase):\n def test_x(self): pass\n"
                 "class B(A):\n def test_limit(self): pass\n")
        self.run_module(valid, 0, "Ran 3 tests")
        self.run_module(valid + "def helper():\n class A:\n  def test_x(self): pass\n", 0, "Ran 3 tests")
        for source in (
            "",
            valid + "def load_tests(loader, suite, pattern): return unittest.TestSuite([A('test_x')])",
            valid + "def load_tests(loader, suite, pattern): return unittest.TestSuite([suite, A('test_x')])",
            "class A(unittest.TestCase):\n def test_x(self): self.skipTest('skip')",
            "class A(unittest.TestCase):\n @unittest.expectedFailure\n def test_x(self): self.fail()",
            "class A(unittest.TestCase):\n def test_x(self): self.fail()",
        ):
            with self.subTest(source=source):
                self.run_module(source, 1)

    def test_missing_base_and_selected_modules(self):
        with tempfile.TemporaryDirectory() as directory:
            good = "import unittest\nclass A(unittest.TestCase):\n def test_valid(self): pass\n"
            Path(directory, "test_ok.py").write_text(good, encoding="utf-8")
            other = Path(directory, "test_guard.py")
            other.write_text(good + "class Gate:\n def test_access(self): self.fail()\n", encoding="utf-8")
            self.run_directory(directory, 1, "test_guard.Gate.test_access")
            self.run_directory(directory, 0, "Ran 1 test", "test_ok.py")
            self.run_directory(directory, 1, "cannot qualify CI", "test_ok.py", ci=True)
            self.run_directory(directory, 1, "test_guard.Gate.test_access", "test_ok.py", "test_guard.py")
            self.run_directory(directory, 1, "Unknown", "test_ok.py", "test_lost.py")
            other.write_text(good, encoding="utf-8")
            self.run_directory(directory, 0, "Ran 2 tests", "test_ok.py", "test_guard.py")
            target = Path(directory, "tests")
            target.mkdir()
            (target / "test_api.py").write_text(good)
            (target / "test_execution.py").write_text(good.replace("pass", "self.fail('execution failure')"))
            entry = Path("tests/required_unittest.py").resolve()
            for owner, code, message in (("backend", 0, "Ran 1 test"), ("execution", 1, "execution failure"),
                                         ("typo", 1, "Invalid qualification owner")):
                result = subprocess.run([sys.executable, "-B", str(entry), "tests"], cwd=directory,
                                        env=dict(os.environ, POLYSIA_PYTHON_OWNER=owner, GITHUB_ACTIONS="true"),
                                        capture_output=True, text=True, timeout=15)
                self.assertEqual(result.returncode, code, result.stderr)
                self.assertIn(message, result.stderr)
                if code:
                    self.assertNotIn("verified ", result.stdout)

    def test_loaded_diagnostics_drain_on_exit_without_hiding_failure(self):
        for body, expected in (("pass", 0), ("self.fail()", 1)):
            self.run_module(
                "import sys, types\n"
                "def drain(providers): print('drained', file=sys.stderr)\n"
                "sys.modules['polysia.diagnostics'] = types.SimpleNamespace(flush_before_exit=drain)\n"
                "class Page(unittest.TestCase):\n def test_position(self): " + body, expected, "drained")

    def test_explicit_cases_and_generated_inputs(self):
        for inputs in ("('fee', 'tax')", "('fee', 'fee')"):
            case = ("class Helper:\n def testable(self): return False\n testable = lambda self: True\n"
                    "class Base(unittest.TestCase):\n def test_amount(self):\n"
                    f"  for index, key in enumerate({inputs}):\n"
                    "   with self.subTest(key=key): self.assertGreaterEqual(index if Helper().testable() else -1, 0)\n"
                    "class USD(Base): pass\nclass CAD(Base): pass\ndel Base\nalias = USD\ndel alias\n")
            self.run_module(case, 0, "Ran 2 tests")
            self.run_module(case.replace("GreaterEqual", "Greater"), 1, "key='fee'")

    def test_bodies_must_actually_run(self):
        plain = "class A(unittest.TestCase):\n"
        for case in ("async def test_x(self): self.fail()", "async def runTest(self): self.fail()",
                     "def test_x(self): yield False",
                     "async def test_x(self): yield False"):
            self.run_module(plain + " " + case, 1, "without a passing result")
        self.run_module("from unittest.mock import patch\n@patch('os.getenv', return_value='shadow')\n"
                        + plain + " def test_mode(self, mock): self.assertEqual(mock('x'), 'shadow')",
                        0, "Ran 1 test")
        isolated = "class A(unittest.IsolatedAsyncioTestCase):\n async def test_x(self): "
        wrapper = ("from functools import wraps\ndef log(fn):\n @wraps(fn)\n"
                   " def invoke(*args): return fn(*args)\n return invoke\n")
        decorated = isolated.replace(" async def", " @log\n async def")
        self.run_module(wrapper + decorated + "self.fail()", 1, "without a passing result")
        awaited = wrapper.replace("def invoke", "async def invoke").replace("return fn", "return await fn")
        self.run_module(awaited + decorated + "pass", 0, "Ran 1 test")
        self.run_module(isolated + "pass", 0, "Ran 1 test")
        self.run_module(isolated.replace("test_x", "runTest") + "pass", 0, "Ran 1 test")
        self.run_module(isolated + "self.fail('body entered')", 1, "body entered")

    def test_source_declarations_cannot_disappear(self):
        valid = "class A(unittest.TestCase):\n def test_ok(self): pass\n"
        for source in (
            valid + " if False:\n  def test_hidden(self): self.fail()\n",
            valid + " def test_hidden(self): self.fail()\ndel A.test_hidden\n",
            valid + "if False:\n class Hidden(unittest.TestCase):\n  def test_hidden(self): self.fail()\n",
            valid + "class Hidden(unittest.TestCase):\n def test_hidden(self): self.fail()\ndel Hidden\n",
            valid + " def test_hidden(self): self.fail()\nclass B(A):\n test_hidden = None\n",
        ):
            with self.subTest(source=source):
                self.run_module(source, 1, "without a passing result")
        self.run_module(valid + " if True:\n  def test_visible(self): pass\n", 0, "Ran 2 tests")

    def test_module_tests_cannot_escape_full_or_selected_discovery(self):
        source = ("import unittest\ndef testable():\n def test_nested(): pass\n return True\n"
                  "class Example(unittest.IsolatedAsyncioTestCase):\n def test_control(self): assert testable()\n")
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory, "test_example.py")
            for selected in ((), (path.name,)):
                for prefix in ("", "if False:\n async "):
                    path.write_text(source + prefix + 'def test_rule(self): self.fail("guard")\n')
                    self.run_directory(directory, 1, "test_example.test_rule", *selected)
                path.write_text(source + ' async def test_rule(self): self.fail("guard")\n')
                self.run_directory(directory, 1, "AssertionError: guard", *selected)
                path.write_text(source + " async def test_rule(self): self.assertTrue(testable())\n")
                self.run_directory(directory, 0, "Ran 2 tests", *selected)

    def test_detached_requires_every_research_and_health_outcome(self):
        source = """import unittest
from tests.required_unittest import detached
class Research(unittest.TestCase):
 def test_a(self): pass
 def test_b(self): pass
class Archive(unittest.TestCase):
 def test_health(self): pass
raise SystemExit(0 if detached(Research, Archive("test_health")) else 1)
"""
        with tempfile.TemporaryDirectory() as d:
            main = Path(d, "sample.py")
            for old, new in (("test_b(self): pass", "test_b(self): self.skipTest('absent')"),
                             ("test_health(self): pass", "test_health(self): self.skipTest('absent')"),
                             ("test_b(self): pass", "test_b(self): self.fail()"),
                             (" def test_b", " if False:\n  def test_b"),
                             (" def test_a(self): pass\n def test_b(self): pass", " pass"),
                             ("", "")):
                main.write_text(source.replace(old, new))
                result = subprocess.run([sys.executable, "-B", "-c",
                                         "import runpy,sys; runpy.run_path(sys.argv[1])", str(main)],
                                        capture_output=True, text=True, timeout=15)
                self.assertEqual(result.returncode == 0, not old, result.stderr)
                if not old:
                    self.assertIn("Ran 3 tests", result.stderr)
