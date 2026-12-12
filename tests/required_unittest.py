"""Run native unittest discovery and reject omitted or skipped required examples."""

import ast
from pathlib import Path
import sys
import unittest


PATTERN = "test*.py"


def bindings(node):
    """Control-flow blocks share a namespace. Each function and class starts a new one."""
    for child in ast.iter_child_nodes(node):
        if isinstance(child, (ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)):
            yield child
        elif isinstance(child, (ast.Name, ast.Attribute)) and isinstance(child.ctx, ast.Store):
            yield child
        elif isinstance(child, (ast.Tuple, ast.List, ast.Starred)) and isinstance(child.ctx, ast.Store):
            yield from bindings(child)
        elif isinstance(child, (ast.stmt, ast.ExceptHandler, ast.match_case)):
            yield from bindings(child)


def declared_methods(path, cls):
    seen = set()
    methods = set()
    for node in bindings(cls):
        if isinstance(node, ast.Name):
            name = node.id
        elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            name = node.name
        else:
            continue
        if name.startswith("test"):
            if name in seen:
                raise ValueError(f"Duplicate test {cls.name}.{name} at {path}:{node.lineno}")
            seen.add(name)
            if not isinstance(node, ast.Name):
                methods.add(name)
    return methods


def definitions(path):
    """Track local test inheritance without importing either revision for a coverage diff."""
    root = ast.parse(path.read_bytes(), filename=str(path))
    cases = {"TestCase", "IsolatedAsyncioTestCase"}
    for node in root.body:
        if isinstance(node, ast.ImportFrom) and node.module == "unittest":
            cases.update(item.asname for item in node.names if item.name in cases and item.asname)
    classes = {}
    attached = set()
    for cls in bindings(root):
        if isinstance(cls, ast.Attribute) and isinstance(cls.value, ast.Name):
            owner = cls.value.id
            if owner in classes and cls.attr.startswith("test"):
                if cls.attr in classes[owner] or (owner, cls.attr) in attached:
                    raise ValueError(f"Duplicate test {owner}.{cls.attr} at {path}:{cls.lineno}")
                attached.add((owner, cls.attr))
        if not isinstance(cls, ast.ClassDef):
            continue
        bases = {base.id if isinstance(base, ast.Name) else base.attr
                 for base in cls.bases if isinstance(base, (ast.Name, ast.Attribute))}
        tests = declared_methods(path, cls)
        for base in bases:
            tests.update(classes.get(base, ()))
        if cls.name in classes and (tests or classes[cls.name]):
            raise ValueError(f"Duplicate test class {cls.name} at {path}:{cls.lineno}")
        classes[cls.name] = tests
        if bases & cases:
            cases.add(cls.name)
    # Mixins supply methods but only concrete TestCase identities execute.
    # Native discovery also contributes imported bases and generated methods.
    return {f"{cls}.{method}" for cls, methods in classes.items() if cls in cases for method in methods}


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
    for path in directory.rglob(PATTERN):
        module = ".".join(path.relative_to(directory).with_suffix("").parts)
        required.update(f"{module}.{name}" for name in definitions(path))
    suite = RequiredLoader(required).discover(str(directory), pattern=PATTERN)
    result = unittest.TextTestRunner(verbosity=2, resultclass=Execution).run(suite)
    missing = required - result.passed
    if missing:
        print("Required examples without a passing result:", *sorted(missing), sep="\n", file=sys.stderr)
    return bool(required and result.wasSuccessful() and not missing and not result.skipped
                and not result.expectedFailures and result.testsRun == len(result.passed))


if __name__ == "__main__":
    sys.exit(0 if check(Path(sys.argv[1])) else 1)
