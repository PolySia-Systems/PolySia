"""Check the real required command against disposable modules and unittest loaders."""

from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


class RequiredUnittest(unittest.TestCase):
    def run_directory(self, directory, expected, message):
        result = subprocess.run([sys.executable, "-B", "-m", "tests.required_unittest", directory],
                                capture_output=True, text=True, timeout=15)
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
            "class A(unittest.TestCase):\n def test_x(self): pass",
            "class A(unittest.TestCase):\n def test_x(self): self.fail()\n"
            " if True:\n  def test_x(self): pass",
            "class A(unittest.IsolatedAsyncioTestCase):\n async def test_x(self): self.fail()\n"
            " try:\n  async def test_x(self): pass\n except Exception: pass",
            "class A(unittest.TestCase):\n def test_x(self): self.fail()\n"
            "match 1:\n case 1:\n  class A(unittest.TestCase):\n   def test_x(self): pass",
            "class A(unittest.TestCase):\n def test_x(self): self.fail()\n test_x = lambda self: None",
            "class A(unittest.TestCase):\n def test_x(self): self.fail()\nA.test_x = lambda self: None",
            "class A(unittest.TestCase): pass\nA.test_x = lambda self: self.fail()\nA.test_x = lambda self: None",
            "class A(unittest.TestCase):\n test_x = lambda self: self.fail()\n test_x = lambda self: None",
            "class A(unittest.TestCase): test_x = lambda self: self.fail()\n"
            "class A(unittest.TestCase): test_x = lambda self: None",
            "class A(unittest.TestCase): pass\nA.test_x = lambda self: self.fail()\n"
            "class A(unittest.TestCase): pass\nA.test_other = lambda self: None",
            "class Base(unittest.TestCase):\n ok = True\n def test_x(self): self.assertTrue(self.ok)\n"
            "class Child(Base): ok = False\nclass Child(Base): ok = True",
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
        self.run_module("from support import Base", 1, "Duplicate",
                        support=support + "\n def test_x(self): pass")
        with self.subTest("inherited"):
            self.run_module("from support import Base\nclass Child(Base): ok = False\n"
                            "class Child(Base): ok = True", 1, "Duplicate", support=support)
        with self.subTest("helper"):
            self.run_module("from support import Base\nclass Config:\n test_file = 'a'\n"
                            " if True: test_file = 'b'\nclass Child(Base): pass", 0, "Ran 2 tests", support=support)
        health = "import support\nclass Health(unittest.TestCase):\n def test_green(self): pass\n"
        for original, replacement in (
            ("support.Base", "(unittest.TestCase)"),
            ("support.Base", ""),
            ("support.Mixin, unittest.TestCase", "(unittest.TestCase)"),
        ):
            with self.subTest(original=original, replacement=replacement):
                self.run_module(health + f"class Replay({original}): ok=False\nclass Replay{replacement}: pass",
                                1, "Duplicate", filename="testSettlement.py",
                                support=support + "\nclass Mixin:\n def test_x(self): self.assertTrue(self.ok)")

    def test_discovery_and_outcomes(self):
        valid = ("class Helper: pass\nclass A(unittest.TestCase):\n def test_x(self): pass\n"
                 "class B(A): pass\nB.test_generated = lambda self: None\n")
        self.run_module(valid, 0, "Ran 3 tests")
        self.run_module(valid + "def helper():\n class A:\n  def test_x(self): pass\n", 0, "Ran 3 tests")
        for source in (
            "",
            valid + "del A.test_x",
            valid + "def load_tests(loader, suite, pattern): return unittest.TestSuite([A('test_x')])",
            valid + "def load_tests(loader, suite, pattern): return unittest.TestSuite([suite, A('test_x')])",
            "class A(unittest.TestCase):\n def test_x(self): self.skipTest('skip')",
            "class A(unittest.TestCase):\n @unittest.expectedFailure\n def test_x(self): self.fail()",
            "class A(unittest.TestCase):\n def test_x(self): self.fail()",
        ):
            with self.subTest(source=source):
                self.run_module(source, 1)

    def test_registration_preserves_the_executed_alternative(self):
        failing = "class A(unittest.TestCase):\n def test_x(self): self.fail()\n"
        generate = ("def create(names):\n class A(unittest.TestCase): pass\n"
                    " for index, name in enumerate(names):\n"
                    "  setattr(A, 'test_' + name, lambda self, i=index: self.assertGreater(i, 0))\n"
                    " return A\n")
        for source in (
            failing + "register = setattr\nregister(A, 'test_' + 'x', lambda self: None)",
            failing + "A = type('A', (unittest.TestCase,), {'__module__': __name__, 'test_x': lambda self: None})",
            generate + "A = create(('x', 'x'))",
        ):
            with self.subTest(source=source):
                self.run_module(source, 1, "Duplicate")
        self.run_module(generate.replace("Greater", "GreaterEqual") + "A = create(('x', 'y'))\n"
                        "for alias in (A,): alias.test_z = lambda self: None\ndel alias", 0, "Ran 3 tests")
        self.run_module("class Helper:\n def testable(self): return False\n testable = lambda self: True\n"
                        "class A(unittest.TestCase):\n if Helper().testable():\n  def test_x(self): pass\n"
                        " else:\n  def test_x(self): self.fail()", 0, "Ran 1 test")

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
