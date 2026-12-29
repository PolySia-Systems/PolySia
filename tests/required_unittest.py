"""Verify registration, discovery and outcomes while unittest owns execution."""

import ast
from hashlib import sha256
import json
import os
from pathlib import Path
import sys
import unittest
import warnings


PATTERN = "test*.py"


def test_name(name):
    return name.startswith(unittest.TestLoader.testMethodPrefix) or name == "runTest"


def helper_word(name):
    return name.startswith("test") and name[4:5].islower()


def sources(directory):
    """Native discovery visits package bodies in addition to matching files."""
    for path in directory.rglob(PATTERN):
        yield path, ".".join(path.relative_to(directory).with_suffix("").parts)
    for path in directory.rglob("__init__.py"):
        parts = path.parent.relative_to(directory).parts
        if parts and all(directory.joinpath(*parts[:i], "__init__.py").is_file()
                         for i in range(1, len(parts))):
            yield path, ".".join(parts)


def declarations(nodes, kind):
    """Include conditional declarations in this scope, not nested function bodies."""
    for node in nodes:
        if isinstance(node, kind):
            yield node
        elif not isinstance(node, (ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)):
            yield from declarations(ast.iter_child_nodes(node), kind)


def check_duplicates(path):
    """Check identities before Python binds the last definition to a name."""
    classes = {}
    functions = (ast.FunctionDef, ast.AsyncFunctionDef)
    body = ast.parse(path.read_bytes(), filename=str(path)).body
    for cls in declarations(body, (ast.ClassDef, *functions)):
        if not isinstance(cls, ast.ClassDef):
            if test_name(cls.name) and not helper_word(cls.name):
                raise ValueError(f"Unregistered module test {path.stem}.{cls.name} at {path}:{cls.lineno}")
            continue
        tests = set()
        for method in declarations(cls.body, functions):
            if test_name(method.name):
                if method.name in tests:
                    raise ValueError(f"Duplicate test {cls.name}.{method.name} at {path}:{method.lineno}")
                tests.add(method.name)
        if cls.name in classes and (tests or classes[cls.name]):
            raise ValueError(f"Duplicate test class {cls.name} at {path}:{cls.lineno}")
        classes[cls.name] = tests
    return classes


class RequiredLoader(unittest.TestLoader):
    def __init__(self):
        super().__init__()
        self.modules = {}
        self.required = set()
        self.classes = set()

    def loadTestsFromModule(self, module, *args, **kwargs):
        self.modules[module.__name__] = Path(module.__file__).resolve()
        return super().loadTestsFromModule(module, *args, **kwargs)

    def getTestCaseNames(self, cls):
        # Record obligations before any parent filter or suite factory runs.
        self.classes.add(cls)
        names = unittest.TestLoader().getTestCaseNames(cls)
        if not names and hasattr(cls, "runTest"):
            names = ["runTest"]
        self.required.update((cls, name) for name in names)
        return super().getTestCaseNames(cls)


def source_requirements(loader, inventory):
    """Reconcile source declarations with native cases, including inherited tests.

    Reserve test, test_*, testCamelCase and runTest even without TestCase.
    A helper may use ordinary words such as testable. Mixins and deleted bases
    must contribute their examples through discovered subclasses.
    """
    represented = set()
    required = set(loader.required)
    for cls in loader.classes:
        declared = set()
        for base in cls.__mro__:
            identity = (base.__module__, base.__qualname__)
            represented.add(identity)
            declared.update(inventory.get(identity[0], {}).get(identity[1], ()))
        names = declared - {"runTest"}
        # Native unittest uses runTest only when no named test is available.
        if not names and "runTest" in declared and not any(
                owner is cls and name != "runTest" for owner, name in loader.required):
            names.add("runTest")
        required.update((cls, name) for name in names)
    missing = []
    for module, classes in inventory.items():
        helpers = {obj.__qualname__ for obj in vars(sys.modules[module]).values()
                   if isinstance(obj, type) and obj.__module__ == module
                   and not issubclass(obj, unittest.TestCase)}
        for name, methods in classes.items():
            if (module, name) not in represented:
                for method in methods:
                    if name not in helpers or not helper_word(method):
                        missing.append(f"{module}.{name}.{method}")
    return required, missing


class Execution(unittest.TextTestResult):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.passed = set()
        self.identities = set()

    def addSuccess(self, test):
        super().addSuccess(test)
        self.passed.add((type(test), test._testMethodName))
        self.identities.add(test.id())


def discovered(suite):
    for case in suite:
        if isinstance(case, unittest.TestSuite):
            yield from discovered(case)
        else:
            yield type(case), case._testMethodName


def check(directory, selected=(), *, plan=False, owner=None):
    directory = directory.resolve()
    paths = list(sources(directory))
    loader = RequiredLoader()
    if selected:
        if os.getenv("GITHUB_ACTIONS"):
            print("Local selection cannot qualify CI", file=sys.stderr)
            return False
        # Exact top-level module filenames only. A typo cannot silently narrow scope.
        paths = [(p, m) for p, m in paths if p.parent == directory and p.name in selected]
        if len(paths) != len(selected) or any(not p.stem.isidentifier() for p, _ in paths):
            print("Unknown or repeated test module", file=sys.stderr)
            return False
        print("Local selection only:", *selected, file=sys.stderr)
    inventory = {module: check_duplicates(path) for path, module in paths}
    suite = unittest.TestSuite(loader.discover(str(directory), pattern=pattern)
                               for pattern in selected or (PATTERN,))
    for path, module in paths:
        if loader.modules.get(module) != path:
            print(f"Required module missing from discovery: {module}", file=sys.stderr)
            return False
    required, missing_classes = source_requirements(loader, inventory)
    if plan or owner:
        cases = list(discovered(suite))
        if not required or missing_classes or set(cases) != required or len(cases) != len(required):
            raise ValueError("Incomplete native discovery")
        if plan:
            return sorted(f"{cls.__module__}.{cls.__qualname__}.{name}" for cls, name in required)
        if owner not in ("execution", "backend") or selected or directory != Path("tests").resolve():
            raise ValueError("Invalid qualification owner")
        required = {(cls, name) for cls, name in required
                    if (cls.__module__ == "test_execution") == (owner == "execution")}
        suite = unittest.TestSuite(cls(name) for cls, name in cases if (cls, name) in required)
    return verify(suite, required, missing_classes)


def detached(research, health):
    """The headless image owes the whole research class and one named health check."""
    loader = RequiredLoader()
    declared = check_duplicates(Path(sys.modules[research.__module__].__file__))[research.__name__]
    if not declared:
        raise ValueError("Empty detached research class")
    suite = loader.loadTestsFromTestCase(research)
    suite.addTest(health)
    required = {(research, name) for name in declared} | {(type(health), health._testMethodName)}
    return verify(suite, required)


def verify(suite, required, missing_classes=()):
    cases = list(discovered(suite))
    with warnings.catch_warnings():
        # Native unittest sees the actual return, including through wrappers.
        warnings.filterwarnings("error", ".*deprecated to return a value that is not None", DeprecationWarning)
        timings = {"durations": 12} if sys.version_info >= (3, 12) else {}
        result = unittest.TextTestRunner(verbosity=2, resultclass=Execution,
                                         failfast=bool(os.getenv("GITHUB_ACTIONS")), **timings).run(suite)
    missing = (required ^ set(cases)) | (required ^ result.passed)
    labels = sorted(list(missing_classes) + [f"{cls.__module__}.{cls.__qualname__}.{name}" for cls, name in missing])
    if labels:
        print("Required examples without a passing result:", *labels, sep="\n", file=sys.stderr)
    passed = bool(required and result.wasSuccessful() and not labels and not result.skipped
                and not result.expectedFailures
                and len(cases) == result.testsRun == len(result.identities) == len(required))
    if passed and os.getenv("POLYSIA_CASE_RECEIPT") == "1":
        print("passed " + json.dumps(dict(run=os.environ.get("POLYSIA_TEST_RUN"),
                                          ids=sorted(result.identities))), flush=True)
        digest = sha256("\n".join(sorted(result.identities)).encode()).hexdigest()
        print(f"verified {len(required)} {digest}", flush=True)
    return passed


if __name__ == "__main__":
    try:
        sys.exit(0 if check(Path(sys.argv[1]), sys.argv[2:], owner=os.getenv("POLYSIA_PYTHON_OWNER")) else 1)
    finally:
        # Drain the asynchronous stderr writer like the service, without importing
        # product dependencies in host-only or detached discovery.
        if diagnostics := sys.modules.get("polysia.diagnostics"):
            diagnostics.flush_before_exit(())
