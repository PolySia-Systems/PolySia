"""Install the private Grafana companion for one verified local product project."""

from contextlib import ExitStack, suppress
from http.client import HTTPConnection, HTTPException
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import signal
import stat
import subprocess
import sys
import tempfile
from time import monotonic, sleep

from ops import ROOT, InstallError, compose_args, present


DIRECTORY = ROOT / "deploy" / "monitoring"
MARKER_WRITER = """import json, os, sys, tempfile
from pathlib import Path
def publish():
    p = Path('/state/monitoring.json')
    b = json.dumps({'project':sys.argv[1], 'port':int(sys.argv[2])}).encode()
    if int(sys.argv[2]) == 0:
        if not p.exists():
            return
        p.unlink()
    elif p.exists() and p.read_bytes() == b:
        return
    else:
        fd, tmp = tempfile.mkstemp(dir=p.parent, prefix='.monitoring-')
        try:
            with os.fdopen(fd, 'wb') as f:
                f.write(b)
                os.fchmod(f.fileno(), 0o444)
                f.flush()
                os.fsync(f.fileno())
            os.replace(tmp, p)
        finally:
            Path(tmp).unlink(missing_ok=True)
    fd = os.open(p.parent, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)
publish()
"""


def credential(project):
    base = Path(os.environ.get("XDG_STATE_HOME") or Path.home() / ".local/state")
    folder = base / "polysia" / project
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    metadata = folder.lstat()
    if not stat.S_ISDIR(metadata.st_mode) or metadata.st_uid != os.getuid() or metadata.st_mode & 0o077:
        raise InstallError("Store the Grafana sign-in file in the operator's private state directory.")
    path = folder / "grafana-password"
    if not path.exists():
        existing = subprocess.check_output(["docker", "volume", "ls", "-q", "--filter",
                                            f"name=^{project}-monitor_grafana$"], text=True, timeout=10)
        if existing.strip():
            raise InstallError("Recover the original operator sign-in file for this monitoring installation.")
        try:
            fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY | os.O_NOFOLLOW, 0o400)
        except FileExistsError:
            pass
        else:
            with os.fdopen(fd, "wb") as stream:
                stream.write(secrets.token_urlsafe(36).encode() + b"\n")
                stream.flush()
                os.fsync(stream.fileno())
                # Container UID 472 can read the single file mounted from its operator-only directory.
                os.fchmod(stream.fileno(), 0o444)
    info = path.lstat()
    if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o222
            or info.st_nlink != 1 or info.st_size < 32):
        raise InstallError("Recover the protected Grafana operator sign-in file before retrying.")
    return path


def set_marker(project, image, port):
    state = project + "_update-state"
    info = json.loads(subprocess.check_output(["docker", "volume", "inspect", state], timeout=10))[0]
    if (info["Driver"] != "local" or info.get("Options") or info["Labels"].get("com.docker.compose.project") != project
            or info["Labels"].get("com.docker.compose.volume") != "update-state"):
        raise InstallError("The update-state volume does not belong to this workspace.")
    subprocess.run(["docker", "run", "--rm", "--pull", "never", "--network", "none", "--read-only", "--cap-drop", "ALL",
                    "--security-opt", "no-new-privileges", "--user", "0:0", "--mount",
                    f"type=volume,source={state},target=/state", "--entrypoint", "python",
                    image, "-B", "-c", MARKER_WRITER, project, str(port)],
                   check=True, timeout=30)



def running_companions(project):
    from workspace import PREFIX, compatible_checkout, docker, inspect_many, require

    monitor = project + "-monitor"
    active = []
    ids = docker("container", "ls", "-aq", "--no-trunc", "--filter", "label=" + PREFIX + "project=" + monitor)
    for cid, info in inspect_many("container", ids.splitlines()).items():
        labels = info["Config"].get("Labels") or {}
        service = labels.get(PREFIX + "service")
        directory = Path(labels.get(PREFIX + "project.working_dir", ""))
        require(info["Id"] == cid and labels.get(PREFIX + "project") == monitor
                and labels.get(PREFIX + "oneoff", "").lower() == "false"
                and service in {"collector", "metrics", "logs", "traces", "query", "grafana"}
                and info["Name"] == f"/{monitor}-{service}-1"
                and directory.is_absolute() and directory.resolve() == directory
                and directory.parts[-2:] == ("deploy", "monitoring"),
                "Unexpected monitoring service or checkout.")
        compatible_checkout(project, directory.parents[1], ROOT)
        if info["State"]["Running"]:
            active.append(cid)
    return active


def stop_companion(project, image):
    from workspace import require

    # Stop only inspected IDs. Compose interpolation needs the start-only
    # credentials and bind paths, which can be unavailable during recovery.
    active = running_companions(project)
    if active:
        subprocess.run(["docker", "container", "stop", *active], check=True, timeout=120,
                       stdout=subprocess.DEVNULL)
        require(not running_companions(project), "Monitoring shutdown was incomplete.")
    set_marker(project, image, 0)


def render_configuration(root, project, port):
    dashboards, alerting = root / "dashboards", root / "alerting"
    for folder in (dashboards, alerting):
        folder.mkdir(mode=0o755, exist_ok=True)
        info = folder.lstat()
        if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o022:
            raise InstallError("Check monitoring configuration directory ownership and permissions.")
        if stat.S_IMODE(info.st_mode) != 0o755:
            folder.chmod(0o755)
    for folder, template in (
        (dashboards, DIRECTORY / "dashboards" / "overview.json"),
        (dashboards, DIRECTORY / "dashboards" / "trace.json"),
        (alerting, DIRECTORY / "provisioning" / "alerting" / "workspace.yaml"),
    ):
        text = template.read_text(encoding="utf-8").replace("${POLYSIA_PORT}", str(int(port)))
        content = text.replace("${POLYSIA_PROJECT}", project).encode()
        target = folder / template.name
        try:
            info = target.lstat()
        except FileNotFoundError:
            pass
        else:
            if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid()
                    or info.st_nlink != 1 or stat.S_IMODE(info.st_mode) != 0o444):
                raise InstallError("Check protected monitoring configuration files.")
            if target.read_bytes() == content:
                continue
        fd, tmp = tempfile.mkstemp(dir=folder)
        try:
            with os.fdopen(fd, "wb") as stream:
                stream.write(content)
                os.fchmod(stream.fileno(), 0o444)
                stream.flush()
                os.fsync(stream.fileno())
            os.replace(tmp, target)
        finally:
            Path(tmp).unlink(missing_ok=True)
    return dashboards, alerting


BUILD_LABEL = "org.polysia.grafana.inputs"


def grafana_inputs():
    # The Dockerfile uses only digest-pinned stages and a checksum-pinned plugin.
    # No host files are copied from the build context.
    digest = hashlib.sha256()
    for name in ("Grafana.Dockerfile", "compose.yaml"):
        digest.update(hashlib.sha256((DIRECTORY / name).read_bytes()).digest())
    return digest.hexdigest()


def reusable_grafana(monitor, inputs):
    from workspace import IMAGE, PREFIX, inspect

    def owned(kind, name):
        try:
            resource = inspect(kind, name)
        except subprocess.CalledProcessError:
            return None
        labels = resource["Config"].get("Labels") or {}
        if labels.get(PREFIX + "project") != monitor or labels.get(PREFIX + "service") != "grafana":
            raise InstallError("Check the owner of the Grafana image and container before retrying.")
        return resource

    built = owned("image", monitor + "-grafana")
    installed = owned("container", monitor + "-grafana-1")
    if not built or not installed:
        return False
    return (built["Os"] == "linux" and built["Architecture"] == "amd64"
            and re.fullmatch(IMAGE, built["Id"]) is not None
            and built["Config"]["Labels"].get(BUILD_LABEL) == inputs
            and installed["Name"] == f"/{monitor}-grafana-1" and installed["Image"] == built["Id"])


def prepare_images(command, env, output):
    """Overlap only image preparation. No service starts until both jobs succeed."""
    jobs = {}
    repair = "Check Docker Compose support, registry access and free disk space before retrying."
    with ExitStack() as stack:
        deadline = monotonic() + 600
        try:
            for label, args in (("Monitoring image pull", ["pull", "--ignore-buildable", "--policy", "missing"]),
                                ("Grafana build", ["build", "grafana"])):
                jobs[label] = stack.enter_context(subprocess.Popen(
                    command + args, env=env, stdout=output, stderr=output, start_new_session=True))
            while jobs:
                for label, job in jobs.copy().items():
                    if job.poll() is None:
                        continue
                    if job.returncode:
                        raise InstallError(f"{label} failed. {repair}")
                    del jobs[label]
                if jobs:
                    if monotonic() >= deadline:
                        raise InstallError(f"{' and '.join(jobs)} timed out after 600 s. {repair}")
                    sleep(0.1)
        except OSError as exc:
            raise InstallError(f"Could not prepare monitoring images. {repair}") from exc
        finally:
            # A Docker CLI child can itself have a Compose plugin process.
            for job in jobs.values():
                if job.poll() is None:
                    with suppress(ProcessLookupError):
                        os.killpg(job.pid, signal.SIGKILL)


def provision(project, port, image, *, stop=False, quiet=False):
    if stop:
        return stop_companion(project, image)
    monitor_port = os.getenv("POLYSIA_MONITOR_PORT") or str(int(port) + 1)
    if not monitor_port.isascii() or not monitor_port.isdecimal() or not 1 <= int(monitor_port) <= 65535 or int(monitor_port) == int(port):
        raise InstallError("Choose a distinct available loopback POLYSIA_MONITOR_PORT between 1 and 65535.")
    running_companions(project)
    password = credential(project)
    dashboards, alerting = render_configuration(password.parent, project, port)
    monitor = project + "-monitor"
    inputs = grafana_inputs()
    env = dict(os.environ, POLYSIA_PROJECT=project, POLYSIA_MONITOR_PORT=monitor_port,
               POLYSIA_GRAFANA_INPUTS=inputs,
               POLYSIA_MONITOR_SECRET=str(password), POLYSIA_DASHBOARDS=str(dashboards),
               POLYSIA_ALERTING=str(alerting))
    command = compose_args(monitor, DIRECTORY)
    if not quiet:
        present("Running", "Preparing the private monitoring services and Grafana overview.", stream=sys.stderr)
    output = subprocess.DEVNULL if quiet else None
    try:
        if not reusable_grafana(monitor, inputs):
            prepare_images(command, env, output)
        subprocess.run(command + ["up", "-d", "--no-build", "--wait", "--wait-timeout", "130"],
                       env=env, check=True, timeout=600, stdout=output, stderr=output)
        if not reusable_grafana(monitor, inputs):
            raise InstallError("Grafana build inputs or installed image differ. Check the monitoring project.")
    except (OSError, subprocess.SubprocessError) as exc:
        raise InstallError("Monitoring setup is incomplete. Check the monitoring project's service logs.") from exc
    connection = HTTPConnection("127.0.0.1", int(monitor_port), timeout=6)
    try:
        # Probe the browser-facing port and a real provisioned query. Never print the credential.
        credential_bytes = b"operator:" + password.read_bytes().strip()
        headers = {"Authorization": "Basic " + base64.b64encode(credential_bytes).decode("ascii")}
        connection.request("GET", "/api/datasources/proxy/uid/local-metrics/api/v1/query?query=vector%281%29",
                           headers=headers)
        response = connection.getresponse()
        match response.status, json.loads(response.read(4096)):
            case 200, {"status": "success", "data": {"result": [{"value": [_, "1"]}]}}:
                pass
            case _:
                raise InstallError("Grafana could not read its provisioned data source. Inspect the monitoring services.")
    except (HTTPException, ValueError, RecursionError) as exc:
        raise InstallError("Unexpected Grafana response. Inspect the monitoring services.") from exc
    finally:
        connection.close()
    set_marker(project, image, monitor_port)
    return int(monitor_port), password
