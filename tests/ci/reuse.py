"""Read the protected base's copy with Python -I. Never execute a candidate here."""

from hashlib import sha256
from io import BytesIO
import json
import os
from pathlib import Path
import re
import subprocess
from zipfile import ZipFile


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def git(*args):
    return subprocess.check_output(["git", *args], timeout=15)


def scope(base, sha):
    # A rename becomes a delete and an add. Neither a deleted path nor a mode
    # change may disappear from the decision.
    raw = git("diff", "--no-renames", "--raw", "-z", base, sha).decode().split("\0")
    paths = []
    for meta, path in zip(raw[:-1:2], raw[1::2], strict=True):
        old, new, _, _, status = meta.split()
        if (old, new, status) not in {(":100644", "100644", "M"), (":000000", "100644", "A")}:
            return "full"
        paths.append(path)
    if paths and all(re.fullmatch(r"docs/notes/[a-z0-9][a-z0-9-]*\.md", p) for p in paths):
        return "docs"
    if paths and all(re.fullmatch(r"polysia/[\w/]+\.py|frontend/src/[\w/-]+\.(tsx?|css)", p) for p in paths):
        return "product"
    return "full"


def artifact(artifacts, name):
    item, = (a for a in artifacts if a["name"] == name)
    require(item["expired"] is False and item["size_in_bytes"] > 0 and
            re.fullmatch("sha256:[0-9a-f]{64}", item["digest"]), "missing artifact identity")
    return item


def read_receipt(info, download):
    require(info["size_in_bytes"] <= 8_000_000, "oversized evidence")
    raw = download(f"actions/artifacts/{int(info['id'])}/zip")
    require("sha256:" + sha256(raw).hexdigest() == info["digest"], "receipt digest")
    with ZipFile(BytesIO(raw)) as archive:
        file, = (f for f in archive.infolist() if f.filename == "release-receipt.json")
        require(file.file_size <= 64_000, "oversized receipt")
        return json.loads(archive.read(file))


def merged_request(repo, base, sha, get):
    pr, = get(f"commits/{sha}/pulls")
    require(pr["merged_at"] and pr["merge_commit_sha"] == sha and pr["base"]["sha"] == base
            and pr["base"]["ref"] == "main" and pr["base"]["repo"]["full_name"] == repo
            and pr["head"]["repo"]["full_name"] == repo, "unrelated merge")
    return pr


def integration(repo, pr, tree, get, download):
    head, base, sha = pr["head"]["sha"], pr["base"]["sha"], pr["merge_commit_sha"]
    result = get(f"actions/workflows/ci.yml/runs?event=pull_request&head_sha={head}&per_page=1")
    run, = result["workflow_runs"]
    require(run["event"] == "pull_request" and run["head_sha"] == head and
            run["head_repository"]["full_name"] == repo and run["path"] == ".github/workflows/ci.yml"
            and run["status"] == "completed" and run["conclusion"] == "success"
            and run["updated_at"] <= pr["merged_at"], "no successful pre-merge CI")
    run_id, attempt = run["id"], run["run_attempt"]
    key = f"{run_id}-{attempt}"
    root = f"actions/runs/{run_id}"
    jobs = get(f"{root}/attempts/{attempt}/jobs")["jobs"]
    passed = {j["name"] for j in jobs if j["conclusion"] == "success"}
    require({"Quick Install and early checks", "Full qualification", "Repository check",
             "Qualify backend", "Qualify browser", "Qualify decisions", "Qualify recovery"} <= passed,
            "missing full qualification")
    require("Qualify execution" not in passed, "Pilot results never authorize reuse")
    items = get(f"{root}/artifacts")["artifacts"]
    evidence = artifact(items, f"release-receipt-{key}")
    receipt = read_receipt(evidence, download)
    revision = receipt["revision"]
    require(receipt["run"] == key and re.fullmatch("[0-9a-f]{40}", revision)
            and re.fullmatch("sha256:[0-9a-f]{64}", receipt["image"])
            and re.fullmatch("sha256:[0-9a-f]{64}", receipt["tests"])
            and re.fullmatch("[0-9a-f]{64}", receipt["assets"]), "invalid build identity")
    require(all(re.fullmatch("[0-9a-f]{64}", receipt.get(key, ""))
                for key in ("account", "discovery", "recovery")), "missing verified evidence")
    bundle = artifact(items, f"candidate-{key}-{receipt['image'][7:]}")
    require(receipt["candidate"] == dict(pr=pr["number"], head=head, base=base, tree=tree,
                                        id=bundle["id"], digest=bundle["digest"]), "candidate mismatch")
    # The temporary merge can differ from a squash commit on main.
    tested = get(f"git/commits/{revision}")
    require(tested["sha"] == revision and tested["tree"]["sha"] == tree
            and [parent["sha"] for parent in tested["parents"]] == [base, head], "different tested tree")
    require(set(receipt["cases"]) == {"host", "detached", "backend"} and
            all(re.fullmatch("verified [1-9][0-9]* [0-9a-f]{64}", v) for v in receipt["cases"].values()),
            "incomplete test evidence")
    require(set(receipt["browsers"]) == {"controlled", "research", "shadow", "execution"}
            and all(re.fullmatch("[0-9a-f]{64}", digest) for digest in receipt["browsers"].values()),
            "incomplete browser results")
    require(receipt["inputs"]["polysia/release.txt"] == sha256((revision + "\n").encode()).hexdigest(),
            "release stamp mismatch")
    # Confirm the byte-level dependency and contract inputs in addition to the tree.
    for path in ("uv.lock", "pyproject.toml", "frontend/package-lock.json", "frontend/generator/package-lock.json",
                 "contracts/polysia.openapi.json", "frontend/tests/partitions.json",
                 "Dockerfile", "tools/sync.py", "tests/Dockerfile", "tests/host/package.json"):
        require(sha256(git("show", f"{sha}:{path}")).hexdigest() == receipt["inputs"][path], "input changed")
    return dict(integration=sha, original_revision=revision, image=receipt["image"], run=key,
                candidate=receipt["candidate"], receipt_id=evidence["id"], receipt_digest=evidence["digest"])


def choose(event, env, root):
    repo, sha = env["GITHUB_REPOSITORY"], env["GITHUB_SHA"]
    if env["GITHUB_EVENT_NAME"] not in ("push", "pull_request"):
        return "full"
    push = env["GITHUB_EVENT_NAME"] == "push"
    base = event["before"] if push else event["pull_request"]["base"]["sha"]
    require(re.fullmatch("[0-9a-f]{40}", base) and git("rev-parse", "HEAD").decode().strip() == sha
            and git("rev-parse", "HEAD^").decode().strip() == base,
            "base changed")
    kind = scope(base, sha)
    if kind == "full":
        print("Full qualification required for changes outside the reusable scope.")
        return "full"
    if push:
        require(event["ref"] == "refs/heads/main" and env["GITHUB_REF_PROTECTED"] == "true"
                and not event["forced"] and event["after"] == sha, "unexpected push")

        def download(path):
            return subprocess.check_output(["gh", "api", "--allow-escape-sequences", f"repos/{repo}/{path}"],
                                           timeout=15, stderr=subprocess.DEVNULL)

        def get(path):
            return json.loads(download(path))

        pr = merged_request(repo, base, sha, get)
        parents = git("show", "-s", "--format=%P", sha).decode().split()
        require(parents in ([base], [base, pr["head"]["sha"]]), "unexpected parents")
        if kind == "product":
            tree = git("rev-parse", "HEAD^{tree}").decode().strip()
            proof = integration(repo, pr, tree, get, download)
            (root / "integration.json").write_text(json.dumps(proof, indent=2))
            return "integration"
    else:
        pr = event["pull_request"]
        require(pr["head"]["repo"]["full_name"] == repo and pr["base"]["ref"] == "main",
                "untrusted source")
    return "docs" if kind == "docs" and env["NOTES_APPROVED"] == "true" else "full"


if __name__ == "__main__":
    try:
        mode = choose(json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text()),
                      os.environ, Path(os.environ["RUNNER_TEMP"]))
    except Exception as error:
        # Even a new API response format or an unavailable earlier commit owes the full run.
        print("Full qualification required. Evidence unavailable or inconsistent:", type(error).__name__)
        mode = "full"
    print("Selected checks:", mode)
    with open(os.environ["GITHUB_OUTPUT"], "a") as output:
        print(f"mode={mode}", file=output)
