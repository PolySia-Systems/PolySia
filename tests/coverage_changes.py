"""Report lexical Python declarations, Node titles and collected browser cases for review."""

import ast
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import re
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile

from .required_unittest import sources, test_name


def python_declarations(source):
    """Keep alternatives and body changes visible without importing either revision."""
    declarations = {}

    class Visitor(ast.NodeVisitor):
        owner = ""

        def visit_ClassDef(self, node):
            parent = self.owner
            self.owner += node.name + "."
            self.generic_visit(node)
            self.owner = parent

        def visit_FunctionDef(self, node):
            if test_name(node.name):
                digest = sha256(ast.dump(node).encode()).hexdigest()
                declarations.setdefault(self.owner + node.name, []).append(digest)

        visit_AsyncFunctionDef = visit_FunctionDef

    Visitor().visit(ast.parse(source))
    return declarations


def browser_cases(suites, parents=()):
    for suite in suites:
        path = (*parents, suite["title"])
        for spec in suite["specs"]:
            for test in spec["tests"]:
                yield (spec["file"], *path, spec["title"], test["projectId"]), tuple(sorted(spec["tags"]))
        yield from browser_cases(suite.get("suites", []), path)


def inventory(root, cli):
    cases = {}
    for folder in ("tests", "tools/tests"):
        for path, _ in sources(root / folder):
            for name, bodies in python_declarations(path.read_bytes()).items():
                cases[path.relative_to(root).as_posix(), name] = bodies
    browser = root / "tests/browser"
    for path in browser.glob("*.test.js"):
        for name in re.findall(r'^test\("([^"\\]+)",', path.read_text(encoding="utf-8"), re.MULTILINE):
            cases[path.name, name] = ()
    result = subprocess.run(["node", str(cli), "test", "--list", "--grep", ".*",
                             "--grep-invert", "(?!)", "--reporter=json"],
                            cwd=browser, check=True, stdout=subprocess.PIPE, timeout=60)
    receipt = json.loads(result.stdout)
    if receipt["errors"] or not receipt["suites"]:
        raise ValueError("Incomplete Playwright discovery")
    for identity, tags in browser_cases(receipt["suites"]):
        if identity in cases:
            raise ValueError(f"Duplicate browser case {identity}")
        cases[identity] = tags
    return cases


def changes(before, after):
    for key in sorted(before.keys() | after.keys()):
        if before.get(key) != after.get(key):
            yield key, before.get(key), after.get(key)


def revision(ref, browser):
    sha = subprocess.check_output(["git", "rev-parse", "--verify", "--end-of-options", ref + "^{commit}"],
                                  text=True).strip()
    archive = subprocess.check_output(["git", "archive", "--format=zip", sha, "tests", "tools/tests"])
    with TemporaryDirectory(dir=browser) as directory:
        with ZipFile(BytesIO(archive)) as source:
            source.extractall(directory)
        cases = inventory(Path(directory), browser / "node_modules/@playwright/test/cli.js")
    print(sha, len(cases), "source and collected identities (Python declarations, Node titles, Playwright cases)")
    return sha, cases


if __name__ == "__main__":
    base, head, directory = sys.argv[1:]
    old, before = revision(base, Path(directory).resolve())
    new, after = revision(head, Path(directory).resolve())
    for key, previous, current in changes(before, after):
        print("REVIEW", key, previous, "->", current)
    print("Independently map removals, renames, exclusions and changed guarantees.")
    print("Reconcile explicit and inherited cases with native results. Reject dynamic registration or selection.")
    print("Inspect assertions, fixtures, conditions, selection, validators and workflow:")
    print("git diff --find-renames", old, new)
    subprocess.run(["git", "diff", "--find-renames", "--stat", old, new], check=True)
