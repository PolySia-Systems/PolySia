"""Run native unittest discovery and reject omitted or skipped required examples."""

import ast
from pathlib import Path
import sys
import unittest


def bindings(node):
    """Control-flow blocks share a namespace. Each function and class starts a new one."""
    for child in ast.iter_child_nodes(node):
        if isinstance(child, (ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)):
            yield child
        elif isinstance(child, (ast.stmt, ast.ExceptHandler, ast.match_case)):
            yield from bindings(child)


def definitions(path):
    """Check identities before Python binds the last definition to a name."""
    classes = {}
    for cls in bindings(ast.parse(path.read_bytes(), filename=str(path))):
        if not isinstance(cls, ast.ClassDef):
            continue
        tests = set()
        for method in bindings(cls):
            if isinstance(method, (ast.FunctionDef, ast.AsyncFunctionDef)) and method.name.startswith("test"):
                if method.name in tests:
                    raise ValueError(f"Duplicate test {cls.name}.{method.name} at {path}:{method.lineno}")
                tests.add(method.name)
        if cls.name in classes and (tests or classes[cls.name]):
            raise ValueError(f"Duplicate test class {cls.name} at {path}:{cls.lineno}")
        classes[cls.name] = tests
    return {f"{cls}.{method}" for cls, methods in classes.items() for method in methods}


class RequiredLoader(unittest.TestLoader):
    def __init__(self, required):
        super().__init__()
        self.required = required

    def loadTestsFromTestCase(self, cls):
        suite = super().loadTestsFromTestCase(cls)
        # Native discovery sees inherited and generated methods before load_tests
        # can discard them. Keep the independent source check for earlier omissions.
        self.required.update(test.id() for test in suite)
        return suite


class Execution(unittest.TextTestResult):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.passed = set()

    def addSuccess(self, test):
        super().addSuccess(test)
        self.passed.add(test.id())


def check(directory):
    required = set()
    for path in directory.rglob("test_*.py"):
        module = ".".join(path.relative_to(directory).with_suffix("").parts)
        required.update(f"{module}.{name}" for name in definitions(path))
    suite = RequiredLoader(required).discover(str(directory))
    result = unittest.TextTestRunner(verbosity=2, resultclass=Execution).run(suite)
    missing = required - result.passed
    if missing:
        print("Required examples without a passing result:", *sorted(missing), sep="\n", file=sys.stderr)
    return bool(required and result.wasSuccessful() and not missing and not result.skipped
                and not result.expectedFailures and result.testsRun == len(result.passed))


if __name__ == "__main__":
    sys.exit(0 if check(Path(sys.argv[1])) else 1)
