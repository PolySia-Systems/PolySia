"""Reconcile only approved evidence. Never collect the entire runner directory."""

from hashlib import sha256
import json
import os
from pathlib import Path
import re
from shutil import copyfile
import sys


LANES = ("prepare", "browser", "backend", "decisions", "recovery")
CASES = {"prepare": ("host",), "backend": ("detached", "backend")}
BROWSERS = {"browser": ("controlled", "research"), "decisions": ("shadow", "execution")}
FILES = {"prepare": ("manifest.txt",), "browser": ("assets.txt", "discovery.txt", "account-1440.png"),
         "recovery": ("recovery-receipt.txt",)}
DISCOVERY = (
    "desktop-light", "desktop-dark", "type-200-375", "type-200-720", "type-200-1440", "type-200-chart",
    "two-traders", "last-verified", "extreme-320", "double-text", "loading", "saved-picks", "comparison-preview",
    "columns-wide", "columns-narrow", "study-wide", "study-summary", "costs-1440", "costs-320",
)
INPUTS = ("polysia/release.txt", "pyproject.toml", "uv.lock", "frontend/package-lock.json",
          "frontend/generator/package-lock.json", "contracts/polysia.openapi.json", "frontend/tests/partitions.json",
          "Dockerfile", "tools/sync.py", "tests/Dockerfile", "tests/host/package.json")


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def identity(env):
    revision = env["POLYSIA_TEST_REVISION"]
    require(re.fullmatch("[0-9a-f]{40}", revision) and Path(INPUTS[0]).read_text().strip() == revision,
            "Release revision differs")
    for key in ("APP_IMAGE", "TEST_IMAGE"):
        require(re.fullmatch("sha256:[0-9a-f]{64}", env[key]), "Missing image identity")
    return dict(run=env["POLYSIA_TEST_RUN"], revision=revision, image=env["APP_IMAGE"], tests=env["TEST_IMAGE"],
                inputs={p: sha256(Path(p).read_bytes()).hexdigest() for p in INPUTS})


def browser_file(identity, mode):
    return f"browser-{identity['run']}-{identity['revision']}-{mode}.txt"


def files(lane, identity):
    for mode in BROWSERS.get(lane, ()):
        yield browser_file(identity, mode)
    yield from FILES.get(lane, ())


def check_file(path):
    require(not path.is_symlink() and path.is_file() and path.stat().st_size, "Missing or invalid " + path.name)


def collect_discovery(results, root):
    """Hash only direct controlled captures before Research replaces test-results."""
    require(not results.is_symlink() and results.is_dir(), "Invalid controlled output")
    captures = {view + ".png": [] for view in DISCOVERY}
    for folder in results.iterdir():
        if folder.name.startswith("discovery-"):
            require(not folder.is_symlink() and folder.is_dir(), "Invalid Discovery output")
            for path in folder.iterdir():
                if path.name in captures:
                    captures[path.name].append(path)
    lines = []
    for name, paths in captures.items():
        require(len(paths) == 1, "Expected one capture for " + name)
        path, = paths
        check_file(path)
        lines.append(f"{sha256(path.read_bytes()).hexdigest()}  {name}\n")
    manifest = "".join(lines).encode()
    # Keep the original digest private until the lane records its receipt.
    for name, content in (("discovery.txt", manifest), ("discovery.sha256", sha256(manifest).hexdigest().encode())):
        target = root / name
        require(not target.is_symlink(), "Invalid " + name)
        target.write_bytes(content)


def copy_evidence(source, target, discovery):
    check_file(source)
    if source.name != "discovery.txt":
        copyfile(source, target)
        return
    content = source.read_bytes()
    lines = content.splitlines(keepends=True)
    require(len(lines) == len(DISCOVERY), "Incomplete or extra Discovery evidence")
    for view, line in zip(DISCOVERY, lines, strict=True):
        require(re.fullmatch(rb"[0-9a-f]{64}  " + re.escape(view.encode()) + rb"\.png\n", line),
                "Invalid Discovery entry for " + view)
    require(sha256(content).hexdigest() == discovery, "Changed Discovery digest")
    target.write_bytes(content)


def record(root, lane, expected):
    require(lane in LANES, "Unexpected qualification lane")
    out = root / "records" / lane
    out.mkdir(parents=True)
    if lane == "prepare":
        for task in ("lint", "architecture", "python-architecture"):
            require((root / (task + ".ok")).is_file(), "Missing check " + task)
    cases = {}
    for suite in CASES.get(lane, ()):
        lines = (root / (suite + ".log")).read_text().splitlines()
        result, = [line for line in lines if re.fullmatch("verified [1-9][0-9]* [a-f0-9]{64}", line)]
        cases[suite] = result
    receipt = dict(expected, lane=lane, cases=cases)
    if lane == "browser":
        digest = root / "discovery.sha256"
        check_file(digest)
        receipt["discovery"] = digest.read_text()
    for name in files(lane, expected):
        copy_evidence(root / name, out / name, receipt.get("discovery"))
    (out / "receipt.json").write_text(json.dumps(receipt, sort_keys=True))


def reconcile(root, expected):
    records = root / "records"
    require({p.name for p in records.iterdir()} == set(LANES), "Missing or unexpected job")
    cases = {}
    discovery = None
    for lane in LANES:
        folder = records / lane
        require(not folder.is_symlink() and folder.is_dir(), "Invalid lane directory")
        receipt = folder / "receipt.json"
        check_file(receipt)
        data = json.loads(receipt.read_text())
        results = data.pop("cases")
        if lane == "browser":
            discovery = data.pop("discovery", None)
        require(data == dict(expected, lane=lane), "Mismatched " + lane + " identity")
        require(set(results) == set(CASES.get(lane, ())), "Missing native cases")
        for suite, value in results.items():
            require(re.fullmatch("verified [1-9][0-9]* [a-f0-9]{64}", value), "Invalid " + suite)
        cases.update(results)
        names = set(files(lane, expected))
        require({p.name for p in folder.iterdir()} == names | {"receipt.json"}, "Unexpected evidence")
        for name in names:
            copy_evidence(folder / name, root / name, discovery)
    recovery = json.loads((root / "recovery-receipt.txt").read_bytes())
    require(all(recovery.get(key) == expected[key] for key in ("revision", "image")),
            "Recovery tested a different build")
    manifest = (root / "manifest.txt").read_bytes()
    require(manifest == (root / "assets.txt").read_bytes(), "Installed assets differ")
    # The native verifier checks these four digests against its reviewed inventory
    # before the workflow can publish the receipt.
    browsers = {}
    for modes in BROWSERS.values():
        for mode in modes:
            browsers[mode] = (root / browser_file(expected, mode)).read_text()
            require(re.fullmatch("[a-f0-9]{64}", browsers[mode]), "Invalid browser result")
    return dict(expected, cases=cases, browsers=browsers, assets=sha256(manifest).hexdigest(), discovery=discovery)


def candidate(env):
    digest = env["CANDIDATE_DIGEST"].removeprefix("sha256:")
    require(re.fullmatch("[0-9a-f]{64}", digest), "Missing product digest")
    return dict(pr=int(env["PR_NUMBER"] or 0), head=env["PR_HEAD"], base=env["PR_BASE"],
                tree=env["SOURCE_TREE"], id=int(env["CANDIDATE_ID"]), digest="sha256:" + digest)


if __name__ == "__main__":
    directory = Path(os.environ["RUNNER_TEMP"])
    build = identity(os.environ)
    if sys.argv[1:] == ["collect"]:
        collect_discovery(Path("frontend/test-results"), directory)
    elif sys.argv[1:] == ["verify"]:
        receipt = reconcile(directory, build)
        if os.environ.get("CANDIDATE_ID"):
            receipt["candidate"] = candidate(os.environ)
        (directory / "release-receipt.json").write_text(json.dumps(receipt, sort_keys=True, indent=2))
    elif len(sys.argv) == 3 and sys.argv[1] == "record":
        record(directory, sys.argv[2], build)
    else:
        sys.exit("Choose collect, record <lane> or verify")
