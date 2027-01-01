"""Verified CI candidates and stable-channel assets, shared by host operations."""
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import shutil
import signal
import stat
import subprocess
import sys
import tarfile
import tempfile
from zipfile import BadZipFile, ZipFile

REPOSITORY = "PolySia-Systems/PolySia"
ORIGIN = "github.com/" + REPOSITORY
LAUNCHER_PATH = r"/(?:[A-Za-z0-9_-][A-Za-z0-9._-]*/)*[A-Za-z0-9_-][A-Za-z0-9._-]*"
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
        raise Incompatible("The release is incompatible or its evidence does not match.")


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


def latest(run, tag=None):
    if tag is not None:
        require(isinstance(tag, str) and tag.startswith("v") and version(tag[1:]))
    endpoint = "latest" if tag is None else "tags/" + tag
    raw = run("gh", "api", "--hostname", "github.com", "repos/" + REPOSITORY + "/releases/" + endpoint,
              timeout=20)
    release = json.loads(raw, object_pairs_hook=fields)
    require(release["immutable"] is True and release["draft"] is False and release["prerelease"] is False)
    require(tag is None or release["tag_name"] == tag)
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


def fetch(run, head, directory, name, *, original=None):
    require(name in LIMIT)
    tag = "v" + head["version"]
    path = directory / name
    if original is None:
        run("gh", "release", "download", tag, "--repo", ORIGIN, "--pattern", name, "--dir", str(directory),
            timeout=200)
    else:
        # The bootstrap already fetched source.tar. Verify a bounded private copy
        # with the same checks as a network download, not the caller's mutable file.
        require(name == "source.tar")
        with os.fdopen(os.open(original, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as stream:
            require(stat.S_ISREG(os.fstat(stream.fileno()).st_mode))
            remaining = head["sizes"][name]
            with path.open("xb") as output:
                while remaining:
                    block = stream.read(min(remaining, 1024 * 1024))
                    require(block)
                    output.write(block)
                    remaining -= len(block)
                require(not stream.read(1))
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
    # Grafana reads this static tree through a read-only mount as uid 472.
    # mkdir honors the installing operator's umask, including 077. Keep the
    # rest of the release, private parent and generated credentials untouched.
    public = Path("deploy/monitoring/provisioning")
    folders = {parent for path in seen for parent in path.parents
               if parent.is_relative_to(public)}
    for folder in folders:
        (target / folder).chmod(0o755)


def validate_package(metadata, head):
    require(set(metadata) == {"repository", "version", "revision", "image", "from", "protocol",
                              "schema", "impact", "files"} and metadata["repository"] == REPOSITORY
            and metadata["version"] == head["version"] and metadata["revision"] == head["revision"]
            and metadata["protocol"] == 2 and metadata["schema"] == 16
            and re.fullmatch("[0-9a-f]{40}", metadata["revision"])
            and version(metadata["version"]) and re.fullmatch(r"sha256:[0-9a-f]{64}", metadata["image"])
            and isinstance(metadata["from"], list)
            and all(re.fullmatch("[0-9a-f]{40}", item) for item in metadata["from"])
            and (metadata["impact"] == "initial-install" and not metadata["from"]
                 or metadata["impact"] == "application-only" and metadata["from"]))
    require(set(metadata["files"]) == LIMIT.keys() - {"polysia.json"})
    for name, info in metadata["files"].items():
        require(info["bytes"] == head["sizes"][name] and re.fullmatch("[0-9a-f]{64}", info["sha256"]))


def validate(metadata, head, old):
    validate_package(metadata, head)
    require(metadata["impact"] == "application-only" and old.name in metadata["from"]
            and version(head["version"]) > version((old/"polysia/version.txt").read_text().strip()))


def stable_source(run, head, temp, *, old=None, bootstrap=None):
    """Authenticate the same package and receipt for first install and update."""
    run("gh", "release", "verify", "v" + head["version"], "--repo", ORIGIN, timeout=60)
    data = json.loads(fetch(run, head, temp, "polysia.json").read_bytes(), object_pairs_hook=fields)
    if old is None:
        validate_package(data, head)
    else:
        validate(data, head, old)
    for name, info in data["files"].items():
        require("sha256:" + info["sha256"] == head["digests"][name])
    require(shutil.disk_usage(temp).free > sum(head["sizes"].values()) * 4 + (256 << 20))
    for name in ("source.tar", "release-receipt.json"):
        path = fetch(run, head, temp, name, original=bootstrap if name == "source.tar" else None)
        require(digest(path) == data["files"][name])
    source = temp/"revision"
    source.mkdir(mode=0o755)
    unpack(temp/"source.tar", source)
    require((source/"polysia/release.txt").read_text().strip() == head["revision"]
            and (source/"polysia/version.txt").read_text().strip() == head["version"])
    receipt = json.loads((temp/"release-receipt.json").read_bytes(), object_pairs_hook=fields)
    check_receipt(receipt, data, source)
    return data, source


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


def verified_zip(path, expected, snapshot, limit, names, assets):
    """Hash a bounded private snapshot, then extract those exact verified bytes."""
    require(isinstance(expected, str) and re.fullmatch(r"sha256:[0-9a-f]{64}", expected))
    result, size = sha256(), 0
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as stream:
        require(stat.S_ISREG(os.fstat(stream.fileno()).st_mode))
        with snapshot.open("xb") as out:
            while block := stream.read(1024 * 1024):
                size += len(block)
                require(size <= limit)
                result.update(block)
                out.write(block)
    require(size and "sha256:" + result.hexdigest() == expected)
    with ZipFile(snapshot) as source:
        for name in names:
            entries = [item for item in source.infolist() if item.filename == name]
            require(len(entries) == 1 and 0 < entries[0].file_size <= LIMIT[name])
            with source.open(entries[0]) as stream, (assets/name).open("xb") as out:
                shutil.copyfileobj(stream, out)
    snapshot.unlink()


def candidate_files(bundle, evidence, evidence_digest, temp):
    """Verify the original receipt and candidate archives before selecting any source."""
    assets = temp / "assets"
    assets.mkdir()
    verified_zip(evidence, evidence_digest, temp/"receipt.zip", 128 << 20,
                 ("release-receipt.json",), assets)
    receipt = json.loads((assets/"release-receipt.json").read_bytes(), object_pairs_hook=fields)
    verified_zip(bundle, receipt["candidate"]["digest"], temp/"candidate.zip",
                 LIMIT["source.tar"] + LIMIT["app.tar.zst"] + (1 << 20),
                 ("source.tar", "app.tar.zst"), assets)
    source = temp / "source"
    source.mkdir(mode=0o755)
    unpack(assets/"source.tar", source)
    revision = (source/"polysia/release.txt").read_text().strip()
    require(re.fullmatch(r"[0-9a-f]{40}", revision)
            and re.fullmatch(r"sha256:[0-9a-f]{64}", receipt["image"]))
    check_receipt(receipt, dict(revision=revision, image=receipt["image"]), source)
    return assets, source, receipt


def operator_owned(path):
    info = path.lstat()
    require(info.st_uid == os.geteuid() and not info.st_mode & 0o022
            and (stat.S_ISDIR(info.st_mode) or stat.S_ISREG(info.st_mode) and info.st_nlink == 1))


def operator_parent(parent):
    operator_owned(parent)
    for path in parent.parents:
        info = path.lstat()
        require(stat.S_ISDIR(info.st_mode) and info.st_uid in (0, os.geteuid())
                and (not info.st_mode & 0o022 or info.st_uid == 0 and info.st_mode & stat.S_ISVTX))


def select_source(source, target, *, operator=False):
    """Reuse only an identical release directory; never replace existing files."""
    if target.exists() or target.is_symlink():
        require(not target.is_symlink() and target.is_dir())
        if operator:
            operator_owned(target)
        for path in source.rglob("*"):
            prior = target/path.relative_to(source)
            require(not prior.is_symlink() and (prior.is_dir() if path.is_dir() else
                    prior.is_file() and digest(prior) == digest(path)))
            if operator:
                operator_owned(prior)
                if path.is_file():
                    require(prior.stat().st_mode & 0o111 == path.stat().st_mode & 0o111)
        require({p.relative_to(source) for p in source.rglob("*")} ==
                {p.relative_to(target) for p in target.rglob("*")})
    else:
        source.rename(target)


def install_selected(directory, env, image, *, lock=None):
    """Leave the workspace result to the child and route-specific recovery to its caller."""
    from ops import present
    command = [sys.executable, "-B", str(directory/"tools/ops.py"), "install", "--image-id", image]
    descriptors = ()
    if lock is not None:
        descriptors = (lock.fileno(),)
        env = dict(env, POLYSIA_INSTALL_LOCK=str(descriptors[0]))
    with subprocess.Popen(command, cwd=directory, env=env, pass_fds=descriptors) as child:
        try:
            result = child.wait()
            if result != -signal.SIGINT:
                return result
        except KeyboardInterrupt:
            # Ctrl+C reaches both processes. Give ops.py time to clean up and report.
            try:
                if child.wait(timeout=5) == 130:
                    return 130
            except (subprocess.TimeoutExpired, KeyboardInterrupt):
                child.kill()
    present("Interrupted", "Workspace setup was interrupted. Completion is unconfirmed.", stream=sys.stderr)
    return 130


def setup_origin(path, project, port, destination, inventory, candidate, *, starting=False):
    """Keep creation evidence outside the selected tree and all restorable data."""
    from uuid import uuid4
    import workspace
    from ops import monitoring_port
    from release_update import write_json

    volumes, ids, network = inventory
    directory = destination.lstat()
    selection = dict(project=project, port=str(port), monitor=monitoring_port(port),
                     directory=str(destination), device=directory.st_dev, inode=directory.st_ino,
                     **{key:candidate[key] for key in ("image","revision","receipt")})
    reason = "The original setup, storage and ports must match. Check the verified installation."
    if not os.path.lexists(path):
        workspace.require(starting and not any(inventory),
                          "Unknown installation. Check the original owner setup before continuing.")
        record = dict(selection=selection, installation=uuid4().hex, instance=str(uuid4()), resources={})
        write_json(path, record, 0o600)
    else:
        try:
            operator_owned(path)
            info = path.lstat()
            require(stat.S_ISREG(info.st_mode) and not info.st_mode & 0o077 and info.st_size <= 8192)
            record = json.loads(path.read_bytes(), object_pairs_hook=fields)
            require(record.keys() == {"selection","instance","installation","resources"}
                    and record["selection"] == selection and isinstance(record["resources"],dict))
            require(re.fullmatch(r"[a-f0-9]{32}",record["installation"])
                    and re.fullmatch(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}",record["instance"]))
        except (AttributeError, OSError, TypeError, ValueError, RecursionError) as error:
            raise workspace.InstallError(reason) from error
    setup = {key:record[key] for key in ("instance","installation")}
    workspace.require(candidate.get("setup",setup) == setup, reason)
    resources = {}
    for name,(created,mount) in volumes.items():
        info = Path(mount).lstat()
        workspace.require(stat.S_ISDIR(info.st_mode), reason)
        resources[name] = [created,mount,info.st_dev,info.st_ino]
    if network:
        resources["network"] = network["Id"]
    for cid,service in workspace.inspect_many("container",ids).items():
        labels = service["Config"].get("Labels") or {}
        workspace.require(labels.get("io.polysia.setup") == setup["installation"], reason)
        resources["container:"+cid] = service["Created"]
    workspace.require(all(key in resources and resources[key]==value
                          for key,value in record["resources"].items()), reason)
    if resources != record["resources"]:
        write_json(path, dict(record,resources=resources), 0o600)
    candidate["setup"] = setup


def existing_owner(project, port, destination, inventory, candidate, pending):
    """Reopening the same verified release must not recreate services or change controls."""
    import workspace
    from ops import owner_contract, status

    volume = inventory[0].get(project + "_update-state")
    state = Path(volume[1]) if volume else None
    contract = owner_contract()
    workspace.require(not state or not os.path.lexists(state/"workspace-hold.json"),
                      "Check the protected workspace hold before continuing.")
    if not state or not os.path.lexists(state / contract.OWNER_FILE):
        setup_origin(pending,project,port,destination,inventory,candidate,starting=True)
        return False
    record = contract.installation_record(state)
    if os.path.lexists(pending):
        setup_origin(pending,project,port,destination,inventory,candidate)
        workspace.require(all(record.get(k)==v for k,v in candidate["setup"].items()),
                          "The installation identity changed during setup.")
    if record.get("role")=="owner" and record.get("revision")!=candidate["revision"]:
        from release_update import Installation, UpdateError
        contract.owner_binding(record,record["revision"],os.environ)
        try:
            site = Installation(project,int(port))
            workspace.require(site.prepare("process") and site.state==state
                              and site.release(candidate["revision"])==destination,
                              "Verify the selected installation before returning.")
            job = json.loads(site.manifest.read_bytes(),object_pairs_hook=fields)
            site.check_owner_return(job,record,candidate["revision"],candidate["image"])
        except (UpdateError,KeyError,TypeError,ValueError) as error:
            raise workspace.InstallError("Check the original owner installation and completed update.") from error
        candidate["previous"] = record
        return False
    workspace.require(record.get("role") in ("preparing","owner")
                      and all(record.get(key) == candidate[key] for key in ("image","receipt","revision")),
                      "Reopen the original verified candidate.")
    if record["role"] == "preparing":
        return False
    binding = contract.installation_binding(state,candidate["revision"],os.environ)
    services = {}
    image = workspace.preflight(project,"reset",port,observed=services,directory=destination)
    workspace.require(image == candidate["image"] and {"app","shadow-worker"} <= services.keys(),
                      "The original application and worker must be present.")
    pair = [services[name] for name in ("app","shadow-worker")]
    if all("POLYSIA_LIVE_ENABLED=false" in service["Config"]["Env"] for service in pair):
        return False
    workspace.require(all("POLYSIA_LIVE_BINDING="+binding in service["Config"]["Env"]
                          and "POLYSIA_LIVE_ENABLED=true" in service["Config"]["Env"] for service in pair),
                      "Check the selected worker and installation.")
    if not all(service["State"]["Running"] for service in pair):
        from ops import compose
        compose(project,"up","-d","--wait","--no-recreate","--no-build","--pull","never",
                "app","shadow-worker",directory=destination)
    observed = status(project,port,operational=True,handoff=True)
    workspace.require(observed.get("ready") and observed.get("live_enabled")
                      and observed.get("installation")==record["instance"].replace("-","")
                      and observed.get("release",{}).get("source_revision")==candidate["revision"],
                      "Check the original installation and worker in Operations.")
    return True


def install_candidate(bundle, evidence, evidence_digest, destination, project, port):
    """Select an owner-approved qualified candidate, then run its normal install."""
    import workspace
    from ops import InstallError, check_host, fact, install_ready, line, owner_contract, phase, present, select_profile, terminal

    check_host()
    workspace.local_docker()
    destination = Path(os.path.abspath(destination))
    # Keep the selected path directly usable by the private SSH launcher,
    # without evaluating user-provided shell syntax or inventing a registry.
    if not re.fullmatch(LAUNCHER_PATH, str(destination)):
        raise InstallError("Choose a release directory with shell-safe absolute path segments (letters, digits, dot, underscore or hyphen).")
    if not destination.parent.is_dir() or destination.parent.resolve() != destination.parent:
        raise InstallError("Choose a release directory in an existing operator-owned directory.")
    try:
        operator_parent(destination.parent)
    except (ValueError, OSError) as exc:
        raise InstallError("Choose a protected operator-owned directory for the release.") from exc
    view = terminal(None, install=True)
    line(sys.stderr, "PolySia / Release", strong=True)
    # Serialize release selection and retain the project lock through verified setup.
    with workspace.claim("candidate-" + sha256(os.fsencode(destination)).hexdigest()[:32]):
        with tempfile.TemporaryDirectory(dir=destination.parent) as scratch:
            try:
                with phase(view, "Verify and select candidate", quiet=True):
                    assets, source, receipt = candidate_files(bundle, evidence, evidence_digest, Path(scratch))
                    if destination == workspace.INSTALLATIONS/project/"current":
                        # Use the existing selected-release layout and keep the shortcut stable.
                        location = destination.parent/"releases"
                        selected = location/receipt["revision"]
                        if destination.is_symlink():
                            require(destination.lstat().st_uid==0 and destination.resolve(strict=True)==selected)
                            operator_parent(location)
                            destination = selected
                        elif not destination.exists():
                            location.mkdir(mode=0o755,exist_ok=True)
                            operator_parent(location)
                            select_source(source, selected, operator=True)
                            destination.symlink_to(selected,target_is_directory=True)
                            destination = selected
                            source = None
                    if source is not None:
                        select_source(source, destination, operator=True)
            except (BadZipFile, tarfile.TarError, KeyError, TypeError, ValueError, OSError) as exc:
                raise InstallError("Candidate verification failed. Check the original CI archives, receipt digest and release directory.") from exc
            image, revision = receipt["image"], receipt["revision"]
            with phase(view, "Prepare application image") as quiet_output:
                try:
                    workspace.inspect("image", image)
                except subprocess.CalledProcessError:
                    # The original CI archive contains the image ID, not an installed project tag.
                    output = subprocess.DEVNULL if view else None
                    with quiet_output():
                        subprocess.run(["docker", "image", "load", "--input", str(assets/"app.tar.zst")],
                                       check=True, timeout=600, stdout=output, stderr=output)
                workspace.verify_image(image, revision)
        fact(sys.stderr, "Directory", destination, exact=True)
        print(file=sys.stderr, flush=True)
        env = dict(os.environ, POLYSIA_PROJECT=project, POLYSIA_PORT=str(port))
        with workspace.claim(project) as lock:
            inventory = workspace.inventory(project)
            owner = not owner_contract().fixture_environment(env)
            candidate = dict(image=image, revision=revision, receipt=evidence_digest)
            pending = destination.parent/(".polysia-"+project+"-setup.json")
            if owner and existing_owner(project,port,destination,inventory,candidate,pending):
                return install_ready(project,port,directory=destination,owner=True)
            env.pop("POLYSIA_SETUP_ID",None)
            env.pop("POLYSIA_SETUP_INSTANCE",None)
            if setup := candidate.get("setup"):
                env.update(POLYSIA_SETUP_ID=setup["installation"], POLYSIA_SETUP_INSTANCE=setup["instance"])
            try:
                result = install_selected(destination, env, image, lock=lock)
            finally:
                if setup:
                    setup_origin(pending,project,port,destination,workspace.inventory(project),candidate)
            if result:
                present("Retry", "Check status in the selected directory. After repair, reuse the same "
                        "approved archives, digest, directory, project and ports.", stream=sys.stderr)
                return result
            if owner:
                if setup:
                    candidate["pending"] = pending
                select_profile(project, port, ["live"], directory=destination,candidate=candidate)
        return install_ready(project, port, directory=destination,owner=owner)


def prepare(bundle, evidence, evidence_digest, old, destination):
    """Prepare four offline assets from the original CI downloads. No upload or claim of trust."""
    import workspace

    require(not destination.exists() and not destination.is_symlink())
    with tempfile.TemporaryDirectory(dir=destination.parent) as scratch:
        assets, revision, receipt = candidate_files(bundle, evidence, evidence_digest, Path(scratch))
        require(workspace.generation(revision))
        if old is not None:
            require(workspace.same_storage(old, revision)
                    and (old/"polysia/release.txt").read_text().strip() == old.name)
        files = {path.name: digest(path) for path in assets.iterdir()}
        meta = dict(repository=REPOSITORY, version=(revision/"polysia/version.txt").read_text().strip(),
                    revision=(revision/"polysia/release.txt").read_text().strip(), image=receipt["image"],
                    protocol=2, schema=16, impact="initial-install" if old is None else "application-only",
                    files=files)
        meta["from"] = [] if old is None else [old.name]
        head = dict(meta, sizes={k: v["bytes"] for k, v in files.items()})
        if old is None:
            validate_package(meta, head)
        else:
            require(meta["revision"] != old.name)
            validate(meta, head, old)
        (assets/"polysia.json").write_text(json.dumps(meta, sort_keys=True, indent=2) + "\n")
        assets.rename(destination)
        return meta


def acquire(install, run, head):
    old = (install.root/"current").resolve(strict=True)
    require(old == install.release(old.name))
    revision = head["revision"]
    target = install.root/"releases"/revision
    with tempfile.TemporaryDirectory(dir=install.control) as scratch:
        temp = Path(scratch)
        data, source = stable_source(run, head, temp, old=old)
        install.compatible(old, source)
        image = fetch(run, head, temp, "app.tar.zst")
        require(digest(image) == data["files"][image.name] and latest(run) == head)
        select_source(source, target)
        # Production packaging saves the untagged image ID. Never retag an active installation here.
        run("docker", "image", "load", "--input", str(image), timeout=200)
        require(install.image_revision(data["image"]) == revision)
        install.stage(revision, data["image"], stable=head)


def command(*args, timeout):
    result = subprocess.run(args, text=True, capture_output=True, check=True, timeout=timeout)
    return result.stdout.strip()


def install_record(path, binding):
    if not (path.exists() or path.is_symlink()):
        return None
    operator_owned(path)
    info = path.lstat()
    require(stat.S_ISREG(info.st_mode) and not info.st_mode & 0o077 and 0 < info.st_size <= 4096)
    record = json.loads(path.read_bytes(), object_pairs_hook=fields)
    require(set(record) == set(binding) | {"complete"} and type(record["complete"]) is bool
            and all(record[key] == value for key, value in binding.items()))
    return record


def initial_target(root, binding):
    """Never turn the fresh-install path into an update or adopt unrelated state."""
    import workspace

    target, current = root/"releases"/binding["revision"], root/"current"
    if root.exists() or root.is_symlink():
        operator_parent(root)
    if target.parent.exists() or target.parent.is_symlink():
        operator_parent(target.parent)
    marker = root/"published-install.json"
    record = install_record(marker, binding)
    if current.exists() or current.is_symlink():
        require(record is not None and current.is_symlink() and current.lstat().st_uid == os.geteuid()
                and current.resolve(strict=True) == target and target.is_dir())
    else:
        # A retry before selection may leave only the exact immutable release.
        require(record is None or not record["complete"])
        require(not root.exists() or set(root.iterdir()) <= {target.parent, marker})
        require(not target.parent.exists() or set(target.parent.iterdir()) <= {target})
        require(not any(workspace.inventory(binding["project"]))
                and not workspace.docker("image", "ls", "--no-trunc", "-q", binding["project"]+"-app:latest"))
    return target, record


def install_published(tag, bootstrap, project, port, *, run=command):
    """Acquire an immutable official release, then delegate to its normal stable install."""
    import workspace
    from ops import InstallError, check_host, fact, finish_stable, line, phase, present, stable_host, terminal
    from release_update import sync_directory, write_json

    check_host()
    stable_host(project)
    workspace.local_docker()
    root = workspace.INSTALLATIONS/project
    view = terminal(project, install=True)
    line(sys.stderr, "PolySia / Release", strong=True)
    try:
        operator_parent(workspace.INSTALLATIONS)
        with phase(view, "Verify immutable release", quiet=True):
            head = latest(run, tag)
        retry = ("Inspect status first. After repair, set the tag below and repeat the original install with the same project and ports.\n"
                 f"export POLYSIA_RELEASE_TAG={tag}")
        with workspace.claim("published-" + project):
            with tempfile.TemporaryDirectory(dir=workspace.INSTALLATIONS) as scratch:
                temp = Path(scratch)
                with phase(view, "Verify release and source", quiet=True):
                    data, source = stable_source(run, head, temp, bootstrap=bootstrap)
                    require(workspace.generation(source))
                image, revision = data["image"], head["revision"]
                binding = dict(project=project, port=str(port), revision=revision, image=image,
                               tag=tag, release=head["release"])
                with workspace.claim(project):
                    target, record = initial_target(root, binding)
                    # Check an interrupted selection before any image import.
                    if target.exists() or target.is_symlink():
                        select_source(source, target, operator=True)
                    env = dict(os.environ, POLYSIA_PROJECT=project, POLYSIA_PORT=str(port))
                    if record and record["complete"]:
                        # A previous write may have renamed the marker but failed its directory sync.
                        try:
                            sync_directory(root)
                        except OSError:
                            present("Partial", "Could not confirm the completion record. Check host storage.", stream=sys.stderr)
                            present("Retry", retry, stream=sys.stderr)
                            return 1
                        present("Check", "Already installed. Reading status only. No services restarted.", stream=sys.stderr)
                        return subprocess.run([sys.executable, "-B", str(target/"tools/ops.py"), "status"],
                                              cwd=target, env=env).returncode
                    try:
                        workspace.inspect("image", image)
                    except subprocess.CalledProcessError:
                        with phase(view, "Download and load app image", quiet=True):
                            path = fetch(run, head, temp, "app.tar.zst")
                            require(digest(path) == data["files"][path.name])
                            run("docker", "image", "load", "--input", str(path), timeout=600)
                    workspace.verify_image(image, revision)
                    root.mkdir(mode=0o755, exist_ok=True)
                    target.parent.mkdir(mode=0o755, exist_ok=True)
                    select_source(source, target, operator=True)
                    marker = root/"published-install.json"
                    if record is None:
                        write_json(marker, dict(binding, complete=False), 0o600)
                    current = root/"current"
                    if not current.is_symlink():
                        current.symlink_to(target, target_is_directory=True)
            fact(sys.stderr, "Directory", target, exact=True)
            print(file=sys.stderr, flush=True)
            # The selected release owns the project lock and readiness. Only the
            # authenticated published path subsequently enables its stable agent.
            def complete():
                with workspace.claim(project):
                    initial_target(root, binding)
                    write_json(marker, dict(binding, complete=True), 0o600)

            result = install_selected(target, env, image)
            if not result:
                result = finish_stable(project, port, target, record=complete)
            if result:
                present("Retry", retry, stream=sys.stderr)
            return result
    except (OSError, KeyError, TypeError, ValueError, tarfile.TarError, subprocess.SubprocessError) as exc:
        raise InstallError("Official release installation could not be verified. Check the release, host and selected workspace; retry the same tag. Do not remove existing storage.") from exc


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description="Prepare local assets from a verified CI run. No publication.")
    parser.add_argument("bundle", type=Path, help="Original candidate ZIP")
    parser.add_argument("receipt", type=Path, help="Original release receipt ZIP")
    parser.add_argument("digest", help="Receipt artifact sha256 digest from the trusted workflow")
    parser.add_argument("--initial", action="store_true", help="Prepare the first release, with no update predecessor.")
    parser.add_argument("previous", type=Path, nargs="?", help="Supported release directory named by revision")
    parser.add_argument("output", type=Path, help="New directory for the four assets")
    args = parser.parse_args()
    if args.initial == (args.previous is not None):
        parser.error("Choose --initial or the matching previous release, not both.")
    print(json.dumps(prepare(args.bundle, args.receipt, args.digest, args.previous, args.output), sort_keys=True))
