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
FILES = {"prepare": ("manifest.txt",), "browser": ("assets.txt", "discovery.txt", "account-1440.png", "account-390.png"),
         "recovery": ("recovery-receipt.txt",)}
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
    for name in files(lane, expected):
        path = root / name
        require(path.is_file() and not path.is_symlink() and path.stat().st_size, "Missing " + name)
        copyfile(path, out / name)
    receipt = dict(expected, lane=lane, cases=cases)
    (out / "receipt.json").write_text(json.dumps(receipt, sort_keys=True))


def reconcile(root, expected):
    records = root / "records"
    require({p.name for p in records.iterdir()} == set(LANES), "Missing or unexpected job")
    cases = {}
    for lane in LANES:
        folder = records / lane
        data = json.loads((folder / "receipt.json").read_text())
        results = data.pop("cases")
        require(data == dict(expected, lane=lane), "Mismatched " + lane + " identity")
        require(set(results) == set(CASES.get(lane, ())), "Missing native cases")
        for suite, value in results.items():
            require(re.fullmatch("verified [1-9][0-9]* [a-f0-9]{64}", value), "Invalid " + suite)
        cases.update(results)
        names = set(files(lane, expected))
        require({p.name for p in folder.iterdir()} == names | {"receipt.json"}, "Unexpected evidence")
        for name in names:
            source = folder / name
            require(source.is_file() and not source.is_symlink() and source.stat().st_size, "Invalid " + name)
            copyfile(source, root / name)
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
    return dict(expected, cases=cases, browsers=browsers, assets=sha256(manifest).hexdigest())


def candidate(env):
    digest = env["CANDIDATE_DIGEST"].removeprefix("sha256:")
    require(re.fullmatch("[0-9a-f]{64}", digest), "Missing product digest")
    return dict(pr=int(env["PR_NUMBER"] or 0), head=env["PR_HEAD"], base=env["PR_BASE"],
                tree=env["SOURCE_TREE"], id=int(env["CANDIDATE_ID"]), digest="sha256:" + digest)


if __name__ == "__main__":
    directory = Path(os.environ["RUNNER_TEMP"])
    build = identity(os.environ)
    if sys.argv[1:] == ["verify"]:
        receipt = reconcile(directory, build)
        if os.environ.get("CANDIDATE_ID"):
            receipt["candidate"] = candidate(os.environ)
        (directory / "release-receipt.json").write_text(json.dumps(receipt, sort_keys=True, indent=2))
    elif len(sys.argv) == 3 and sys.argv[1] == "record":
        record(directory, sys.argv[2], build)
    else:
        sys.exit("Choose record <lane> or verify")
