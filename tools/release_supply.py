"""Host-only stable channel. Incoming source is data, never privileged updater code."""
from hashlib import sha256
import json
from pathlib import Path
import re
import shutil
import tarfile
import tempfile
from zipfile import ZipFile

REPOSITORY = "PolySia-Systems/PolySia"
ORIGIN = "github.com/" + REPOSITORY
VERSION = r"(?:0|[1-9][0-9]{0,5})(?:\.(?:0|[1-9][0-9]{0,5})){2}"
LIMIT = {"polysia.json": 16384, "source.tar": 128 << 20,
         "app.tar.zst": 2 << 30, "release-receipt.json": 2 << 20}
INPUTS = ("polysia/release.txt", "pyproject.toml", "uv.lock", "frontend/package-lock.json",
          "frontend/generator/package-lock.json", "contracts/polysia.openapi.json",
          "frontend/tests/partitions.json", "Dockerfile", "tools/sync.py", "tests/Dockerfile",
          "tests/host/package.json")


class Incompatible(ValueError):
    pass


def require(condition):
    if not condition:
        raise Incompatible("The stable release is incompatible or its evidence does not match.")


def version(value):
    require(isinstance(value, str) and re.fullmatch(VERSION, value))
    return tuple(map(int, value.split(".")))


def digest(path):
    result = sha256()
    with path.open("rb") as stream:
        while block := stream.read(1024 * 1024):
            result.update(block)
    return dict(bytes=path.stat().st_size, sha256=result.hexdigest())


def fields(pairs):
    require(len(pairs) == len(dict(pairs)))
    return dict(pairs)


def latest(run):
    raw = run("gh", "api", "--hostname", "github.com", "repos/" + REPOSITORY + "/releases/latest",
              timeout=20)
    release = json.loads(raw, object_pairs_hook=fields)
    require(release["immutable"] is True and release["draft"] is False and release["prerelease"] is False)
    tag = release["tag_name"]
    require(tag.startswith("v") and version(tag[1:]) and re.fullmatch("[0-9a-f]{40}", release["target_commitish"]))
    assets = fields([(a["name"], a) for a in release["assets"] if a["name"] in LIMIT])
    sizes = {key: a["size"] for key, a in assets.items()}
    require(len(sizes) == len(LIMIT) and all(type(sizes[n]) is int and 0 < sizes[n] <= LIMIT[n] for n in LIMIT))
    require(type(release["id"]) is int and release["id"] > 0
            and all(a["state"] == "uploaded" and re.fullmatch(r"sha256:[0-9a-f]{64}", a["digest"])
                    for a in assets.values()))
    return dict(version=tag[1:], revision=release["target_commitish"], sizes=sizes,
                release=release["id"], digests={key: a["digest"] for key,a in assets.items()})


def fetch(run, head, directory, name):
    require(name in LIMIT)
    tag = "v" + head["version"]
    path = directory / name
    run("gh", "release", "download", tag, "--repo", ORIGIN, "--pattern", name, "--dir", str(directory),
        timeout=200)
    require(not path.is_symlink() and path.is_file() and path.stat().st_size == head["sizes"][name])
    run("gh", "release", "verify-asset", tag, str(path), "--repo", ORIGIN, timeout=60)
    require("sha256:" + digest(path)["sha256"] == head["digests"][name])
    return path


def unpack(archive, target):
    # No links, devices, duplicate entries or extraction of ownership and modes from the archive.
    with tarfile.open(archive, "r:") as source:
        seen = set()
        for item in source:
            path = Path(item.name)
            require((item.isdir() or item.isreg()) and not path.is_absolute()
                    and path.parts and ".." not in path.parts and path not in seen
                    and item.size >= 0 and not item.sparse)
            seen.add(path)
            destination = target / path
            if item.isdir():
                destination.mkdir(mode=0o755, parents=True, exist_ok=True)
            else:
                destination.parent.mkdir(mode=0o755, parents=True, exist_ok=True)
                with source.extractfile(item) as stream, destination.open("xb") as output:
                    shutil.copyfileobj(stream, output)
                destination.chmod(0o755 if item.mode & 0o111 else 0o644)


def validate(metadata, head, old):
    require(set(metadata) == {"repository", "version", "revision", "image", "from", "protocol",
                              "schema", "impact", "files"} and metadata["repository"] == REPOSITORY
            and metadata["version"] == head["version"] and metadata["revision"] == head["revision"]
            and metadata["protocol"] == 2 and metadata["schema"] == 16
            and metadata["impact"] == "application-only" and re.fullmatch(r"sha256:[0-9a-f]{64}", metadata["image"])
            and isinstance(metadata["from"], list) and old.name in metadata["from"]
            and all(re.fullmatch("[0-9a-f]{40}", item) for item in metadata["from"])
            and version(head["version"]) > version((old/"polysia/version.txt").read_text().strip()))
    require(set(metadata["files"]) == LIMIT.keys() - {"polysia.json"})
    for name, info in metadata["files"].items():
        require(info["bytes"] == head["sizes"][name] and re.fullmatch("[0-9a-f]{64}", info["sha256"]))


def check_receipt(receipt, files, source):
    require(receipt["revision"] == files["revision"] and receipt["image"] == files["image"]
            and set(receipt["cases"]) == {"host", "detached", "backend"}
            and all(re.fullmatch(r"verified [1-9][0-9]* [0-9a-f]{64}", v) for v in receipt["cases"].values())
            and set(receipt["browsers"]) == {"controlled", "research", "shadow", "execution"}
            and all(re.fullmatch("[0-9a-f]{64}", v) for v in receipt["browsers"].values())
            and re.fullmatch("[0-9a-f]{64}", receipt["assets"]))
    candidate = receipt["candidate"]
    require(re.fullmatch("[0-9]+-[0-9]+", receipt["run"])
            and re.fullmatch("sha256:[0-9a-f]{64}", receipt["tests"])
            and re.fullmatch("[0-9a-f]{40}", candidate["tree"])
            and type(candidate["id"]) is int and candidate["id"] > 0
            and re.fullmatch("sha256:[0-9a-f]{64}", candidate["digest"]))
    for path in INPUTS:
        require(digest(source/path)["sha256"] == receipt["inputs"][path])


def prepare(bundle, evidence, evidence_digest, old, destination):
    """Prepare four offline assets from the original CI downloads. No upload or claim of trust."""
    import workspace

    require(not destination.exists() and not destination.is_symlink())
    require("sha256:" + digest(evidence)["sha256"] == evidence_digest)
    with tempfile.TemporaryDirectory(dir=destination.parent) as scratch:
        temp = Path(scratch)
        assets = temp / "assets"
        assets.mkdir()
        for archive, names in ((evidence, ("release-receipt.json",)), (bundle, ("source.tar", "app.tar.zst"))):
            with ZipFile(archive) as source:
                for name in names:
                    entries = [item for item in source.infolist() if item.filename == name]
                    require(len(entries) == 1 and 0 < entries[0].file_size <= LIMIT[name])
                    with source.open(entries[0]) as stream, (assets/name).open("xb") as out:
                        shutil.copyfileobj(stream, out)
            if archive == evidence:
                receipt = json.loads((assets/"release-receipt.json").read_bytes(), object_pairs_hook=fields)
                require("sha256:" + digest(bundle)["sha256"] == receipt["candidate"]["digest"])
        revision = temp / "source"
        revision.mkdir()
        unpack(assets/"source.tar", revision)
        require(workspace.same_storage(old, revision)
                and (old/"polysia/release.txt").read_text().strip() == old.name)
        files = {path.name: digest(path) for path in assets.iterdir()}
        meta = dict(repository=REPOSITORY, version=(revision/"polysia/version.txt").read_text().strip(),
                    revision=(revision/"polysia/release.txt").read_text().strip(), image=receipt["image"],
                    protocol=2, schema=16, impact="application-only", files=files)
        meta["from"] = [old.name]
        require(re.fullmatch("[0-9a-f]{40}", meta["revision"]) and meta["revision"] != old.name)
        validate(meta, dict(meta, sizes={k: v["bytes"] for k, v in files.items()}), old)
        check_receipt(receipt, meta, revision)
        (assets/"polysia.json").write_text(json.dumps(meta, sort_keys=True, indent=2) + "\n")
        assets.rename(destination)
        return meta


def acquire(install, run, head):
    old = (install.root/"current").resolve(strict=True)
    require(old == install.release(old.name))
    revision = head["revision"]
    target = install.root/"releases"/revision
    run("gh", "release", "verify", "v" + head["version"], "--repo", ORIGIN, timeout=60)
    with tempfile.TemporaryDirectory(dir=install.control) as scratch:
        temp = Path(scratch)
        data = json.loads(fetch(run, head, temp, "polysia.json").read_bytes(), object_pairs_hook=fields)
        validate(data, head, old)
        require(shutil.disk_usage(temp).free > sum(head["sizes"].values()) * 4 + (256 << 20))
        for name in ("source.tar", "release-receipt.json"):
            require(digest(fetch(run, head, temp, name)) == data["files"][name])
        source = temp/"revision"
        source.mkdir()
        unpack(temp/"source.tar", source)
        require((source/"polysia/release.txt").read_text().strip() == revision
                and (source/"polysia/version.txt").read_text().strip() == head["version"])
        receipt = json.loads((temp/"release-receipt.json").read_bytes(), object_pairs_hook=fields)
        check_receipt(receipt, data, source)
        install.compatible(old, source)
        image = fetch(run, head, temp, "app.tar.zst")
        require(digest(image) == data["files"][image.name] and latest(run) == head)
        if target.exists() or target.is_symlink():
            require(not target.is_symlink() and target.is_dir())
            for path in source.rglob("*"):
                prior = target/path.relative_to(source)
                require(not prior.is_symlink() and (prior.is_dir() if path.is_dir() else
                        prior.is_file() and digest(prior) == digest(path)))
            require({p.relative_to(source) for p in source.rglob("*")} ==
                    {p.relative_to(target) for p in target.rglob("*")})
        else:
            source.rename(target)
        # Production packaging saves the untagged image ID. Never retag an active installation here.
        run("docker", "image", "load", "--input", str(image), timeout=200)
        require(install.image_revision(data["image"]) == revision)
        install.stage(revision, data["image"], stable=head)


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description="Prepare local assets from a verified CI run. No publication.")
    parser.add_argument("bundle", type=Path, help="Original candidate ZIP")
    parser.add_argument("receipt", type=Path, help="Original release receipt ZIP")
    parser.add_argument("digest", help="Receipt artifact sha256 digest from the trusted workflow")
    parser.add_argument("previous", type=Path, help="Supported release directory named by revision")
    parser.add_argument("output", type=Path, help="New directory for the four assets")
    args = parser.parse_args()
    print(json.dumps(prepare(args.bundle, args.receipt, args.digest, args.previous, args.output), sort_keys=True))
