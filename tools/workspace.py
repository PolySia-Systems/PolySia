"""Read-only checks for a local, single-release Compose workspace."""

from contextlib import contextmanager
import io
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import sys
import tarfile
import tempfile

from ops import ROOT, InstallError, compose, compose_args


INSTALLATIONS = Path("/opt")
RESTORED = r"polysia-r-[a-f0-9]{30}"
AGENT_FILES = ("ops.py", "workspace.py", "release_update.py", "release_supply.py")
# The installed agent reads both archives as data. Keep writers, retained identities,
# admission and recovery together, including definitions reached through local imports.
COMPATIBLE = (
    "compose.yaml", "deploy/001-owner.sql", "deploy/monitoring/compose.yaml",
    ".dockerignore", "Dockerfile", "pyproject.toml", "uv.lock", "tools/sync.py",
    "tools/maintenance.py", "tools/monitor.py", "tools/alerts.py", *("tools/" + name for name in AGENT_FILES),
    *("polysia/" + name + ".py" for name in (
        "__init__", "foundation", "initialize", "storage_schema", "projections", "errors",
        "value_types", "clock", "lifetime", "operating", "search_contract", "strategy_models",
        "wallet_models", "wallet_bookmarks", "api/wallets", "api/__init__", "api/query_types", "discovery_models", "discovery_schema", "discovery_workspace",
        "drafts", "draft_records", "strategy_terms", "joint_identity", "explore", "discovery_data",
        "discovery_search", "discovery_sample", "discovery_cost", "discovery_recording",
        "discovery_trials", "discovery_review", "discovery_history", "discovery_copy",
        "discovery_measures", "discovery_peers", "discovery_capture", "discovery_detail", "perps", "shadow_period",
        "pricing", "public_identity", "strategy_policy", "shadow_evidence", "shadow_capacity",
        "shadow_store", "shadow_cycle", "shadow_match", "shadow_match_worker", "shadow_public",
        "shadow_worker", "joint_shadow", "joint_exposure", "joint_coverage", "joint_forward",
        "joint_source", "joint_tape", "joint_workspace", "public_books", "public_http", "public_transport",
        "public_sdk", "execution_operator", "execution_report", "backup_web", "web",
        "api/boundary", "api/models", "api/research", "api/accounts", "api/read_controls", "api/runs", "api/shared",
        "read_limits", "read_operator", "account_access", "execution_statement", "api/owner", "api/read_handoff", "execution", "execution_recovery",
        "execution_orders", "execution_evidence", "execution_host", "execution_worker", "execution_session",
        "read_recovery", "release_request", "backup", "backup_capacity", "backup_contract",
    )),
)
PREFIX = "com.docker.compose."
VOLUMES = {"database", "socket", "update-state", "update-inbox", "order-runtime"}
IMAGE = r"sha256:[0-9a-f]{64}"
REVISION = r"[0-9a-f]{40}"
RECOVER = "Inspect the project from its matching release before retrying. Keep existing storage intact."


def require(condition, reason):
    if not condition:
        raise InstallError(f"{reason} {RECOVER}")


@contextmanager
def claim(project, *, inherited=None):
    """Serialize local commands, including different checkouts and operator accounts."""
    require(sys.platform == "linux", "Use the supported Linux Docker host.")
    address = b"\0polysia-ops-" + project.encode("ascii")
    if inherited is not None:
        # A selected installer can share only the parent's actual project lock.
        with socket.socket(fileno=int(inherited)) as lock:
            require(lock.family == socket.AF_UNIX and lock.type == socket.SOCK_STREAM and lock.getsockname() == address,
                    "The inherited installation lock does not match this project.")
            yield lock
        return
    with socket.socket(socket.AF_UNIX) as lock:
        try:
            lock.bind(address)
        except OSError as exc:
            raise InstallError("Cannot claim this project. Check for another operation before retrying.") from exc
        yield lock


def ownership_operation(command):
    """Report only fixed labels for local preflight operations."""
    match command:
        case ["docker", "compose", *_]:
            return "Compose configuration"
        case ["docker", "context", "inspect", *_]:
            return "Docker context inspection"
        case ["docker", kind, verb, *_] if (
                kind in ("container", "network", "volume", "image") and verb in ("ls", "inspect")):
            return f"{kind} inventory" if verb == "ls" else f"{kind} inspection"
        case ["docker", "cp", *_]:
            return "installation marker read"
        case ["docker", "create", *_]:
            return "temporary container creation"
        case ["docker", "rm", *_]:
            return "temporary container cleanup"
        case ["docker", "exec", *_]:
            return "running container check"
        case ["docker", "run", *_]:
            return "isolated volume check"
        case _:
            return "workspace preflight"


def docker(*args):
    return subprocess.check_output(["docker", *args], text=True, timeout=15,
                                   stderr=subprocess.DEVNULL).strip()


def inspect(kind, name):
    return json.loads(docker(kind, "inspect", name))[0]


def inspect_many(kind, names, *, run=None):
    """Match one bounded Docker reply by identity, never by position."""
    if not names:
        return {}
    key = {"container": "Id", "volume": "Name"}[kind]
    expected = set(names)
    require(len(names) == len(expected) <= 6, "Unexpected project resource count.")
    if kind == "container":
        require(all(re.fullmatch(r"[a-f0-9]{64}", name) for name in expected), "Expected full container IDs.")
    records = json.loads((run or docker)(kind, "inspect", *sorted(expected)))
    reason = f"Unexpected {kind} inspection result."
    require(isinstance(records, list) and len(records) == len(expected), reason)
    found = {}
    for record in records:
        name = record.get(key) if isinstance(record, dict) else None
        require(isinstance(name, str) and name in expected and name not in found, reason)
        found[name] = record
    return found


def small_file(container, path):
    # Also works on stopped services. Never extract files into the host checkout.
    copied = subprocess.check_output(["docker", "cp", container + ":" + path, "-"],
                                     stderr=subprocess.DEVNULL, timeout=10)
    with tarfile.open(fileobj=io.BytesIO(copied)) as archive:
        item = archive.next()
        require(item and item.isfile() and item.size <= 64, "Unexpected release or storage marker.")
        return archive.extractfile(item).read().decode("ascii").strip()


def verify_image(image, revision):
    # A database-only installation has no app container to inspect. Read the
    # embedded revision from a stopped, unmounted image without running its code.
    container = docker("create", "--network", "none", "--read-only", "--pull", "never", image)
    verified = False
    try:
        require(small_file(container, "/app/polysia/release.txt") == revision,
                "The local application image belongs to a different release.")
        verified = True
    finally:
        try:
            docker("rm", "--volumes", container)
        except (OSError, subprocess.SubprocessError):
            if verified:
                raise
            # Keep the original ownership failure and report the second failure separately.
            print("Cleanup failed  Inspect the temporary verification container in Docker.", file=sys.stderr)


def postgres_major(release):
    # The privileged updater also runs this check from its installed copy.
    # Read the protected contract as data. Never load code from a release.
    source = (release / "polysia/backup_contract.py").read_bytes()
    versions = re.findall(rb"^POSTGRES_MAJOR = ([1-9][0-9]*)\r?$", source, re.MULTILINE)
    require(len(versions) == 1, "Missing or ambiguous PostgreSQL major.")
    return int(versions[0])


def restore_installation():
    """Only an empty project at its own selected immutable release can be acquired."""
    base = ROOT.parent.parent
    selected = base / "current"
    require(re.fullmatch(RESTORED, base.name) and base.parent == INSTALLATIONS
            and ROOT.parent.name == "releases" and re.fullmatch(REVISION, ROOT.name)
            and selected.is_symlink() and selected.resolve() == ROOT
            and (ROOT / "polysia/release.txt").read_text().strip() == ROOT.name
            and base.stat().st_uid == 0 and not base.stat().st_mode & 0o022,
            "Expected a new protected recovery installation at its selected release.")
    return base.name


def same_storage(old, target):
    return (generation(old) and generation(target)
            and all((old / f).read_bytes() == (target / f).read_bytes() for f in COMPATIBLE))


def generation(release):
    # Earlier installed agents refuse a v2 target. Matching markers alone never suffice.
    return (release / "polysia/update-contract.txt").read_bytes() == b"2\n"


def compatible_checkout(project, directory, release):
    if directory == release:
        return
    # The supported updater replaces only app and worker. The original DB
    # container retains its init-script bind and its original checkout label.
    base = INSTALLATIONS / project
    require(release.parent == directory.parent == base / "releases"
            and re.fullmatch(REVISION, directory.name)
            and (base / "current").resolve() == release
            and (directory / "polysia/release.txt").read_text().strip() == directory.name
            and same_storage(directory, release),
            "The service belongs to another installation.")


def check_database(info, reference, major, *, initialized, resume_image=None, expected=None):
    config = info["Config"]
    directory = f"/var/lib/postgresql/{major}/docker"
    pinned = inspect("image", reference)
    require(config["Image"] == reference
            and info["Image"] == pinned["Id"]
            and config["Cmd"] == ["postgres", "-c", "listen_addresses="]
            and info["HostConfig"]["NetworkMode"] == "none"
            and not any(value.startswith(("PGHOST", "PGSERVICE", "PGUSER=")) for value in config["Env"])
            and f"PGDATA={directory}" in config["Env"], "Unexpected PostgreSQL image or configuration.")
    if not initialized:
        return
    if expected is not None:
        # A stopped/created DB must execute the pinned image's actual entrypoint
        # and expected bootstrap variables, not a lookalike container.
        image_config = pinned["Config"]
        env = dict(item.split("=", 1) for item in image_config["Env"])
        env.update(expected["environment"])
        require(config.get("Entrypoint") == image_config["Entrypoint"]
                and len(config["Env"]) == len(env)
                and dict(item.split("=", 1) for item in config["Env"]) == env
                and config.get("Healthcheck", {}).get("Test") == expected["healthcheck"]["test"],
                "Unexpected PostgreSQL bootstrap configuration.")
    try:
        version = small_file(info["Id"], directory + "/PG_VERSION")
    except subprocess.CalledProcessError:
        # Before initdb writes PG_VERSION a freshly created DB can have empty
        # directories copied by Docker. Nonempty data without a marker is not
        # a proven installation and must not be booted or altered.
        require(resume_image and empty_install_volumes(resume_image,
                {next(m["Name"] for m in info["Mounts"] if m["Destination"] == "/var/lib/postgresql")},
                directories=True), "Unverified or incomplete PostgreSQL data directory.")
    else:
        require(version == str(major), "Unexpected PostgreSQL data directory or major.")
    if info["State"]["Running"] and not resume_image:
        actual = docker("exec", "--user", "postgres", info["Id"], "psql", "-XqAt",
                        "-v", "ON_ERROR_STOP=1", "-d", "polysia", "-c",
                        "SELECT current_setting('server_version_num')::integer / 10000, "
                        "current_setting('data_directory')")
        require(actual == f"{major}|{directory}", "The running PostgreSQL server differs.")


def check_service(project, info, volumes, port, release, applications, *, operational=False):
    config = info["Config"]
    labels = config.get("Labels") or {}
    service = labels.get(PREFIX + "service")
    directory = Path(labels.get(PREFIX + "project.working_dir", ""))
    require(service in ("app", "shadow-worker", "db")
            and info["Name"] == f"/{project}-{service}-1"
            and labels.get(PREFIX + "project") == project
            and labels.get(PREFIX + "oneoff", "").lower() == "false"
            and directory.is_absolute() and directory.resolve() == directory,
            "Unexpected container or competing operator.")
    mounts = {m["Destination"]: (m["Type"], m.get("Name") or m["Source"], m["RW"])
              for m in info["Mounts"]}
    expected = {"/var/run/postgresql": ("volume", project + "_socket", service == "db")}
    if service == "db":
        compatible_checkout(project, directory, release)
        expected["/var/lib/postgresql"] = ("volume", project + "_database", True)
        expected["/docker-entrypoint-initdb.d/001-owner.sql"] = (
            "bind", str(directory / "deploy/001-owner.sql"), False)
    else:
        require(directory in applications, "The service belongs to another release directory.")
        expected["/run/polysia-update/state"] = ("volume", project + "_update-state", False)
        expected["/run/polysia-orders/writer"] = ("volume", project + "_order-runtime", service=="shadow-worker")
        if service == "app":
            expected["/run/polysia-update/inbox"] = ("volume", project + "_update-inbox", True)
        ports = info["HostConfig"].get("PortBindings") or {}
        bindings = {"8000/tcp": [{"HostIp": "127.0.0.1", "HostPort": str(port)}]}
        profile = sorted(value for value in config["Env"] if value.startswith(
            ("POLYSIA_LIVE_ENABLED=", "POLYSIA_EXECUTION_MODE=", "POLYSIA_LIVE_BINDING=")))
        shadow = ["POLYSIA_EXECUTION_MODE=shadow", "POLYSIA_LIVE_ENABLED=false"]
        bound = (operational and len(profile)==3 and profile[0]=="POLYSIA_EXECUTION_MODE=live"
                 and re.fullmatch(r"POLYSIA_LIVE_BINDING=[a-f0-9-]{36}@[a-f0-9]{64}",profile[1])
                 and profile[2]=="POLYSIA_LIVE_ENABLED=true")
        require(ports == (bindings if service == "app" else {})
                and (info["HostConfig"]["NetworkMode"] == project + "_default"
                     or service=="shadow-worker" and info["HostConfig"]["NetworkMode"]=="none")
                and not any(value.startswith(("PGHOSTADDR=", "PGSERVICE")) for value in config["Env"])
                and (profile in (shadow,sorted(shadow+["POLYSIA_LIVE_BINDING="])) or bound)
                and {"PGHOST=/var/run/postgresql", "PGDATABASE=polysia", "PGUSER=nobody",
                     "POLYSIA_ENVIRONMENT_NAME=" + project}.issubset(config["Env"]),
                "Unexpected service port or runtime environment.")
    require(mounts == expected and all(m["Name"] in volumes for m in info["Mounts"]
                                       if m["Type"] == "volume"), "Storage mounts differ.")
    return service


def inventory(project):
    names = {project + "_" + key for key in VOLUMES}
    label = "label=" + PREFIX + "project=" + project
    volumes = {}
    found = set(docker("volume", "ls", "-q", "--filter", label).splitlines())
    found.update(docker("volume", "ls", "-q", "--filter", f"name=^{project}_").splitlines())
    require(found <= names, "Unexpected project volumes.")
    for name, data in inspect_many("volume", found).items():
        labels = data.get("Labels") or {}
        require(data["Driver"] == "local" and not data.get("Options")
                and labels.get(PREFIX + "project") == project
                and labels.get(PREFIX + "volume") == name[len(project) + 1:],
                "Unknown storage owner or nonlocal volume.")
        volumes[name] = (data["CreatedAt"], data["Mountpoint"])
    ids = set(docker("container", "ls", "-aq", "--no-trunc", "--filter", label).splitlines())
    ids.update(docker("container", "ls", "-aq", "--no-trunc", "--filter",
                      f"name=^/{project}-(app|db|shadow-worker)-1$").splitlines())
    if volumes:
        filters = [item for name in volumes for item in ("--filter", "volume=" + name)]
        ids.update(docker("container", "ls", "-aq", "--no-trunc", *filters).splitlines())
    network = project + "_default"
    networks = set(docker("network", "ls", "--format", "{{.Name}}", "--filter", label).splitlines())
    networks.update(docker("network", "ls", "--format", "{{.Name}}", "--filter",
                           f"name=^{network}$").splitlines())
    require(networks <= {network}, "Unexpected project network.")
    net = inspect("network", network) if networks else None
    if net:
        labels = net.get("Labels") or {}
        require(net["Driver"] == "bridge" and labels.get(PREFIX + "project") == project
                and labels.get(PREFIX + "network") == "default", "Unexpected network owner.")
    return volumes, ids, net


def local_docker():
    require(os.getenv("DOCKER_HOST", "unix://").startswith("unix://")
            and docker("context", "inspect", "--format", "{{.Endpoints.docker.Host}}").startswith("unix://"),
            "Use the local Docker daemon.")


def resources(project, action, port, release, applications, config, *, candidate_image=None):
    """Check local resources for an operator command or the installed updater."""
    major = postgres_major(release)
    reference = config["services"]["db"]["image"]
    require(re.fullmatch(rf"postgres:{major}\.[^@]+@{IMAGE}", reference)
            and config["services"]["app"]["image"] == project + "-app"
            and config["services"]["shadow-worker"]["image"] == project + "-app",
            "The release image references differ.")
    volumes, ids, network = inventory(project)
    image = docker("image", "ls", "--no-trunc", "-q", project + "-app:latest")
    require(not image or re.fullmatch(IMAGE, image), "The application image is ambiguous.")
    if candidate_image is not None:
        require(action == "setup" and re.fullmatch(IMAGE, candidate_image)
                and (not image or image == candidate_image),
                "The selected application image differs.")
    if action == "new-clone":
        require(not (volumes or ids or network or image), "The generated restore project is in use.")
        return image, volumes, network, {}
    services = {}
    for info in inspect_many("container", ids).values():
        name = check_service(project, info, volumes, port, release, applications,
                             operational=action in ("profile","reset","owner","stop","shadow","prepare"))
        require(name not in services, "Duplicate workspace service.")
        services[name] = info
    if network:
        for cid, peer in (network.get("Containers") or {}).items():
            require(cid in ids or peer["Name"] == project + "-monitor-collector-1",
                    "Unexpected workspace network peer.")
    require(network or not (services.keys() - {"db"}), "Missing workspace network.")
    db = services.get("db")
    if not db:
        if volumes or ids or network:
            # Only a qualified candidate may resume an interrupted Compose
            # creation before a database container records the release path.
            # Never adopt a nonempty volume or an occupied network.
            require(action == "setup" and candidate_image and image == candidate_image
                    and not ids and not (network and network.get("Containers")),
                    "Missing database or unverifiable remaining resources.")
            verify_image(image, (release / "polysia/release.txt").read_text(encoding="ascii").strip())
            require(empty_install_volumes(image, volumes),
                    "Remaining storage is not empty. Use the original installation or recovery.")
        else:
            require(action == "setup", "Missing database.")
    else:
        # A created DB or its temporary initialization server is not ready yet.
        # Inspect its exact Compose ownership/config now; verify PG_VERSION and
        # the running server after the normal no-recreate health wait.
        initializing = candidate_image and (not db["State"]["Running"]
                                             or db["State"].get("Health", {}).get("Status") != "healthy")
        if initializing:
            require(image == candidate_image, "The original candidate image is unavailable for retry.")
            verify_image(image, (release / "polysia/release.txt").read_text(encoding="ascii").strip())
        check_database(db, reference, major, initialized=action not in ("acquired", "stop"),
                       resume_image=image if initializing else None,
                       expected=config["services"]["db"] if candidate_image else None)
        if action in ("clone", "backup", "shadow", "initialize", "running", "update","prepare","profile"):
            require(db["State"]["Running"], "Start the matching database first.")
    return image, volumes, network, services


def empty_install_volumes(image, volumes, *, directories=False):
    if not volumes:
        return True
    mounts, paths = [], []
    for index, name in enumerate(sorted(volumes)):
        target = f"/check/{index}"
        mounts.extend(("--mount", f"type=volume,source={name},target={target},readonly,volume-nocopy"))
        paths.append(target)
    # No initialization or writes: an existing nonempty database or control
    # volume without its owning DB container must stay untouched.
    listing = 'find "$path" -mindepth 1 ! -type d -print -quit' if directories else 'ls -A "$path"'
    return docker("run", "--rm", "--pull", "never", "--network", "none", "--read-only",
                  "--cap-drop", "ALL", "--cap-add", "DAC_OVERRIDE", "--security-opt", "no-new-privileges",
                  "--user", "0:0", *mounts, "--entrypoint", "sh", image, "-ec",
                  f'for path do entries=$({listing}); if [ -n "$entries" ]; then echo nonempty; exit; fi; done; echo empty',
                  "check-empty", *paths) == "empty"


def check_update_hold(project, image, services, volumes):
    state = project + "_update-state"
    if state not in volumes:
        return
    root = "/run/polysia-update/state"
    probe = ("sh", "-ec", 'cd "$1"; ls -A >/dev/null; '
             'if [ -e workspace-hold.json ] || [ -L workspace-hold.json ]; then echo held; else echo clear; fi',
             "check-hold", root)
    for service in ("app", "shadow-worker"):
        info = services.get(service)
        if info and info["State"]["Running"]:
            result = docker("exec", info["Id"], *probe)
            break
    else:
        # A fresh restore can have only the verified DB image before its first build.
        result = docker("run", "--rm", "--pull", "never", "--network", "none", "--read-only",
                        "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--mount",
                        f"type=volume,source={state},target={root},readonly", "--entrypoint", probe[0],
                        image or services["db"]["Image"], *probe[1:])
    require(result == "clear", "Check the update hold with the installed release agent's status command.")


def preflight(project, action, port=None, *, observed=None, candidate_image=None, directory=None):
    """Return the immutable application image and a fingerprint for restore cleanup."""
    directory = directory or ROOT
    local_docker()
    revision = (directory / "polysia/release.txt").read_text(encoding="ascii").strip()
    require(re.fullmatch(REVISION, revision), "Use a trusted Git archive of the qualified commit.")
    base = INSTALLATIONS / project
    if directory.parent == base / "releases" and (base / "current").is_symlink():
        require((base / "current").resolve() == directory, "Use the currently selected release.")
    port = port or os.getenv("POLYSIA_PORT", "18765")
    config = json.loads(compose(project, "config", "--format", "json", capture=True, quiet=True,directory=directory))
    image, volumes, network, services = resources(project, action, port, directory, {directory}, config,
                                                  candidate_image=candidate_image)
    if action == "new-clone":
        return
    if action in ("clone", "acquired"):
        require(set(services) == {"db"} and not image and not (network and network.get("Containers")),
                "Unexpected restore project resources.")
        return services["db"]["Id"], volumes, network and network["Id"]
    if action == "stop":
        return
    if action in ("running","prepare"):
        require(all(name in services and services[name]["State"]["Running"]
                    for name in ("app", "shadow-worker")), "Both workspace services must be running.")
    for service in ("app", "shadow-worker"):
        if service in services:
            info = services[service]
            require(info["Image"] == image
                    and small_file(info["Id"], "/app/polysia/release.txt") == revision,
                    "The app, worker or local image differs. Inspect the staged update.")
    if image and not (services.keys() - {"db"}):
        verify_image(image, revision)
    if action != "setup":
        require(image, "The application image is unavailable. Use setup from the matching release.")
    if action in ("setup", "start","prepare","profile","reset"):
        check_update_hold(project, image, services, volumes)
    if action in ("setup", "initialize", "start", "running","prepare","profile","reset") and observed is not None:
        observed.update(services)
    return image


@contextmanager
def application_image(image):
    """Pin Compose invocations to the inspected local image, not its mutable tag."""
    require(re.fullmatch(IMAGE, image or ""), "Expected an exact local application image.")
    with tempfile.TemporaryDirectory() as directory:
        override = Path(directory) / "image.yaml"
        override.write_text(f"services:\n  app:\n    image: {image}\n    build: !reset null\n"
                            f"  shadow-worker:\n    image: {image}\n")
        yield override


@contextmanager
def one_off(project, image, module, *args):
    # Preserve the release's mounts, environment and stdin. A retag after
    # preflight cannot change which image the temporary container executes.
    with application_image(image) as override:
        setup = (["-e", "POLYSIA_SETUP_ID", "-e", "POLYSIA_SETUP_INSTANCE"]
                 if module == "initialize" and os.getenv("POLYSIA_SETUP_ID") else [])
        yield [*compose_args(project, ROOT, override), "run", "--rm", "--no-deps", "--pull", "never",
               "-T", *setup, "app", "python", "-m", "polysia." + module, *args]
