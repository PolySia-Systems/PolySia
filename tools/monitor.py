"""Install the private Grafana companion for one verified local product project."""

from http.client import HTTPConnection
import base64
import json
import os
from pathlib import Path
import secrets
import stat
import subprocess
import sys
import tempfile

from ops import ROOT, InstallError, present


DIRECTORY = ROOT / "deploy" / "monitoring"
MARKER_WRITER = """import json, os, sys
from pathlib import Path
p = Path('/state/monitoring.json')
b = json.dumps({'project':sys.argv[1], 'port':int(sys.argv[2])}).encode()
if int(sys.argv[2]) == 0:
    p.unlink(missing_ok=True)
elif not p.exists() or p.read_bytes() != b:
    with open('/state/.monitoring-' + str(os.getpid()), 'xb') as f:
        f.write(b)
        os.fchmod(f.fileno(), 0o444)
        f.flush()
        os.fsync(f.fileno())
        tmp = f.name
    os.replace(tmp, p)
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
    subprocess.run(["docker", "run", "--rm", "--network", "none", "--read-only", "--cap-drop", "ALL",
                    "--security-opt", "no-new-privileges", "--user", "0:0", "--mount",
                    f"type=volume,source={state},target=/state", "--entrypoint", "python",
                    image, "-B", "-c", MARKER_WRITER, project, str(port)],
                   check=True, timeout=30)



def stop_companion(project, image):
    from workspace import PREFIX, compatible_checkout, docker, inspect, require

    monitor = project + "-monitor"
    def running():
        active = []
        ids = docker("container", "ls", "-aq", "--no-trunc", "--filter", "label=" + PREFIX + "project=" + monitor)
        for cid in ids.splitlines():
            info = inspect("container", cid)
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

    # Stop only inspected IDs. Compose interpolation needs the start-only
    # credentials and bind paths, which can be unavailable during recovery.
    active = running()
    if active:
        subprocess.run(["docker", "container", "stop", *active], check=True, timeout=120,
                       stdout=subprocess.DEVNULL)
        require(not running(), "Monitoring shutdown was incomplete.")
    set_marker(project, image, 0)


def provision(project, port, image, *, stop=False, quiet=False):
    if stop:
        return stop_companion(project, image)
    monitor_port = os.getenv("POLYSIA_MONITOR_PORT") or str(int(port) + 1)
    if not monitor_port.isascii() or not monitor_port.isdecimal() or not 1 <= int(monitor_port) <= 65535 or int(monitor_port) == int(port):
        raise InstallError("Choose a distinct available loopback POLYSIA_MONITOR_PORT between 1 and 65535.")
    password = credential(project)
    dashboards = password.parent / "dashboards"
    alerting = password.parent / "alerting"
    for folder, template in (
        (dashboards, DIRECTORY / "dashboards" / "overview.json"),
        (dashboards, DIRECTORY / "dashboards" / "trace.json"),
        (alerting, DIRECTORY / "provisioning" / "alerting" / "workspace.yaml"),
    ):
        folder.mkdir(mode=0o755, exist_ok=True)
        content = template.read_text(encoding="utf-8").replace("${POLYSIA_PORT}", str(int(port)))
        with tempfile.NamedTemporaryFile(dir=folder, mode="w", encoding="utf-8", delete=False) as tmp:
            tmp.write(content.replace("${POLYSIA_PROJECT}", project))
            os.fchmod(tmp.fileno(), 0o444)
        os.replace(tmp.name, folder / template.name)
        folder.chmod(0o755)
    monitor = project + "-monitor"
    env = dict(os.environ, POLYSIA_PROJECT=project, POLYSIA_MONITOR_PORT=monitor_port,
               POLYSIA_MONITOR_SECRET=str(password), POLYSIA_DASHBOARDS=str(dashboards),
               POLYSIA_ALERTING=str(alerting))
    command = ["docker", "compose", "--ansi", "never", "--env-file", os.devnull, "-f",
               str(DIRECTORY / "compose.yaml"), "--project-name", monitor]
    if not quiet:
        present("Running", "Preparing the private monitoring services and Grafana overview.", stream=sys.stderr)
    output = subprocess.DEVNULL if quiet else None
    try:
        subprocess.run(command + ["build", "grafana"], env=env, check=True, timeout=600, stdout=output, stderr=output)
        subprocess.run(command + ["up", "-d", "--wait", "--wait-timeout", "130"], env=env, check=True, timeout=600, stdout=output, stderr=output)
    except (OSError, subprocess.SubprocessError) as exc:
        raise InstallError("Monitoring setup is incomplete. Check the monitoring project's service logs and repeat Quick Install.") from exc
    connection = HTTPConnection("127.0.0.1", int(monitor_port), timeout=6)
    try:
        # Probe the browser-facing port and a real provisioned query. Never print the credential.
        credential_bytes = b"operator:" + password.read_bytes().strip()
        headers = {"Authorization": "Basic " + base64.b64encode(credential_bytes).decode("ascii")}
        connection.request("GET", "/api/datasources/proxy/uid/local-metrics/api/v1/query?query=vector%281%29",
                           headers=headers)
        response = connection.getresponse()
        data = json.loads(response.read(4096))
        if (response.status != 200 or data.get("status") != "success"
                or data.get("data", {}).get("result", [{}])[0].get("value", [None, None])[1] != "1"):
            raise InstallError("Grafana could not read its provisioned data source. Inspect the monitoring services.")
    finally:
        connection.close()
    set_marker(project, image, monitor_port)
    return int(monitor_port), password
