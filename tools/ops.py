"""Operate the loopback PolySia development stack with Docker Compose."""

import argparse
from http.client import HTTPConnection, HTTPException
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import unicodedata


ROOT = Path(__file__).resolve().parents[1]


# Only human, unprivileged TTY commands use optional styling.
STYLES = {"Running": "cyan", "OK": "green", "Warning": "yellow", "Failed": "red",
          "Interrupted": "yellow"}
HEALTH_ERRORS = {"unexpected_http_response", "app_unavailable", "unexpected_service",
                 "database_unavailable", "frontend_incomplete", "schema_missing", "schema_incompatible",
                 "schema_uninitialized", "schema_mismatch", "runtime_package_missing"}


def literal(value):
    return "".join(char for char in str(value) if unicodedata.category(char) not in {"Cc", "Cf", "Cs"})


def progress(message):
    # Maintenance commands produce JSON receipts. Their milestone stream stays plain.
    print("Running  " + literal(message), file=sys.stderr, flush=True)


def present(label, message, *, stream=None):
    stream = sys.stdout if stream is None else stream
    line = label + "  " + literal(message)
    if (stream.isatty() and "NO_COLOR" not in os.environ and os.getenv("TERM") != "dumb"
            and (not hasattr(os, "geteuid") or os.geteuid() != 0)):
        try:
            from rich.console import Console
            from rich.text import Text
            from rich.theme import Theme
            console = Console(file=stream, theme=Theme(STYLES), markup=False, highlight=False, emoji=False)
            with console.capture() as result:
                text = Text(line)
                text.stylize(label, 0, len(label))
                console.print(text, soft_wrap=True)
            line = result.get().rstrip("\n")
        except Exception:
            # Only presentation can fail here. The original operation is never replayed.
            pass
    encoding = stream.encoding or "utf-8"
    print(line.encode(encoding, errors="backslashreplace").decode(encoding), file=stream, flush=True)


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
    present("Running", "Building the locked application image.", stream=sys.stderr)
    compose(project, "build", "app", timeout=900)
    present("Running", "Starting PostgreSQL and initializing workspace storage.", stream=sys.stderr)
    compose(project, "up", "-d", "--wait", "--wait-timeout", "90", "db")
    compose(project, "exec", "-T", "--user", "postgres", "db", "psql", "-X", "-v",
            "ON_ERROR_STOP=1", "-d", "polysia", "-f", "/docker-entrypoint-initdb.d/001-owner.sql")
    application(project, "foundation")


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
        ("setup", "Build the locked image, start PostgreSQL and initialize workspace storage."),
        ("start", "Start the development services and wait for readiness."),
        ("stop", "Stop the development services and retain the database."),
        ("status", "Read the HTTP and database readiness of the local service."),
    ):
        command = sub.add_parser(name, help=summary, description=summary)
        if name == "status":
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
            present("OK", "Storage initialized. Run python3 tools/ops.py start.")
        case "start":
            present("Running", "Starting services and waiting for readiness.", stream=sys.stderr)
            compose(project, "up", "-d", "--wait", "--wait-timeout", "90")
            present("OK", f"Ready at http://127.0.0.1:{port}/")
        case "stop":
            present("Running", "Stopping development services.", stream=sys.stderr)
            compose(project, "stop")
            present("OK", "Stopped. The database volume is retained.")
        case "status":
            state = status(project, port)
            if args.json:
                print(json.dumps(state, sort_keys=True))
            elif state["ready"]:
                database = re.match(r"[0-9]+(?:\.[0-9]+)*", str(state.get("database", "")))
                schema = state.get("schema")
                present("OK", f"Ready | Shadow | PostgreSQL {database[0] if database else 'unknown'} "
                        f"| schema {schema if isinstance(schema, int) else 'unknown'}")
            else:
                reason = state.get("error")
                detail = reason if isinstance(reason, str) and reason in HEALTH_ERRORS else "unavailable"
                present("Failed", f"Readiness check: {detail}. Check docker compose ps and /health.")
            return int(not state["ready"])
        case "shadow":
            subprocess.run(["docker", "compose", "--ansi", "never", "--project-name", project,
                            "run", "--rm", "--no-deps", "-T", "app", "python", "-m", "polysia.shadow",
                            *args.arguments], cwd=ROOT, check=True,
                           timeout=None if args.arguments[:2] == ["worker", "--serve"] else 900)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        present("Interrupted", "Read back service status before deciding whether to repeat the operation.", stream=sys.stderr)
        sys.exit(130)
    except BrokenPipeError:
        sys.exit("Output stream closed. Read back the workspace or service status.")
    except (OSError, subprocess.SubprocessError, ValueError) as error:
        message = type(error).__name__
        present("Failed", f"Operation failed ({message}). Inspect service status and logs.", stream=sys.stderr)
        sys.exit(1)
