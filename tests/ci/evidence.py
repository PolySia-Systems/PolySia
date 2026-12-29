"""Reconcile only approved evidence. Never collect the entire runner directory."""

from hashlib import sha256
import json
import math
import struct
import zlib
import os
from pathlib import Path
import re
from shutil import copyfile
import sys


SPLIT = os.getenv("POLYSIA_SPLIT") == "true"
LANES = ("prepare", "browser", "backend", "decisions", "recovery") + (("execution",) if SPLIT else ())
CASES = {"prepare": ("host",), "backend": ("detached", "backend")}
if SPLIT:
    CASES["execution"] = ("execution",)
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


def image_digest(path, width, minimum, *, exact=False):
    """Decode Chromium's non-interlaced RGB(A) scanlines before accepting the bytes."""
    check_file(path)
    require(path.stat().st_size <= 64 << 20, "Oversized PNG")
    raw = path.read_bytes()
    require(raw.startswith(b"\x89PNG\r\n\x1a\n"), "Invalid PNG signature")
    offset = 8
    compressed = bytearray()
    while True:
        require(offset + 12 <= len(raw), "Truncated PNG")
        length, kind = struct.unpack_from(">I4s", raw, offset)
        end = offset + 8 + length
        require(end + 4 <= len(raw) and zlib.crc32(raw[offset+4:end]) == int.from_bytes(raw[end:end+4], "big"),
                "Invalid PNG chunk")
        data = raw[offset+8:end]
        if offset == 8:
            require(kind == b"IHDR" and length == 13, "Missing PNG header")
            w, h, depth, color, compression, method, interlace = struct.unpack(">IIBBBBB", data)
            require((depth, compression, method, interlace) == (8, 0, 0, 0) and color in (2, 6),
                    "Unexpected PNG encoding")
            require((w == width if width else 100 <= w <= 1440)
                    and (h == minimum if exact else minimum <= h <= 16384), "Wrong PNG dimensions")
            stride = 1 + w * (3 if color == 2 else 4)
        elif kind == b"IDAT":
            compressed.extend(data)
        elif kind == b"IEND":
            require(length == 0 and end + 4 == len(raw), "Invalid PNG end")
            break
        else:
            raise ValueError("Unexpected PNG chunk")
        offset = end + 4
    decoder = zlib.decompressobj()
    try:
        pixels = decoder.decompress(compressed, h * stride + 1)
    except zlib.error as exc:
        raise ValueError("Corrupt PNG") from exc
    # Every byte is legal for these truecolor formats. Only filters have a restricted range.
    require(decoder.eof and not decoder.unused_data and len(pixels) == h * stride
            and max(pixels[::stride]) <= 4, "Invalid PNG scanlines")
    return sha256(raw).hexdigest()


# Full-page height varies with wrapping. Dialog captures use the viewport.
VIEWS = {
    "two-traders": (1280, 720), "saved-picks": (1280, 720), "comparison-preview": (1280, 720),
    "columns-wide": (1440, 900), "study-wide": (1440, 900),
    "type-200-375": (375, 900), "type-200-720": (720, 900), "type-200-1440": (1440, 900),
    "type-200-chart": (None, 50), "extreme-320": (320, 740), "double-text": (720, 780),
    "columns-narrow": (390, 844), "study-summary": (390, 844),
    "costs-1440": (1440, 844), "costs-320": (320, 844),
}


def recovery_result(data, build):
    def integer(value, low=1):
        return type(value) is int and value >= low

    def duration(value):
        return type(value) in (float, int) and math.isfinite(value) and value >= 0

    def digest(value):
        return isinstance(value, str) and re.fullmatch("[0-9a-f]{64}", value)

    flags = ("web_refused", "verified_partial_and_terminal", "pending_survived_restart", "history_preserved",
             "restored_interlock", "recovered_equals_source", "cleanup_repeated", "cross_restore_controls_rejected",
             "reused_draft_revision_rejected", "restored_restrictions", "private_held")
    counts = ("independent_restores", "chained_restores")
    identity = ("database", "removed", "successor_removed")
    backups = ("backup_sha256", "successor_sha256")
    require(isinstance(data, dict) and set(data) == {*flags, *counts, *identity, *backups, "project", "clone",
            "successor", "revision", "image", "bytes", "export_seconds", "restore_seconds", "repeated_history",
            "recovery_io", "spent_fees", "spendable"}, "Recovery fields differ")
    require(all(data[k] == build[k] for k in ("revision", "image"))
            and data["project"] == "polysia-recovery-qa-" + build["revision"][:12]
            and all(isinstance(data[k], str) and re.fullmatch("polysia-r-[a-f0-9]{30}", data[k])
                    for k in ("clone", "successor")) and data["clone"] != data["successor"]
            and all(digest(data[k]) for k in identity + backups)
            and len({data[k] for k in identity + backups}) == 5, "Recovery identities differ")
    require(all(data[k] is True for k in flags)
            and all(integer(data[k]) and data[k] == 2 for k in counts)
            and integer(data["bytes"]) and duration(data["export_seconds"]) and duration(data["restore_seconds"])
            and data["spent_fees"] == "0.025000" and data["spendable"] == "1.515000", "Recovery outcomes differ")
    history = data["repeated_history"]
    require(isinstance(history, dict) and set(history) == {"runs", "observations", "checksum"}
            and integer(history["runs"]) and history["runs"] == 850 and integer(history["observations"])
            and history["observations"] == 408000 and digest(history["checksum"]), "Recovery history differs")
    io = data["recovery_io"]
    require(isinstance(io, dict) and set(io) == {"unchanged", "queries", "writes", "elapsed_seconds", "python_peak_bytes"}
            and integer(io["unchanged"]) and io["unchanged"] == 1000 and integer(io["queries"], 0)
            and io["queries"] <= 4 and integer(io["writes"], 0) and io["writes"] == 0
            and duration(io["elapsed_seconds"]) and integer(io["python_peak_bytes"]), "Recovery work differs")


def summary(ids):
    require(isinstance(ids, list) and ids and all(isinstance(i, str) and re.fullmatch(r"\w+(?:\.\w+){2,}", i)
            for i in ids) and sorted(set(ids)) == ids, "Invalid native identities")
    return f"verified {len(ids)} " + sha256("\n".join(ids).encode()).hexdigest()


def native_results(plan, passed, split):
    require(set(plan) == {"backend", "host"}, "Missing discovery plan")
    backend = plan["backend"]
    totals = {key: summary(ids) for key, ids in plan.items()}
    health = "test_owner_backup.Archive.test_headless_health_and_retired_routes"
    detached = ["tests." + i for i in backend if i.startswith("test_research_decisions.ResearchDecisions.")
                or i == health]
    require("tests." + health in detached and len(detached) > 1, "Missing detached obligations")
    totals["detached"] = summary(detached)
    expected = dict(plan, detached=detached)
    if split:
        for owner in ("execution", "backend"):
            expected[owner] = [i for i in backend if i.startswith("test_execution.") == (owner == "execution")]
    require(set(expected) == set(passed), "Missing native owner")
    for owner, ids in passed.items():
        summary(ids)
        require(ids == expected[owner], "Wrong native results for " + owner)
    require(summary(sorted(passed["backend"] + passed.get("execution", []))) == totals["backend"],
            "Incomplete backend union")
    return totals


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
        digest = image_digest(path, *VIEWS.get(path.stem, (1440, 980)))
        lines.append(f"{digest}  {name}\n")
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
        report, = [json.loads(line[7:]) for line in lines if line.startswith("passed {")]
        require(report["run"] == expected["run"], "Stale native attempt")
        passed = report["ids"]
        require(result == summary(passed), "Inconsistent native result")
        cases[suite] = passed
    receipt = dict(expected, lane=lane, cases=cases)
    if lane == "prepare":
        receipt["plan"] = {name: json.loads((root / (name + ".json")).read_bytes()) for name in ("backend", "host")}
    if lane in ("backend", "execution"):
        receipt["database"] = (root / "database.id").read_text().strip()
    if lane == "browser":
        account = image_digest(root / "account-1440.png", 1440, 965, exact=True)
        require(account == (root / "account.sha256").read_text(), "Changed account capture")
        receipt["account"] = account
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
    databases = set()
    discovery = None
    for lane in LANES:
        folder = records / lane
        require(not folder.is_symlink() and folder.is_dir(), "Invalid lane directory")
        receipt = folder / "receipt.json"
        check_file(receipt)
        data = json.loads(receipt.read_text())
        results = data.pop("cases")
        if lane == "prepare":
            plan = data.pop("plan")
        if lane in ("backend", "execution"):
            database = data.pop("database")
            require(re.fullmatch("[0-9a-f]{64}", database) and database not in databases,
                    "Invalid or shared test database")
            databases.add(database)
        if lane == "browser":
            account = data.pop("account", None)
            discovery = data.pop("discovery", None)
        require(data == dict(expected, lane=lane), "Mismatched " + lane + " identity")
        require(set(results) == set(CASES.get(lane, ())), "Missing native cases")
        cases.update(results)
        names = set(files(lane, expected))
        require({p.name for p in folder.iterdir()} == names | {"receipt.json"}, "Unexpected evidence")
        for name in names:
            copy_evidence(folder / name, root / name, discovery)
    recovery = json.loads((root / "recovery-receipt.txt").read_bytes())
    recovery_result(recovery, expected)
    require(recovery["database"] not in databases, "Shared recovery database")
    cases = native_results(plan, cases, SPLIT)
    require(image_digest(root / "account-1440.png", 1440, 965, exact=True) == account, "Changed account capture")
    manifest = (root / "manifest.txt").read_bytes()
    require(manifest == (root / "assets.txt").read_bytes(), "Installed assets differ")
    # The native verifier checks these four digests against its reviewed inventory
    # before the workflow can publish the receipt.
    browsers = {}
    for modes in BROWSERS.values():
        for mode in modes:
            browsers[mode] = (root / browser_file(expected, mode)).read_text()
            require(re.fullmatch("[a-f0-9]{64}", browsers[mode]), "Invalid browser result")
    return dict(expected, cases=cases, browsers=browsers, assets=sha256(manifest).hexdigest(), discovery=discovery,
                account=account, recovery=sha256((root / "recovery-receipt.txt").read_bytes()).hexdigest())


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
