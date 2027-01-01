"""Run local diagnostics for an edit. Only the full protected job qualifies a release."""

import argparse
import ast
from collections import defaultdict
from functools import cache
import hashlib
from importlib.util import find_spec
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile


ROOT = Path(__file__).resolve().parents[1]
UI = ROOT / "frontend"
GUIDANCE = {"AGENTS.md", "PRODUCT.md", "DESIGN.md", "docs/capabilities.md", "POLYSIA_EXECUTION_SETUP.md", ".codex/config.toml",
            *(path.relative_to(ROOT).as_posix() for path in (ROOT / ".codex/agents").glob("polysia-*.toml"))}
ROUTING = {p for p in GUIDANCE if p.startswith(".codex/")} | {"POLYSIA_EXECUTION_SETUP.md"}
ENTRY = {"docs/acceptance.md", "docs/project-state.md", "docs/architecture.md",
         "docs/recovery.md", "docs/technical-baseline.md",
         "docs/product-interaction-requirements.md", "POLYSIA_MASTER_PLAN.md", "README.md"}
NOTICE = "frontend/LICENSE.shadcn.md"
INCOMPLETE = "unknown, shared or removed input"
NEEDS_TARGET = "installed browser evidence required"
PYTHON = (sys.executable, "-B", "-m", "tests.required_unittest")
NPM = "npm.cmd" if os.name == "nt" else "npm"


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT, timeout=60)


def names(*args):
    return set(git(*args).decode().rstrip("\0").split("\0")) - {""}


def snapshot():
    head = git("rev-parse", "HEAD").decode().strip()
    base = git("merge-base", "origin/main", head).decode().strip()
    changes = names("diff", "--name-only", "--no-renames", "-z")
    changes |= names("diff", "--cached", "--name-only", "--no-renames", "-z", head)
    changes |= names("ls-files", "-o", "--exclude-standard", "-z")
    branch = names("diff", "--name-only", "--no-renames", "-z", base, head)
    digest = hashlib.sha256(git("ls-files", "-s", "-z"))
    for name in sorted(changes):
        path = ROOT / name
        if path.is_symlink() or not path.resolve().is_relative_to(ROOT):
            raise ValueError("Untrusted path")
        digest.update(os.fsencode(name) + b"\0")
        digest.update(hashlib.sha256(path.read_bytes()).digest() if path.is_file() else b"-")
    return head, base, changes, branch, digest.digest()


def affected(edges, edits):
    result = set(edits)
    pending = list(result)
    while pending:
        for consumer in edges.get(pending.pop(), ()):
            if consumer not in result:
                result.add(consumer)
                pending.append(consumer)
    return result


def python_graph():
    paths = {p.relative_to(ROOT).as_posix() for folder in ("polysia", "tools", "tests")
             for p in (ROOT / folder).rglob("*.py")}
    modules = {p[:-3].replace("/", ".").removesuffix(".__init__"): p for p in paths}
    modules.update({Path(p).stem: p for p in paths if Path(p).parent == Path("tools")})
    edges = defaultdict(set)
    platform = set()
    for path in paths:
        body = (ROOT / path).read_bytes()
        for node in ast.walk(ast.parse(body, filename=path)):
            if isinstance(node, ast.Import):
                imports = [n.name for n in node.names]
            elif isinstance(node, ast.ImportFrom):
                prefix = (node.module or "") if not node.level else ".".join(
                    [*Path(path).parts[:-node.level], *([node.module] if node.module else [])])
                imports = [prefix, *(prefix + "." + n.name for n in node.names)]
            else:
                continue
            for name in imports:
                if name in modules:
                    edges[modules[name]].add(path)
                elif name in sys.stdlib_module_names and find_spec(name) is None:
                    platform.add(path)
    # Every database fixture depends on the same target guard. Propagate its
    # actual imports, including aliases and lazy imports, never source text.
    if "tests.qa_database" not in modules:
        raise ValueError("Missing database target guard")
    return edges, affected(edges, {modules["tests.qa_database"]}), platform


def browser_graph():
    # A stale generated SDK must never narrow the browser selection.
    engines = json.loads((ROOT / "tests/host/package.json").read_text(encoding="utf-8"))["engines"]
    for name, executable in (("node", "node"), ("npm", NPM)):
        version = subprocess.check_output([executable, "--version"], text=True, timeout=10).strip()
        if version.removeprefix("v") != engines[name]:
            raise ValueError(f"Use {name} {engines[name]} for the frontend dependency graph")
    subprocess.run(["node", "generator/generate.mjs", "--verify"], cwd=UI, timeout=30, check=True)
    # Native suites also import test fixtures and load production modules through Vite.
    files = sorted(p.relative_to(UI).as_posix() for p in (UI / "tests").glob("*.ts*"))
    command = ["node", "node_modules/dependency-cruiser/bin/dependency-cruiser.mjs",
               "--config", ".dependency-cruiser.mjs", "--output-type", "json", "src", *files]
    graph = json.loads(subprocess.check_output(command, cwd=UI, timeout=90))
    edges = defaultdict(set)
    for path in files:
        # Vite substitutions are resolved at build time, outside the ESM graph.
        for entry in re.findall(r'resolve\(\s*"((?:tests|src)/[\w./-]+)"', (UI / path).read_text(encoding="utf-8")):
            edges["frontend/" + entry].add("frontend/" + path)
    native_import = re.compile(r"""(?:\bfrom\s+|\b(?:import|ssrLoadModule)\(\s*)["']"""
                               r"""((?:/src/|\.\.?/)[\w./-]+\.tsx?)["']""")
    for harness in (UI / "tests").glob("*.mjs"):
        for entry in native_import.findall(harness.read_text(encoding="utf-8")):
            target = UI / entry[1:] if entry.startswith("/") else harness.parent / entry
            edges[target.resolve().relative_to(ROOT).as_posix()].add(harness.relative_to(ROOT).as_posix())
    for module in graph["modules"]:
        for dep in module["dependencies"]:
            if dep.get("couldNotResolve"):
                raise ValueError("Incomplete import graph. Check imports and run npm run contracts in frontend")
            edges["frontend/" + dep["resolved"]].add("frontend/" + module["source"])
    return edges


ARCHITECTURE = ("root", *PYTHON, "tests", "test_architecture.py")
UI_STYLES = {"frontend/src/components/theme.css", "frontend/src/workspace/premier.css"}
UI_RULES = {"frontend/index.html", "frontend/.dependency-cruiser.mjs", "frontend/.oxlintrc.json", "frontend/tsconfig.json",
            "frontend/tsconfig.app.json", "frontend/tsconfig.substitution.json", "frontend/vite.config.ts",
            "frontend/package.json", "frontend/package-lock.json", "frontend/tests/architecture.mjs"}


def architecture_due(edits):
    return bool(edits & {"tests/test_architecture.py", "pyproject.toml", "uv.lock"}
                or any(p.startswith("polysia/") and p.endswith(".py") for p in edits))


def verify_python():
    import tomllib
    project = tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))
    required = project["project"]["requires-python"]
    if required != "==" + ".".join(map(str, sys.version_info[:3])):
        raise ValueError("Use the locked Python " + required)
    from importlib.metadata import PackageNotFoundError, version
    try:
        if "grimp==" + version("grimp") in project["dependency-groups"]["test"]:
            return
    except PackageNotFoundError:
        pass
    raise ValueError("Install the locked test group including Grimp before checking architecture")


def removed_consumers(edits, base, head):
    missing = {p for p in edits if p.endswith(".md") and not (ROOT / p).is_file()}
    if not missing:
        return set()
    # Check historic readers as well as today's checked-out files. Unknown reads widen scope.
    consumers = set()
    for path in missing:
        for revision in dict.fromkeys((base, head, None)):
            args = ["git", "grep", "-IlzF", "-e", Path(path).name, *([revision] if revision else []), "--"]
            found = subprocess.run(args, cwd=ROOT, capture_output=True, timeout=30)
            if found.returncode not in (0, 1):
                raise ValueError("Cannot verify removed guide consumers")
            consumers.update(name.removeprefix((revision or "") + ":")
                             for name in found.stdout.decode().split("\0") if name)
    return consumers - missing


def select(edits, *, branch=frozenset()):
    # Git owns outstanding impact. A local hint can prioritize a failed command,
    # but losing that hint or touching another file cannot retire target work.
    python, browser = cache(python_graph), cache(browser_graph)
    commands, consumers, pending = plan(edits, python, browser)
    if branch - edits:
        pending.update(plan(branch - edits, python, browser)[2])
    return commands, consumers, pending


def plan(edits, python_graph, browser_graph):
    commands = [ARCHITECTURE] if architecture_due(edits) else []
    pending = set()
    consumers = set()
    py = {p for p in edits if p.startswith(("tests/", "polysia/", "tools/")) and p.endswith(".py")}
    ui = {p for p in edits if p.startswith(("frontend/src/", "frontend/tests/")) and p.endswith((".ts", ".tsx"))}
    docs = {p for p in edits if p.lower().endswith(".md") and p != NOTICE}
    other = edits - py - ui - docs - GUIDANCE - UI_STYLES - {NOTICE}
    theme = bool(edits & UI_STYLES)
    if docs or NOTICE in edits:
        commands.append(("root", "git", "diff", "--check", "HEAD"))
        commands.append(("root", "git", "diff", "--cached", "--check"))
    if docs or edits & GUIDANCE:
        pending.add("review instructions, links and obligations")
        if edits & ROUTING:
            pending.add("confirm effective assignment and review routes in the client")
        if py:
            py.add("tools/tests/test_guidance.py")
        else:
            commands.append(("root", *PYTHON, "tools/tests", "test_guidance.py"))
    if py:
        edges, installed, platform = python_graph()
        impact = affected(edges, py)
        consumers |= impact - py
        cases = {p for p in impact if Path(p).parent.as_posix() in ("tests", "tools/tests")
                 and re.fullmatch(r"test\w*\.py", Path(p).name)}
        local = cases - installed - platform
        for path in (cases & platform) - installed:
            pending.update((INCOMPLETE, "Linux Python suite " + path))
        if impact & installed:
            pending.add("installed Python fixtures")
        # A local test for one owner cannot cover an unrelated fixture or entry point.
        for path in sorted(py):
            if not (affected(edges, {path}) & local):
                target = "verified target" if path in installed else "full qualification"
                pending.add(f"no local Python suite for {path} ({target})")
                pending.add(INCOMPLETE)
            if path.endswith("/__init__.py") or path.startswith("tests/required_"):
                other.add(path)
        if ARCHITECTURE in commands:
            local.discard("tests/test_architecture.py")
        direct = py.union(*(edges.get(p, set()) for p in py))
        for folder in ("tests", "tools/tests"):
            for group in (local & direct, local - direct):
                modules = sorted(Path(p).name for p in group if Path(p).parent.as_posix() == folder)
                if modules:
                    commands.append(("root", *PYTHON, folder, *modules))
    prepared = False
    suites = []
    product = any(p.startswith("frontend/src/") for p in ui)
    rules = edits & UI_RULES
    if product or theme or rules:
        suites.extend(("lint", "architecture"))
    if ui or theme or rules - {"frontend/tests/architecture.mjs"}:
        try:
            edges = browser_graph()
        except (ValueError, OSError, subprocess.SubprocessError) as error:
            edges = {}
            pending.update((INCOMPLETE, f"unverified frontend graph ({error})"))
            theme = True
        impact = affected(edges, ui)
        consumers |= impact - ui
        spec_paths = {p for p in impact if re.fullmatch(r"frontend/tests/[\w.-]+\.spec\.ts", p)}
        uncovered = theme or bool(rules - {"frontend/tests/architecture.mjs"}) or any(not affected(edges, {path}) & spec_paths for path in ui)
        specs = {Path(p).name for p in spec_paths}
        partitions = json.loads((UI / "tests/partitions.json").read_text())
        local = specs.difference(partitions.values())
        for mode, file in partitions.items():
            if file in specs:
                pending.update((NEEDS_TARGET, f"{mode} on verified target ({file})"))
        # Installed TypeScript still needs lint when a local journey supplies the build.
        if NEEDS_TARGET in pending:
            suites.append("lint")
        if any(p.startswith("frontend/src/") for p in ui):
            pending.add("application wiring and installed journeys")
        component = "components.spec.ts"
        browser = sorted(local - {component})
        required = ("frontend", NPM, "run", "required", "--")
        if uncovered:
            pending.add("unmapped browser consumer, controlled partition required")
            commands.extend([("frontend", NPM, "run", "build"), (*required, "controlled")])
        elif component in local:
            # One generation for both hosts. Fail on the minimal host before bundling.
            commands.append(("frontend", NPM, "run", "contracts"))
            commands.append((*required, "selected", component))
            if browser or NOTICE in edits:
                commands.append(("frontend", NPM, "run", "compile"))
            else:
                commands.append(("frontend", "node", "node_modules/typescript/bin/tsc", "-b"))
        elif browser or NOTICE in edits:
            commands.append(("frontend", NPM, "run", "build"))
        else:
            commands.append(("frontend", NPM, "run", "typecheck"))
        prepared = True
        if browser and not uncovered:
            commands.append((*required, "selected", *browser))
    elif NOTICE in edits:
        # scripts/notices.mjs includes this Markdown in the shipped bundle.
        commands.append(("frontend", NPM, "run", "build"))
        prepared = True
    # Resolve the package's native checks and prepare their shared inputs once.
    native = {p for p in consumers if p.startswith("frontend/tests/") and p.endswith(".mjs")}
    if native or any(p.startswith("frontend/tests/") and p.endswith(".mjs") for p in other):
        scripts = json.loads((UI / "package.json").read_text())["scripts"]
        for name, script in scripts.items():
            for suite in re.findall(r"node \.\./tests/host/required-host\.js (tests/[\w.-]+\.mjs)\b", script):
                path = "frontend/" + suite
                if path in other or path in native:
                    other.discard(path)
                    suites.append(name)
        # Installed sample consumers read the verified pipeline's stdin. Running
        # a browser reporter or a host test cannot supply that input.
        for path in sorted(other):
            if re.fullmatch(r"frontend/tests/installed-[\w.-]+\.mjs", path):
                workflow = (ROOT / "tests/ci/backend.sh").read_text(encoding="utf-8")
                if f"node {path.removeprefix('frontend/')}" in workflow:
                    pending.update((NEEDS_TARGET, f"installed samples on verified target ({path})"))
                    other.remove(path)
    wire = any(p.startswith(("contracts/", "frontend/generator/")) for p in other)
    if wire:
        if "contracts/polysia.openapi.json" in other:
            commands.insert(0, ("root", sys.executable, "-B", "-m", "polysia.api.export", "--check"))
        suites.extend(("lint", "architecture", "verify-contracts"))
        if not prepared:
            commands.append(("frontend", NPM, "run", "typecheck"))
        # The generator fingerprints all its sibling modules. Shared schema,
        # dependency and unrelated edits still widen the check independently.
        other -= {p for p in other if re.fullmatch(r"frontend/generator/[\w.-]+\.mjs", p)}
        # Storage and recovery contracts still need the host checks.
        other.discard("contracts/polysia.openapi.json")
        pending.add("installed samples and shipped contract consumers")
    elif not prepared and any(name != "verify-browser" for name in suites):
        commands.append(("frontend", NPM, "run", "contracts"))
    if any(p.startswith(("frontend/tests/", "frontend/playwright.")) for p in other | ui
           if p.endswith((".mjs", ".config.ts", "/required.ts", "/partitions.json"))):
        suites.append("verify-browser")
        other |= ui
    early = product or theme or bool(rules) or (wire and bool(ui))
    if early:
        commands = [("frontend", NPM, "run", "compile") if c[-1] == "build" else
                    ("frontend", "node", "node_modules/typescript/bin/tsc", "-b") if c[-1] == "typecheck"
                    else c for c in commands]
        if not any(c[-1] == "contracts" for c in commands):
            suites = ["contracts", *suites]
        if any("/generated/" in p or "/platform/transport/" in p for p in consumers | ui) or any(
                any("/generated/" in dep and p in readers for dep, readers in edges.items()) for p in ui):
            suites.append("verify-contracts")
    if suites:
        index = next((i for i, c in enumerate(commands) if c[0] == "frontend"), len(commands))
        if index < len(commands) and commands[index][-1] in ("build", "contracts", "typecheck"):
            index += 1
        commands[index:index] = [("frontend", NPM, "run", name) for name in suites]
    # Guidance checks catch missing entries and dangling links even after removal.
    # Unknown removals, including nested overrides, still need broad coverage.
    guides = {p for p in docs if p in ENTRY | GUIDANCE or p.startswith("docs/")
              or re.fullmatch(r"\.agents/skills/[^/]+/SKILL\.md", p)}
    if other or any(not (ROOT / p).is_file() for p in edits - guides):
        pending.add(INCOMPLETE)
        if not py:
            _, installed, platform = python_graph()
        full = ("root", *PYTHON, "tools/tests")
        commands.append(("root", "node", "tests/host/required-host.js"))
        commands.append(full)
        # Promote a focused operator check in place instead of executing it twice.
        available = {p.relative_to(ROOT).as_posix() for p in (ROOT / "tools/tests").glob("test*.py")}
        blocked = available & (installed | platform)
        if blocked:
            pending.add("Linux qualification for " + ", ".join(sorted(blocked)))
            available -= blocked
            if not available:
                raise ValueError("No portable operator checks")
        suite = (*full, *sorted(Path(p).name for p in available)) if blocked else full
        commands = [suite if c[:len(full)] == full else c for c in commands]
    return list(dict.fromkeys(commands)), consumers, pending


def run_stage(command, cwd):
    # Bound diagnostics and only terminate children of the process we started.
    with subprocess.Popen(command, cwd=cwd, start_new_session=os.name != "nt") as child:
        try:
            child.wait(timeout=900)
        except subprocess.TimeoutExpired:
            if os.name == "nt":
                subprocess.run(["taskkill", "/T", "/F", "/PID", str(child.pid)], timeout=15, check=False)
            else:
                import signal
                os.killpg(child.pid, signal.SIGKILL)
            raise
        return child


def write_hint(record, value):
    with tempfile.NamedTemporaryFile(dir=record.parent, delete=False, mode="w") as f:
        json.dump(value, f)
    try:
        os.replace(f.name, record)
    finally:
        Path(f.name).unlink(missing_ok=True)


def safe_path(p):
    return (isinstance(p, str) and re.fullmatch(r"[a-zA-Z0-9_./@-]+", p)
            and not p.startswith(("/", "-")) and ".." not in p.split("/"))


def progress(record):
    if not record.is_file():
        return {}
    try:
        value = json.loads(record.read_text())
        if isinstance(value, dict) and isinstance(value.get("head"), str) and re.fullmatch("[0-9a-f]{40}", value["head"]):
            if (set(value) == {"head", "base", "branch"} and isinstance(value["branch"], str)
                    and isinstance(value["base"], str) and re.fullmatch("[0-9a-f]{40}", value["base"])):
                return value
            if (set(value) == {"head", "command", "edits"} and isinstance(value.get("edits"), list) and value["edits"] and all(map(safe_path, value["edits"]))
                    and isinstance(value.get("command"), list) and value["command"]
                    and all(isinstance(s, str) for s in value["command"])):
                return value
    except (ValueError, OSError):
        pass
    print("Invalid progress record. Prior coverage unknown. Full Repository check required.")
    return None


def delta(since, head, base, checkpoint):
    if not re.fullmatch("[0-9a-f]{40}", since):
        raise ValueError("--since requires a full local commit ID")
    branch = git("symbolic-ref", "--short", "HEAD").decode().strip()
    if (checkpoint != dict(head=since, base=base, branch=branch)
            or git("merge-base", since, head).decode().strip() != since):
        raise ValueError("No matching clean local checkpoint on this branch. Omit --since.")
    return names("diff", "--name-only", "--no-renames", "-z", since, head)


def check(preview, since=None):
    if any(key.startswith(("POLYSIA_TEST_", "POLYSIA_SAMPLE_", "POLYSIA_RECOVERY_")) or
           key.endswith("_TEST_DB") or key == "GITHUB_ACTIONS" for key in os.environ):
        raise ValueError("Use a local shell without fixture or CI overrides")
    before = snapshot()
    head, base, dirty, branch, _ = before
    record = Path(git("rev-parse", "--absolute-git-dir").decode().strip()) / "polysia-check.json"
    hint = progress(record)
    previous = hint if hint and "command" in hint else {}
    print(f"PARTIAL local feedback at {head[:10]} | {len(branch)} branch paths since {base[:10]}")
    # Select from Git first. Failed work may widen this scope, never replace it.
    edits = (dirty or branch).copy()
    if hint is None:
        edits |= branch
    elif since and not previous:
        edits = dirty | delta(since, head, base, hint)
        if any(not p.startswith(("frontend/src/", "frontend/tests/", "docs/", "polysia/", "tests/"))
               or p in GUIDANCE or p.endswith((".mjs", ".json", ".config.ts")) for p in edits):
            edits |= branch
    elif since:
        edits |= branch
    if previous:
        print("Previous incomplete run:", previous["head"][:10])
        if previous["head"] == head:
            edits |= set(previous["edits"])
        else:
            print("Changed revision. Discarding priorities and checking accumulated changes.")
            edits |= branch | set(previous["edits"])
    if not edits and not branch:
        if hint is None:
            return 2
        print("No applicable edit. No checks ran. Qualification unchanged.")
        return 0
    if not all(map(safe_path, edits)):
        raise ValueError("Unrecognized path")
    removed = removed_consumers(edits | branch, base, head)
    if removed:
        edits |= branch | removed
    # Run the cheapest prerequisite before parsing consumers. Never execute stored commands.
    ran = []
    if architecture_due(edits | (branch if since else set())) and not preview:
        verify_python()
        write_hint(record, dict(head=head, edits=sorted(edits), command=list(ARCHITECTURE)))
        result = run_stage(list(ARCHITECTURE[1:]), ROOT)
        if result.returncode:
            print("Incomplete. Reproduce in root with", subprocess.list2cmdline(ARCHITECTURE[1:]))
            return result.returncode
        ran.append(ARCHITECTURE)
    if not preview and any(p.startswith(("frontend/src/", "frontend/tests/", "frontend/generator/"))
                           and p.endswith((".ts", ".tsx", ".css", ".mjs")) for p in edits):
        generate = ("frontend", NPM, "run", "contracts")
        write_hint(record, dict(head=head, edits=sorted(edits), command=list(generate)))
        result = run_stage(list(generate[1:]), UI)
        if result.returncode:
            return result.returncode
        ran.append(generate)
    commands, consumers, pending = select(edits, branch=branch)
    if removed:
        pending.add(INCOMPLETE)
    if since and INCOMPLETE in pending and branch - edits:
        edits |= branch
        commands, consumers, pending = select(edits)
    if hint is None:
        pending.add(INCOMPLETE)
    if edits:
        print("Owners:", ", ".join(sorted(edits)))
    if consumers:
        print("Affected:", ", ".join(sorted(consumers)[:12]), f"({len(consumers)} paths)")
    if pending:
        print("Repository check still required for", ", ".join(sorted(pending)))
    if not commands:
        if not edits:
            print("No new changes since the local checkpoint. Full Repository check remains required.")
        else:
            print("No safe local execution. Use the verified Repository check.")
        return 0 if preview else 2
    if previous.get("head") == head:
        # Keep setup ahead of dependent commands. Never execute stored arguments.
        for command in commands:
            if "selected" in command and list(command) == previous["command"]:
                # If pages failed, defer the component without moving pages before compile.
                earlier = next(c for c in commands if "selected" in c)
                if earlier != command:
                    commands.remove(earlier)
                    commands.append(earlier)
                break
            if command != ARCHITECTURE and command[:1 + len(PYTHON)] == ("root", *PYTHON) and list(command) == previous["command"]:
                index = next(i for i, c in enumerate(commands)
                             if c[:1 + len(PYTHON)] == ("root", *PYTHON) and c != ARCHITECTURE)
                commands.insert(index, commands.pop(commands.index(command)))
                break
    if ("frontend", NPM, "run", "contracts") in ran:
        commands = [("frontend", NPM, "run", "compile") if c[-1] == "build" else
                    ("frontend", "node", "node_modules/typescript/bin/tsc", "-b") if c[-1] == "typecheck"
                    else c for c in commands]
    for directory, *command in commands:
        print(directory, ">", subprocess.list2cmdline(command))
    if preview:
        return 0
    for directory, *command in commands:
        if (directory, *command) in ran:
            continue
        write_hint(record, dict(head=head, edits=sorted(edits), command=[directory, *command]))
        print("Running", subprocess.list2cmdline(command), flush=True)
        result = run_stage(command, ROOT if directory == "root" else UI)
        if result.returncode:
            print("Incomplete. Reproduce in", directory, "with", subprocess.list2cmdline(command))
            return result.returncode
    if snapshot() != before:
        raise ValueError("Inputs changed during execution")
    record.unlink()
    if pending & {INCOMPLETE, NEEDS_TARGET}:
        raise ValueError("Impact exceeds safe local coverage")
    if not dirty and branch and branch <= edits:
        write_hint(record, dict(head=head, base=base, branch=git("symbolic-ref", "--short", "HEAD").decode().strip()))
    print("Partial diagnostics passed. Full Repository check remains required.")
    return 0


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--preview", action="store_true", help="show selection without executing checks")
    parser.add_argument("--since", help="diagnose changes since a checked clean commit on this branch")
    args = parser.parse_args()
    try:
        sys.exit(check(args.preview, args.since))
    except (OSError, ValueError, SyntaxError, subprocess.SubprocessError) as error:
        print(f"Incomplete ({error}). Run the full Repository check.", file=sys.stderr)
        sys.exit(2)
