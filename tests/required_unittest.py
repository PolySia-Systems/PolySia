"""Verify registration, discovery and outcomes while unittest owns execution."""

import ast
from pathlib import Path
import sys
import unittest
import warnings


PATTERN = "test*.py"


def test_name(name):
    return name.startswith(unittest.TestLoader.testMethodPrefix) or name == "runTest"


def sources(directory):
    """Native discovery visits package bodies in addition to matching files."""
    for path in directory.rglob(PATTERN):
        yield path, ".".join(path.relative_to(directory).with_suffix("").parts)
    for path in directory.rglob("__init__.py"):
        parts = path.parent.relative_to(directory).parts
        if parts and all(directory.joinpath(*parts[:i], "__init__.py").is_file()
                         for i in range(1, len(parts))):
            yield path, ".".join(parts)


def check_duplicates(path):
    """Check identities before Python binds the last definition to a name."""
    classes = {}
    for cls in ast.parse(path.read_bytes(), filename=str(path)).body:
        if not isinstance(cls, ast.ClassDef):
            continue
        tests = set()
        for method in cls.body:
            if isinstance(method, (ast.FunctionDef, ast.AsyncFunctionDef)) and test_name(method.name):
                if method.name in tests:
                    raise ValueError(f"Duplicate test {cls.name}.{method.name} at {path}:{method.lineno}")
                tests.add(method.name)
        if cls.name in classes and (tests or classes[cls.name]):
            raise ValueError(f"Duplicate test class {cls.name} at {path}:{cls.lineno}")
        classes[cls.name] = tests


class RequiredLoader(unittest.TestLoader):
    def __init__(self):
        super().__init__()
        self.modules = {}
        self.required = set()

    def loadTestsFromModule(self, module, *args, **kwargs):
        self.modules[module.__name__] = Path(module.__file__).resolve()
        return super().loadTestsFromModule(module, *args, **kwargs)

    def getTestCaseNames(self, cls):
        # Record obligations before any parent filter or suite factory runs.
        names = unittest.TestLoader().getTestCaseNames(cls)
        if not names and hasattr(cls, "runTest"):
            names = ["runTest"]
        self.required.update((cls, name) for name in names)
        return super().getTestCaseNames(cls)


class Execution(unittest.TextTestResult):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.passed = set()
        self.identities = set()

    def addSuccess(self, test):
        super().addSuccess(test)
        self.passed.add((type(test), test._testMethodName))
        self.identities.add(test.id())


def check(directory):
    directory = directory.resolve()
    paths = list(sources(directory))
    loader = RequiredLoader()
    for path, _ in paths:
        check_duplicates(path)
    suite = loader.discover(str(directory), pattern=PATTERN)
    for path, module in paths:
        if loader.modules.get(module) != path:
            print(f"Required module missing from discovery: {module}", file=sys.stderr)
            return False
    with warnings.catch_warnings():
        # Native unittest sees the actual return, including through wrappers.
        warnings.filterwarnings("error", ".*deprecated to return a value that is not None", DeprecationWarning)
        result = unittest.TextTestRunner(verbosity=2, resultclass=Execution).run(suite)
    missing = loader.required - result.passed
    if missing:
        labels = sorted(f"{cls.__module__}.{cls.__qualname__}.{name}" for cls, name in missing)
        print("Required examples without a passing result:", *labels, sep="\n", file=sys.stderr)
    return bool(loader.required and result.wasSuccessful() and not missing and not result.skipped
                and not result.expectedFailures and result.testsRun == len(result.identities) == len(result.passed))


if __name__ == "__main__":
    sys.exit(0 if check(Path(sys.argv[1])) else 1)
