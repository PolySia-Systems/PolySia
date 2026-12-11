"""Operate the loopback PolySia development stack with Docker Compose."""

import argparse
from contextlib import contextmanager, nullcontext
from http.client import HTTPConnection, HTTPException
import io
import json
import os
from pathlib import Path
import platform
import re
import shutil
import subprocess
import tarfile
import sys
import unicodedata
from time import monotonic


ROOT = Path(__file__).resolve().parents[1]


HEALTH_ERRORS = {"unexpected_http_response", "app_unavailable", "unexpected_service",
                 "database_unavailable", "frontend_incomplete", "schema_missing", "schema_incompatible",
                 "schema_uninitialized", "schema_mismatch", "runtime_package_missing"}


# The host can run independently of application dependencies. Only accept the known
# diagnostic actions for a health reason; remote text and database output are untrusted.
SCHEMA_ACTION = "Check the installed schema and release in Operations."
HEALTH_ACTIONS = {
    "database_unavailable": "Check the database service and read back durable state.",
    "frontend_incomplete": "Check the locked build and its installed assets.",
    "schema_missing": SCHEMA_ACTION,
    "schema_uninitialized": SCHEMA_ACTION,
    "schema_incompatible": SCHEMA_ACTION,
    "schema_mismatch": SCHEMA_ACTION,
    "runtime_package_missing": "Check the installed release and rebuild its locked image.",
}


def incident(state, project):
    reason = state.get("error")
    diagnostic = state.get("diagnostic")
    if not isinstance(reason, str) or not isinstance(diagnostic, dict):
        return None
    reference = diagnostic.get("reference")
    action = HEALTH_ACTIONS.get(reason)
    if (not action or diagnostic.get("scope") != "health" or diagnostic.get("reason") != reason
            or diagnostic.get("next_action") != action or not isinstance(reference, str)
            or not re.fullmatch(r"[a-f0-9]{32}", reference)):
        return None
    command = (f"docker compose --project-name {project} logs --no-color --no-log-prefix "
               f"--tail 250 app | grep -F {reference}")
    return action, [("Reference", reference), ("Find event", command)]


def literal(value):
    return "".join(char for char in str(value) if unicodedata.category(char) not in {"Cc", "Cf", "Cs"})


def progress(message):
    # Maintenance commands produce JSON receipts. Their milestone stream stays plain.
    print("Running  " + literal(message), file=sys.stderr, flush=True)


def interactive():
    return (sys.stdout.isatty() and sys.stderr.isatty() and "NO_COLOR" not in os.environ
            and os.getenv("TERM") != "dumb" and hasattr(os, "geteuid") and os.geteuid() != 0
            and sys.stderr.encoding and sys.stderr.encoding.lower().replace("-", "") == "utf8")


def terminal(project, *, install=False):
    if interactive():
        from operator_view import Terminal
        return Terminal(project, install=install)
    return None


@contextmanager
def phase(view, title):
    if view:
        with view.phase(title):
            yield
    else:
        progress(title + ".")
        yield


def present(label, message, *, stream=None):
    stream = sys.stdout if stream is None else stream
    line = label + "  " + literal(message)
    encoding = stream.encoding or "utf-8"
    print(line.encode(encoding, errors="backslashreplace").decode(encoding), file=stream, flush=True)


def compose(project, *args, capture=False, timeout=180, quiet=False, stderr=None):
    result = subprocess.run(
        ["docker", "compose", "--ansi", "never", "--env-file", os.devnull,
         "--file", str(ROOT / "compose.yaml"), "--project-name", project, *args],
        cwd=ROOT, timeout=timeout, check=True, stdout=subprocess.PIPE if capture else (subprocess.DEVNULL if quiet else sys.stderr),
        stderr=stderr if stderr is not None else (subprocess.DEVNULL if quiet else None),
        text=True,
    )
    return result.stdout


def application(project, module, *args, capture=False, quiet=False, stderr=None):
    return compose(project, "run", "--rm", "--no-deps", "-T", "app", "python", "-m",
                   "polysia." + module, *args, capture=capture, quiet=quiet, stderr=stderr)


def setup(project, view=None):
    with phase(view, "Build the locked application"):
        compose(project, "build", "app", timeout=900, quiet=bool(view))
    with phase(view, "Initialize workspace storage"):
        compose(project, "up", "-d", "--wait", "--wait-timeout", "90", "db", quiet=bool(view))
        psql = ("exec", "-T", "--user", "postgres", "db", "psql", "-X", "-v", "ON_ERROR_STOP=1",
                "-d", "polysia")
        owner = compose(project, *psql, "-Atc",
                        "SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname=current_database()",
                        capture=True).strip()
        if owner != "nobody":
            compose(project, *psql, "-f", "/docker-entrypoint-initdb.d/001-owner.sql", quiet=bool(view))
        if view:
            from operator_diagnostics import diagnostic_tail, initializer_failure
            try:
                with diagnostic_tail() as (stderr, tail):
                    application(project, "foundation", quiet=True, stderr=stderr)
            except subprocess.CalledProcessError as exc:
                raise InstallError(initializer_failure(project, tail)) from exc
        else:
            application(project, "foundation")


class InstallError(Exception):
    """Safe repair guidance for an incomplete install."""


def check_install(project, port):
    if not sys.platform.startswith("linux") or platform.machine() not in ("x86_64", "amd64"):
        raise InstallError("Open the trusted release on the supported Linux x86_64 host.")
    if not shutil.which("docker"):
        raise InstallError("Install Docker Engine and its Compose plugin, then repeat Quick Install.")
    for args, repair in (
            (["docker", "compose", "version"], "Install the Docker Compose plugin."),
            (["docker", "info", "--format", "{{.OSType}}"], "Check Docker daemon status and your access to it.")):
        try:
            subprocess.run(args, check=True, capture_output=True, timeout=15)
        except (OSError, subprocess.SubprocessError) as exc:
            raise InstallError(repair + " Repeat Quick Install when it is available.") from exc

    revision = (ROOT / "polysia/release.txt").read_text(encoding="ascii").strip()
    if not re.fullmatch(r"[a-f0-9]{40}", revision):
        raise InstallError("Use the trusted git archive of the qualified commit for Quick Install.")
    # An existing installation belongs to its release. The staged updater owns version changes.
    containers = compose(project, "ps", "--all", "--quiet", capture=True).splitlines()
    for container in containers:
        service = subprocess.check_output(
            ["docker", "inspect", "--format", '{{index .Config.Labels "com.docker.compose.service"}}',
             container], text=True, timeout=10).strip()
        if service in ("app", "shadow-worker"):
            # Docker copy also inspects a stopped service, before building or retagging anything.
            copied = subprocess.check_output(["docker", "cp", container + ":/app/polysia/release.txt", "-"],
                                            timeout=10)
            with tarfile.open(fileobj=io.BytesIO(copied)) as archive:
                item = archive.next()
                if not item or not item.isfile() or item.size > 64:
                    raise InstallError("Cannot verify the existing release. Inspect its recovery state.")
                if archive.extractfile(item).read().decode("ascii").strip() != revision:
                    raise InstallError("The installed release differs. Use Operations and the staged update route.")
        directory = subprocess.check_output(
            ["docker", "inspect", "--format", '{{index .Config.Labels "com.docker.compose.project.working_dir"}}',
             container], text=True, timeout=10).strip()
        if Path(directory).resolve() != ROOT:
            raise InstallError("This project belongs to another installation. Use its staged update or recovery route.")
    state = status(project, port)
    if state.get("error") in ("unexpected_service", "unexpected_http_response"):
        raise InstallError("This port serves another workspace. Check the project and its loopback port.")
    if state.get("ready") and state.get("release", {}).get("source_revision") != revision:
        raise InstallError("The installed release differs. Use Operations and the staged update route.")

    return revision


def install(project, port, view):
    started = monotonic()
    with phase(view, "Check host and release ownership"):
        revision = check_install(project, port)
    setup(project, view)
    from monitor import provision
    monitoring_failure = None
    try:
        with phase(view, "Provision private monitoring"):
            monitor_port, sign_in = provision(project, port, quiet=bool(view))
    except (OSError, ValueError, subprocess.SubprocessError, InstallError) as exc:
        monitoring_failure = str(exc) if isinstance(exc, InstallError) else (
            f"Monitoring setup failed ({type(exc).__name__}). Read its status and repeat Quick Install.")
    with phase(view, "Start workspace and Shadow worker"):
        compose(project, "up", "-d", "--wait", "--wait-timeout", "90", "app", "shadow-worker", quiet=bool(view))
    with phase(view, "Verify both images and workspace readiness"):
        state = verify_install(project, port, revision)
    if view:
        facts = status_facts(state)
        if not monitoring_failure:
            facts.append(("Monitoring", f"Port {monitor_port} / sign-in file {literal(sign_in)}"))
        view.report("Workspace ready", open_workspace(port), facts)
    else:
        present("OK", f"{project} ready in {monotonic()-started:.1f} s | Shadow | schema {state['schema']} | {revision}")
        present("OK", open_workspace(port))
        if not monitoring_failure:
            present("OK", f"Grafana is on loopback port {monitor_port}. Operator sign-in file: {sign_in}")
    if monitoring_failure:
        raise InstallError(monitoring_failure)


def verify_install(project, port, revision):
    state = status(project, port)
    if not state.get("ready") or state.get("release", {}).get("source_revision") != revision:
        raise InstallError("Workspace readiness or release identity failed. Run python3 tools/ops.py status --json.")
    images = []
    for service in ("app", "shadow-worker"):
        embedded = compose(project, "exec", "-T", service, "cat", "/app/polysia/release.txt",
                           capture=True).strip()
        container = compose(project, "ps", "--quiet", service, capture=True).strip()
        if embedded != revision or not container:
            raise InstallError(f"The {service} release check failed. Inspect its Compose status.")
        images.append(subprocess.check_output(
            ["docker", "inspect", "--format", "{{.Image}}", container], text=True, timeout=10).strip())
    if images[0] != images[1] or not re.fullmatch(r"sha256:[0-9a-f]{64}", images[0]):
        raise InstallError("The app and worker images differ. Inspect the release before retrying.")
    return state


def open_workspace(port):
    return f"Open http://127.0.0.1:{port}/ through the workspace SSH tunnel."


def status_facts(state):
    release = state.get("release")
    revision = release.get("source_revision") if isinstance(release, dict) else None
    database = re.match(r"[0-9]+(?:\.[0-9]+)*", str(state.get("database", "")))
    schema = state.get("schema")
    return [("Protection", "Shadow / Live disabled"),
            ("Database", f"PostgreSQL {database[0] if database else 'unknown'} / "
                         f"schema {schema if type(schema) is int else 'unknown'}"),
            ("Release", revision if isinstance(revision, str) and re.fullmatch(r"[a-f0-9]{40}", revision)
             else "unavailable")]


def inspect_services(project):
    return f"From this release directory run docker compose --project-name {project} ps --all."


def returning_command(args, project, port):
    view = terminal(project)
    repair = inspect_services(project)
    facts = []
    try:
        if args.action == "monitoring":
            from monitor import provision
            stopped = args.operation == "stop"
            repair = f"Inspect docker ps -a --filter label=com.docker.compose.project={project}-monitor."
            with phase(view, "Stop private monitoring" if stopped else "Start and verify private monitoring"):
                result = provision(project, port, stop=stopped, quiet=bool(view))
            if stopped:
                title, action = "Monitoring stopped", "Monitoring data is retained. Open Operations to inspect the workspace."
            else:
                monitor_port, _ = result
                title, action = "Monitoring ready", "Open System Monitoring in Operations through the SSH tunnel."
                facts.append(("Grafana", f"Loopback port {monitor_port}"))
        elif args.action == "setup":
            setup(project, view)
            title, action = "Storage initialized", "Run python3 tools/ops.py start."
        elif args.action == "stop":
            with phase(view, "Stop workspace services"):
                compose(project, "stop", quiet=bool(view))
            title, action = "Workspace stopped", "Resume with python3 tools/ops.py start."
            facts.append(("Storage", "Database volume retained"))
        else:
            with phase(view, "Start services and wait for readiness"):
                compose(project, "up", "-d", "--wait", "--wait-timeout", "90", quiet=bool(view))
            with phase(view, "Read workspace identity and protection"):
                state = status(project, port)
                if not state["ready"]:
                    detail = state.get("error")
                    repair, facts = incident(state, project) or (repair, [])
                    reason = detail if isinstance(detail, str) and detail in HEALTH_ERRORS else "unavailable"
                    raise InstallError(f"Readiness check failed ({reason}). {repair}")
            title, action, facts = "Workspace ready", open_workspace(port), status_facts(state)
    except (KeyboardInterrupt, InstallError, OSError, subprocess.SubprocessError, ValueError) as error:
        if not view:
            raise
        interrupted = isinstance(error, KeyboardInterrupt)
        if isinstance(error, InstallError):
            repair = str(error)
        if view.current:
            facts.append(("Unfinished", view.current))
        view.report("Operation interrupted" if interrupted else "Operation incomplete", repair, facts, failed=True)
        return 130 if interrupted else 1
    if view:
        view.report(title, action, facts)
    else:
        present("OK", f"{title}. {action}")
    return 0


def install_entry(project, port):
    view = terminal(project, install=True)
    try:
        install(project, port, view)
    except (KeyboardInterrupt, InstallError, OSError, subprocess.SubprocessError, ValueError) as error:
        if not view:
            raise
        interrupted = isinstance(error, KeyboardInterrupt)
        action = str(error) if isinstance(error, InstallError) else inspect_services(project)
        if view.current == "Build the locked application" and not interrupted:
            action = f"Inspect the build error with docker compose --project-name {project} build app."
        facts = [("Completed", ", ".join(view.completed) or "No confirmed phases")]
        if view.current:
            facts.append(("Unfinished", view.current))
        facts.append(("Retry", "Repeat Quick Install from this release after checking its state."))
        view.report("Install interrupted" if interrupted else "Install incomplete", action, facts, failed=True)
        return 130 if interrupted else 1
    return 0


def _health_body(stream):
    raw = stream.read(65537)
    if len(raw) > 65536:
        raise ValueError("Oversized health response.")
    return json.loads(raw)


def status(project, port):
    connection = HTTPConnection("127.0.0.1", int(port), timeout=6)
    try:
        connection.request("GET", "/health")
        response = connection.getresponse()
        if response.status not in (200, 503):
            return {"ready": False, "error": "unexpected_http_response"}
        state = _health_body(response)
    except (ValueError, RecursionError, HTTPException):
        return {"ready": False, "error": "unexpected_http_response"}
    except OSError:
        return {"ready": False, "error": "app_unavailable"}
    finally:
        connection.close()
    if (not isinstance(state, dict) or state.get("application") != "polysia"
            or state.get("environment") != project or state.get("mode") != "shadow"
            or state.get("live_enabled") is not False):
        return {"ready": False, "error": "unexpected_service"}
    if type(state.get("ready")) is not bool or state["ready"] != (response.status == 200):
        return {"ready": False, "error": "unexpected_http_response"}
    return state


def main():
    parser = argparse.ArgumentParser(description=__doc__,
        **({"color": False} if sys.version_info >= (3, 14) else {}),
        epilog="Examples: python3 tools/ops.py setup | python3 tools/ops.py status --json")
    sub = parser.add_subparsers(dest="action", required=True)
    for name, summary in (
        ("install", "Install a trusted release and verify both services and the Shadow workspace."),
        ("setup", "Build the locked image, start PostgreSQL and initialize workspace storage."),
        ("start", "Start the development services and wait for readiness."),
        ("stop", "Stop the development services and retain the database."),
        ("status", "Read the HTTP and database readiness of the local service."),
    ):
        command = sub.add_parser(name, help=summary, description=summary)
        if name == "status":
            command.add_argument("--json", action="store_true", help="Emit JSON on stdout.")
    monitoring = sub.add_parser("monitoring", help="Operate the private Grafana companion.")
    monitoring.add_argument("operation", choices=("start", "stop"))
    shadow = sub.add_parser("shadow", add_help=False,
                            help="Manage persisted Shadow runs. Use shadow --help for commands.")
    shadow.add_argument("arguments", nargs=argparse.REMAINDER)
    # Forward subcommand help as well as options to the installed application image.
    args = parser.parse_args(["shadow"] if sys.argv[1:2] == ["shadow"] else None)
    if args.action == "shadow":
        args.arguments = sys.argv[2:] or ["--help"]
    project = os.getenv("POLYSIA_PROJECT", "polysia-dev")
    port = os.getenv("POLYSIA_PORT", "18765")
    if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,40}", project):
        parser.error("Use a lowercase Compose project name of up to 41 characters.")
    if not port.isascii() or not port.isdecimal() or not 1 <= int(port) <= 65535:
        parser.error("Set POLYSIA_PORT to a TCP port between 1 and 65535.")
    if args.action != "stop" and (os.getenv("POLYSIA_EXECUTION_MODE", "shadow") != "shadow"
            or os.getenv("POLYSIA_LIVE_ENABLED", "false").lower() != "false"):
        parser.error("Use POLYSIA_EXECUTION_MODE=shadow and POLYSIA_LIVE_ENABLED=false.")

    match args.action:
        case "setup" | "start" | "stop" | "monitoring":
            return returning_command(args, project, port)
        case "install":
            return install_entry(project, port)
        case "status":
            view = None if args.json else terminal(project)
            with view.phase("Read workspace health") if view else nullcontext():
                state = status(project, port)
            if args.json:
                print(json.dumps(state, sort_keys=True))
            elif view and state["ready"]:
                view.report("Workspace ready", open_workspace(port), status_facts(state))
            elif state["ready"]:
                database = re.match(r"[0-9]+(?:\.[0-9]+)*", str(state.get("database", "")))
                schema = state.get("schema")
                present("OK", f"Ready | Shadow | PostgreSQL {database[0] if database else 'unknown'} "
                        f"| schema {schema if isinstance(schema, int) else 'unknown'}")
            else:
                reason = state.get("error")
                detail = reason if isinstance(reason, str) and reason in HEALTH_ERRORS else "unavailable"
                action, evidence = incident(state, project) or (inspect_services(project), [])
                if view:
                    view.report("Workspace unavailable", action, [
                        ("Observed", detail), ("Endpoint", f"Loopback port {port}"), *evidence], failed=True)
                else:
                    present("Failed", f"Readiness check: {detail}. {action}")
                    for label, value in evidence:
                        print(f"{label}  {value}")
            return int(not state["ready"])
        case "shadow":
            subprocess.run(["docker", "compose", "--ansi", "never", "--project-name", project,
                            "run", "--rm", "--no-deps", "-T", "app", "python", "-m", "polysia.shadow",
                            *args.arguments], cwd=ROOT, check=True,
                           timeout=None if args.arguments[:2] == ["worker", "--serve"] else 900)
    return 0


if __name__ == "__main__":
    sys.modules.setdefault("ops", sys.modules[__name__])
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        present("Interrupted", "Read back service status before deciding whether to repeat the operation.", stream=sys.stderr)
        sys.exit(130)
    except BrokenPipeError:
        sys.exit("Output stream closed. Read back the workspace or service status.")
    except InstallError as error:
        present("Failed", str(error), stream=sys.stderr)
        sys.exit(1)
    except (OSError, subprocess.SubprocessError, ValueError) as error:
        message = type(error).__name__
        present("Failed", f"Operation failed ({message}). Inspect service status and logs.", stream=sys.stderr)
        sys.exit(1)
