"""Run native unittest discovery and reject omitted or skipped required examples."""

import ast
from pathlib import Path
import sys
import unittest


class Execution(unittest.TextTestResult):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.passed = set()

    def addSuccess(self, test):
        super().addSuccess(test)
        self.passed.add(test.id())


def check(directory):
    # Compare against source, independent of discovery filters and load_tests.
    # Additional generated examples still run and must pass.
    required = set()
    for path in directory.rglob("test_*.py"):
        module = ".".join(path.relative_to(directory).with_suffix("").parts)
        tree = ast.parse(path.read_text(encoding="utf-8"))
        for cls in (node for node in tree.body if isinstance(node, ast.ClassDef)):
            required.update(f"{module}.{cls.name}.{method.name}" for method in cls.body
                            if isinstance(method, (ast.FunctionDef, ast.AsyncFunctionDef))
                            and method.name.startswith("test_"))
    suite = unittest.defaultTestLoader.discover(str(directory))
    result = unittest.TextTestRunner(verbosity=2, resultclass=Execution).run(suite)
    missing = required - result.passed
    if missing:
        print("Required examples without a passing result:", *sorted(missing), sep="\n", file=sys.stderr)
    return bool(required and result.wasSuccessful() and not missing and not result.skipped
                and not result.expectedFailures and result.testsRun == len(result.passed))


if __name__ == "__main__":
    sys.exit(0 if check(Path(sys.argv[1])) else 1)
