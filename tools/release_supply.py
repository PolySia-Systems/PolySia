"""Host-only stable channel. Incoming source is data, never privileged updater code."""
from hashlib import sha256
import json
from pathlib import Path
import re
import shutil
import tarfile
import tempfile

REPOSITORY = "PolySia-Systems/PolySia"
ORIGIN = "github.com/" + REPOSITORY
VERSION = r"(?:0|[1-9][0-9]{0,5})(?:\.(?:0|[1-9][0-9]{0,5})){2}"
LIMIT = {"polysia.json": 16384, "source.tar": 128 << 20,
         "app.tar.zst": 2 << 30, "release-receipt.json": 2 << 20}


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
    sizes = {a["name"]: a["size"] for a in release["assets"] if a["name"] in LIMIT}
    require(len(sizes) == len(LIMIT) and all(0 < sizes[n] <= LIMIT[n] for n in LIMIT))
    return dict(version=tag[1:], revision=release["target_commitish"], sizes=sizes)


def fetch(run, head, directory, name):
    require(name in LIMIT)
    tag = "v" + head["version"]
    path = directory / name
    run("gh", "release", "download", tag, "--repo", ORIGIN, "--pattern", name, "--dir", str(directory),
        timeout=200)
    require(not path.is_symlink() and path.is_file() and path.stat().st_size == head["sizes"][name])
    run("gh", "release", "verify-asset", tag, str(path), "--repo", ORIGIN, timeout=60)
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
            and metadata["protocol"] == 2 and metadata["schema"] == 15
            and metadata["impact"] == "application-only" and re.fullmatch(r"sha256:[0-9a-f]{64}", metadata["image"])
            and isinstance(metadata["from"], list) and old.name in metadata["from"]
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
    for path in ("polysia/release.txt", "pyproject.toml", "uv.lock", "frontend/package-lock.json",
                 "contracts/polysia.openapi.json", "Dockerfile", "tools/sync.py"):
        require(digest(source/path)["sha256"] == receipt["inputs"][path])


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
