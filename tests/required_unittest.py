"""Verify registration, discovery and outcomes while unittest owns execution."""

import inspect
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


class Registrations:
    """Watch actual bindings while unittest imports local tests.

    Observe between instructions so a registration loop cannot silently replace
    its earlier case. Only methods contributing to a collected MRO matter.
    This does not evaluate source, replace class construction or trace test runs.
    """

    def __init__(self, directory):
        self.files = {str(path) for path in directory.rglob("*.py") if str(path) != __file__}
        self.classes = {}
        self.methods = {}

    def observe(self, owner, namespace, location):
        recorded = self.methods.setdefault(owner, {})
        for name, value in namespace.items():
            if test_name(name) and (callable(value) or isinstance(value, classmethod)):
                # Retain each distinct callable even if a later write restores
                # the first binding. Reobserving the same object is harmless.
                recorded.setdefault((name, id(value)), (value, location))

    def discover(self, loader, directory):
        monitor = sys.monitoring
        tool = next((i for i in (3, 4) if monitor.get_tool(i) is None), None)
        if tool is None:
            raise RuntimeError("No free CPython monitoring slot for test discovery")
        watched = set()

        def start(code, offset):
            if code.co_filename in self.files and code not in watched:
                monitor.set_local_events(tool, code, monitor.events.INSTRUCTION)
                watched.add(code)

        monitor.use_tool_id(tool, "unittest registrations")
        try:
            monitor.register_callback(tool, monitor.events.PY_START, start)
            monitor.register_callback(tool, monitor.events.INSTRUCTION, self.update)
            monitor.set_events(tool, monitor.events.PY_START)
            return loader.discover(str(directory), pattern=PATTERN)
        finally:
            # Before 3.14, freeing an ID did not clear callbacks or local events.
            monitor.set_events(tool, 0)
            for code in watched:
                monitor.set_local_events(tool, code, 0)
            for event in (monitor.events.INSTRUCTION, monitor.events.PY_START):
                monitor.register_callback(tool, event, None)
            monitor.free_tool_id(tool)

    def update(self, code, offset):
        frame = sys._getframe(1)
        module = frame.f_globals["__name__"]
        location = f"{code.co_filename}:{frame.f_lineno}"
        local = frame.f_locals
        if "__qualname__" in local:
            self.observe((module, local["__qualname__"]), local, location)
            return
        # A factory may populate a class before exporting it. Temporary loop
        # aliases are not distinct cases. Reconcile exported class objects.
        scopes = (local,) if local is frame.f_globals else (local, frame.f_globals)
        for scope in scopes:
            for cls in scope.values():
                if isinstance(cls, type) and cls.__module__ == module:
                    self.observe((module, cls.__qualname__), vars(cls), location)
                    if scope is frame.f_globals and issubclass(cls, unittest.TestCase):
                        self.classes.setdefault(cls, location)

    def verify(self, loader):
        for cls, site in self.classes.items():
            if cls.__module__ in loader.modules and cls not in loader.cases and not inspect.isabstract(cls):
                raise ValueError(f"Duplicate or removed test class {cls.__qualname__} from {site}")
        for cls in loader.cases:
            for base in cls.__mro__:
                owner = (base.__module__, base.__qualname__)
                for (name, _), (value, site) in self.methods.get(owner, {}).items():
                    # A class decorator can wrap the installed method in place.
                    current = vars(base).get(name)
                    if inspect.unwrap(current, stop=lambda fn: fn is value) is not value:
                        raise ValueError(f"Duplicate or removed test {owner}.{name} from {site}")


class RequiredLoader(unittest.TestLoader):
    def __init__(self):
        super().__init__()
        self.modules = {}
        self.cases = set()
        self.required = set()

    def loadTestsFromModule(self, module, *args, **kwargs):
        self.modules[module.__name__] = Path(module.__file__).resolve()
        return super().loadTestsFromModule(module, *args, **kwargs)

    def getTestCaseNames(self, cls):
        # Record obligations before any parent filter or suite factory runs.
        self.cases.add(cls)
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
    registrations = Registrations(directory)
    suite = registrations.discover(loader, directory)
    for path, module in paths:
        if loader.modules.get(module) != path:
            print(f"Required module missing from discovery: {module}", file=sys.stderr)
            return False
    registrations.verify(loader)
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
