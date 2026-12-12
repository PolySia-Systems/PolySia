"""Run native unittest discovery and reject omitted or skipped required examples."""

import ast
from inspect import getattr_static
from pathlib import Path
import sys
import unittest


PATTERN = "test*.py"


def sources(directory):
    """Include package bodies discovered by unittest, independent of the file pattern."""
    for path in directory.rglob(PATTERN):
        yield path, ".".join(path.relative_to(directory).with_suffix("").parts)
    for path in directory.rglob("__init__.py"):
        parts = path.parent.relative_to(directory).parts
        if parts and all(directory.joinpath(*parts[:i], "__init__.py").is_file()
                         for i in range(1, len(parts))):
            yield path, ".".join(parts)


def bindings(node, value=None):
    """Control-flow blocks share a namespace. Each function and class starts a new one."""
    for child in ast.iter_child_nodes(node):
        if isinstance(child, (ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)):
            yield child, child
        elif isinstance(child, (ast.Name, ast.Attribute)) and isinstance(child.ctx, ast.Store):
            yield child, value
        elif isinstance(child, (ast.Tuple, ast.List, ast.Starred)) and isinstance(child.ctx, ast.Store):
            yield from bindings(child, value)
        elif isinstance(child, (ast.Assign, ast.AnnAssign)):
            yield from bindings(child, child.value)
        elif isinstance(child, (ast.stmt, ast.ExceptHandler, ast.match_case)):
            yield from bindings(child)


def base_type(node, namespace):
    """Resolve imported base references without evaluating source or descriptors."""
    if isinstance(node, ast.Name):
        return namespace.get(node.id)
    if isinstance(node, ast.Attribute):
        return getattr_static(base_type(node.value, namespace), node.attr, None)


def definitions(path, native=None, namespace=None):
    """Audit bindings against native discovery. Coverage diffs use source only."""
    native = native or {}
    root = ast.parse(path.read_bytes(), filename=str(path))
    cases = {"TestCase", "IsolatedAsyncioTestCase"}
    for node in root.body:
        if isinstance(node, ast.ImportFrom) and node.module == "unittest":
            cases.update(item.asname for item in node.names if item.name in cases and item.asname)
    classes = {}
    seen = set()

    def bind(owner, name, node, value):
        if not name.startswith("test"):
            return
        methods = classes[owner]
        declared = isinstance(value, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda))
        # A data field such as Config.test_file need not be a runnable test.
        if (owner, name) in seen and (declared or name in methods or name in native.get(owner, ())):
            raise ValueError(f"Duplicate test {owner}.{name} at {path}:{node.lineno}")
        seen.add((owner, name))
        if declared:
            methods.add(name)

    for cls, value in bindings(root):
        if isinstance(cls, ast.Attribute) and isinstance(cls.value, ast.Name):
            owner = cls.value.id
            if owner in classes:
                bind(owner, cls.attr, cls, value)
        if not isinstance(cls, ast.ClassDef):
            continue
        bases = {base.id if isinstance(base, ast.Name) else base.attr
                 for base in cls.bases if isinstance(base, (ast.Name, ast.Attribute))}
        previous = classes.get(cls.name)
        tests = classes[cls.name] = set()
        for node, member in bindings(cls):
            if isinstance(node, ast.Name):
                bind(cls.name, node.id, node, member)
            elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                bind(cls.name, node.name, node, member)
        for base in bases:
            tests.update(classes.get(base, ()))
            tests.update(native.get(base, ()))
        # A later empty class can erase every inherited test. Remember the
        # ancestry of *each* definition, including qualified imported bases.
        resolved = (base_type(base, namespace or {}) for base in cls.bases)
        if bases & cases or cls.name in native or any(
                isinstance(base, type) and issubclass(base, unittest.TestCase) for base in resolved):
            cases.add(cls.name)
        if previous is not None and (tests or previous or cls.name in cases):
            raise ValueError(f"Duplicate test class {cls.name} at {path}:{cls.lineno}")
    # Mixins supply methods but only concrete TestCase identities execute.
    # Native discovery also contributes imported bases and generated methods.
    return {f"{cls}.{method}" for cls, methods in classes.items() if cls in cases for method in methods}


class RequiredLoader(unittest.TestLoader):
    def __init__(self, required):
        super().__init__()
        self.required = required
        self.methods = {}
        self.modules = {}

    def loadTestsFromModule(self, module, *args, **kwargs):
        # Keep imported bases and aliases as seen before a custom load_tests runs.
        self.modules[module.__name__] = vars(module).copy()
        return super().loadTestsFromModule(module, *args, **kwargs)

    def inventory(self, module):
        return {name: self.methods[cls] for name, cls in self.modules.get(module, {}).items()
                if isinstance(cls, type) and cls in self.methods}

    def loadTestsFromTestCase(self, cls):
        suite = super().loadTestsFromTestCase(cls)
        # Native discovery sees inherited and generated methods before load_tests
        # can discard them. Keep the independent source check for earlier omissions.
        self.required.update(test.id() for test in suite)
        self.methods[cls] = {test.id().rsplit(".", 1)[-1] for test in suite}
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
    paths = list(sources(directory))
    loader = RequiredLoader(required)
    suite = loader.discover(str(directory), pattern=PATTERN)
    for path, module in paths:
        # A package load_tests hook can stop native recursion before an entire
        # child module (including imported test bases) reaches the loader.
        if module not in loader.modules:
            print(f"Required module missing from discovery: {module}", file=sys.stderr)
            return False
        declared = definitions(path, loader.inventory(module), loader.modules[module])
        required.update(f"{module}.{name}" for name in declared)
    # A discovered class can come from a support file outside the filename
    # pattern. Audit its bindings without requiring every helper to execute.
    audited = {path.resolve() for path, _ in paths}
    for cls in loader.methods:
        for base in cls.__mro__:
            origin = sys.modules.get(base.__module__)
            source = getattr(origin, "__file__", None)
            if source and source.endswith(".py"):
                path = Path(source).resolve()
                if path.is_relative_to(directory.resolve()) and path not in audited:
                    definitions(path, namespace=vars(origin))
                    audited.add(path)
    result = unittest.TextTestRunner(verbosity=2, resultclass=Execution).run(suite)
    missing = required - result.passed
    if missing:
        print("Required examples without a passing result:", *sorted(missing), sep="\n", file=sys.stderr)
    return bool(required and result.wasSuccessful() and not missing and not result.skipped
                and not result.expectedFailures and result.testsRun == len(result.passed))


if __name__ == "__main__":
    sys.exit(0 if check(Path(sys.argv[1])) else 1)
