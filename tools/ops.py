"""Operate the loopback PolySia development stack with Docker Compose."""

import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from urllib.error import HTTPError, URLError
from urllib.request import urlopen
from uuid import uuid4


ROOT = Path(__file__).resolve().parents[1]


def progress(message):
    print(message, file=sys.stderr, flush=True)


def compose(project, *args, capture=False, timeout=180):
    result = subprocess.run(
        ["docker", "compose", "--ansi", "never", "--project-name", project, *args],
        cwd=ROOT, timeout=timeout, check=True, stdout=subprocess.PIPE if capture else sys.stderr,
        text=True,
    )
    return result.stdout


def application(project, module, *args, capture=False):
    return compose(project, "run", "--rm", "--no-deps", "-T", "app", "python", "-m",
                   "polysia." + module, *args, capture=capture)


def setup(project):
    progress("Building the locked application image…")
    compose(project, "build", "app", timeout=900)
    progress("Starting PostgreSQL and applying migrations…")
    compose(project, "up", "-d", "--wait", "--wait-timeout", "90", "db")
    compose(project, "exec", "-T", "--user", "postgres", "db", "psql", "-X", "-v",
            "ON_ERROR_STOP=1", "-d", "polysia", "-f", "/docker-entrypoint-initdb.d/001-owner.sql")
    application(project, "foundation", "migrate")


def check(project):
    # A unique Compose namespace and volume keep restarts away from the operator service.
    test_project = project + "-check-" + uuid4().hex
    probe_id = str(uuid4())
    try:
        setup(test_project)
        application(test_project, "foundation", "write-probe", probe_id)
        progress("Restarting the isolated PostgreSQL service…")
        compose(test_project, "restart", "db")
        compose(test_project, "up", "-d", "--wait", "--wait-timeout", "90", "db")
        return json.loads(application(test_project, "foundation", "verify-probe", probe_id, capture=True))
    finally:
        progress("Removing the isolated check environment…")
        compose(test_project, "down", "--volumes", "--rmi", "local")


def status(project, port):
    try:
        with urlopen(f"http://127.0.0.1:{port}/health", timeout=6) as response:
            state = json.load(response)
    except HTTPError as error:
        if error.code == 503:
            state = json.load(error)
        else:
            return {"ready": False, "error": "unexpected_http_response"}
    except (TimeoutError, URLError):
        return {"ready": False, "error": "app_unavailable"}
    if not isinstance(state, dict) or state.get("application") != "polysia" or state.get("environment") != project:
        return {"ready": False, "error": "unexpected_service"}
    return state


def main():
    parser = argparse.ArgumentParser(description=__doc__,
        epilog="Examples: python3 tools/ops.py setup | python3 tools/ops.py status --json")
    sub = parser.add_subparsers(dest="action", required=True)
    for name, summary in (
        ("setup", "Build the locked image, start PostgreSQL and apply migrations."),
        ("start", "Start the development services and wait for readiness."),
        ("stop", "Stop the development services and retain the database."),
        ("status", "Read the HTTP and database readiness of the local service."),
        ("check", "Check database restart persistence and rollback in an isolated project."),
        ("simulate", "Run one offline engine simulation in the installed application image."),
        ("public", "Probe one public market through the installed adapter."),
    ):
        command = sub.add_parser(name, help=summary, description=summary)
        if name in ("status", "check"):
            command.add_argument("--json", action="store_true", help="Emit JSON on stdout.")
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
        case "setup":
            setup(project)
            print("Ready to start. Run python3 tools/ops.py start.")
        case "start":
            progress("Starting services and waiting for the application health check…")
            compose(project, "up", "-d", "--wait", "--wait-timeout", "90")
            print(f"Ready at http://127.0.0.1:{port}/")
        case "stop":
            compose(project, "stop")
            print("Stopped. The database volume is retained.")
        case "status":
            state = status(project, port)
            if args.json:
                print(json.dumps(state, sort_keys=True))
            elif state["ready"]:
                print(f"Ready · {state['mode']} · PostgreSQL {state['database']} · schema {state['schema']}")
            else:
                components = ", ".join(state.get("components", []))
                detail = f" Affected components: {components}." if components else ""
                print(f"Unavailable ({state['error']}).{detail} Check services with docker compose ps and inspect /health.")
            return int(not state["ready"])
        case "check":
            result = check(project)
            print(json.dumps(result, sort_keys=True) if args.json else
                  f"Passed · committed row recovered after restart · failed write {result['failed_write_sqlstate']} rolled back")
        case "shadow":
            subprocess.run(["docker", "compose", "--ansi", "never", "--project-name", project,
                            "run", "--rm", "--no-deps", "-T", "app", "python", "-m", "polysia.shadow",
                            *args.arguments], cwd=ROOT, check=True,
                           timeout=None if args.arguments[:2] == ["worker", "--serve"] else 900)
        case "simulate" | "public":
            print(application(project, "engine_probe", args.action, capture=True), end="")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        progress("Interrupted. Inspect service status and retry the command.")
        sys.exit(130)
    except (OSError, subprocess.SubprocessError, ValueError) as error:
        message = type(error).__name__
        sys.exit(f"Operation failed ({message}). Check Docker Compose and service logs, then retry.")
