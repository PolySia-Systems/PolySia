"""Report lexical Python declarations and native Node cases for review."""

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

from .required_unittest import test_name


def python_declarations(source, *, support=False):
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
            if support or test_name(node.name):
                digest = sha256(ast.dump(node).encode()).hexdigest()
                declarations.setdefault(self.owner + node.name, []).append(digest)
            if support:
                # The residual tree covers imports, class bases, guards and fixture constants.
                node.body = []
                node.decorator_list = []

        visit_AsyncFunctionDef = visit_FunctionDef

    tree = ast.parse(source)
    Visitor().visit(tree)
    if support:
        declarations["<module>"] = sha256(ast.dump(tree).encode()).hexdigest()
    return declarations


def host_cases(root):
    folder = root / "tests/host"
    cases = {}
    for path in sorted(folder.glob("*.test.js")):
        source = path.read_text(encoding="utf-8")
        for title, plan in re.findall(r'\btest\("([^"\\]+)", \{plan:([1-9]\d*)[,}]', source):
            identity = ("tests/host/" + path.name, title)
            if identity in cases:
                raise ValueError(f"Duplicate native host case {identity}")
            cases[identity] = int(plan)
    return cases


def browser_inputs(root):
    # Include complete bodies, shared fixtures and selection rules even for identical titles.
    ui = root / "frontend"
    files = [*(ui / "tests").rglob("*"), *ui.glob("*.config.*"), *ui.glob("package*.json"),
             *(ui / "generator").glob("*.mjs"), *(root / "tests/ci").glob("*")]
    return {(p.relative_to(root).as_posix(), "browser or CI input"): sha256(p.read_bytes()).hexdigest()
            for p in files if p.is_file()}


def inventory(root):
    cases = host_cases(root) | browser_inputs(root)
    for folder in ("tests", "tools/tests"):
        for path in (root / folder).rglob("*.py"):
            for name, bodies in python_declarations(path.read_bytes(), support=True).items():
                cases[path.relative_to(root).as_posix(), name] = bodies
    for path in (root / "tests/host").rglob("*"):
        if path.suffix in {".js", ".cjs", ".mjs", ".json"} and "node_modules" not in path.parts:
            # A file digest catches changes outside a test too. Names are review hints only.
            source = path.read_bytes()
            names = re.findall(r"^(?:export )?(?:async )?function (\w+)", source.decode("utf-8"), re.M)
            label = ", ".join(names) or "host source"
            cases[path.relative_to(root).as_posix(), label] = sha256(source).hexdigest()
    for path in (root / "tools/tests").rglob("*.ps1"):
        cases[path.relative_to(root).as_posix(), "launcher fixture"] = sha256(path.read_bytes()).hexdigest()
    return cases


def changes(before, after):
    for key in sorted(before.keys() | after.keys()):
        if before.get(key) != after.get(key):
            yield key, before.get(key), after.get(key)


def changed_fields(before, after, path=""):
    """Identify changed JSON fields without exposing their values in public logs."""
    if isinstance(before, dict) and isinstance(after, dict):
        for key in sorted(before.keys() | after.keys()):
            field = path + "/" + key.replace("~", "~0").replace("/", "~1")
            if key not in before or key not in after:
                yield field
            else:
                yield from changed_fields(before[key], after[key], field)
    elif isinstance(before, list) and isinstance(after, list) and len(before) == len(after):
        for index, (old, new) in enumerate(zip(before, after)):
            yield from changed_fields(old, new, f"{path}/{index}")
    elif type(before) is not type(after) or before != after:
        yield path


def revision(ref):
    sha = subprocess.check_output(["git", "rev-parse", "--verify", "--end-of-options", ref + "^{commit}"],
                                  text=True).strip()
    archive = subprocess.check_output(["git", "-c", "core.autocrlf=false", "archive", "--format=zip", sha,
                                       "tests", "tools/tests", "frontend", "contracts"])
    with TemporaryDirectory() as directory:
        with ZipFile(BytesIO(archive)) as source:
            source.extractall(directory)
        cases = inventory(Path(directory))
        contracts = {p.name: json.loads(p.read_bytes()) for p in (Path(directory) / "contracts").glob("*.json")}
    print(sha, len(cases), "reviewed inputs and test declarations")
    return sha, cases, contracts


if __name__ == "__main__":
    base, head = sys.argv[1:]
    old, before, previous_contracts = revision(base)
    new, after, current_contracts = revision(head)
    for field in changed_fields(previous_contracts, current_contracts):
        print("REVIEW contract", json.dumps(field))
    touched = {}
    for (path, name), previous, current in changes(before, after):
        action = "added" if previous is None else "removed" if current is None else "changed"
        if isinstance(previous, int) or isinstance(current, int):
            action += f" plan {previous} -> {current}"
        if name == "host source" and path.endswith(".test.js"):
            titles = {title for (file, title), count in before.items()
                      if file == path and isinstance(count, int) and after.get((file, title)) == count}
            name = ", ".join(sorted(titles)) or name
        touched.setdefault(path, []).append(f"{name} ({action})")
    for path, entries in touched.items():
        print("REVIEW", path, json.dumps(entries))
    # Git renders the source diff in the review. Do not copy fixture bodies into public logs.
    subprocess.run(["git", "diff", "--no-ext-diff", "--no-color", "--stat", old, new,
                    "--", "contracts/", "frontend/tests", "frontend/playwright.config.ts",
                    "frontend/vite.config.ts", "tests/ci"], check=True)
    print("Independently map removals, renames, exclusions and changed guarantees.")
    print("Reconcile explicit and inherited cases with native results. Reject dynamic registration or selection.")
    print("Inspect assertions, fixtures, conditions, selection, validators and workflow:")
    print("git diff --find-renames", old, new)
    subprocess.run(["git", "diff", "--find-renames", "--stat", old, new], check=True)
