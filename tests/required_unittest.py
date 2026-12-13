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
    for cls in declarations(ast.parse(path.read_bytes(), filename=str(path)).body, ast.ClassDef):
        tests = set()
        for method in declarations(cls.body, (ast.FunctionDef, ast.AsyncFunctionDef)):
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

    A helper that is not a TestCase need not run by itself. A deleted base is
    permitted only when its declarations are represented by discovered subclasses.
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
            if methods and (module, name) not in represented and name not in helpers:
                missing.append(f"{module}.{name}")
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


def check(directory):
    directory = directory.resolve()
    paths = list(sources(directory))
    loader = RequiredLoader()
    inventory = {module: check_duplicates(path) for path, module in paths}
    suite = loader.discover(str(directory), pattern=PATTERN)
    for path, module in paths:
        if loader.modules.get(module) != path:
            print(f"Required module missing from discovery: {module}", file=sys.stderr)
            return False
    required, missing_classes = source_requirements(loader, inventory)
    with warnings.catch_warnings():
        # Native unittest sees the actual return, including through wrappers.
        warnings.filterwarnings("error", ".*deprecated to return a value that is not None", DeprecationWarning)
        result = unittest.TextTestRunner(verbosity=2, resultclass=Execution).run(suite)
    missing = required - result.passed
    labels = sorted(missing_classes + [f"{cls.__module__}.{cls.__qualname__}.{name}" for cls, name in missing])
    if labels:
        print("Required examples without a passing result:", *labels, sep="\n", file=sys.stderr)
    return bool(required and result.wasSuccessful() and not labels and not result.skipped
                and not result.expectedFailures and result.testsRun == len(result.identities) == len(result.passed))


if __name__ == "__main__":
    sys.exit(0 if check(Path(sys.argv[1])) else 1)
