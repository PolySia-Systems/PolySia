"""Install and operate the loopback PolySia workspace with Docker Compose."""

import argparse
from contextlib import contextmanager, nullcontext
from http.client import HTTPConnection, HTTPException
import json
import os
from pathlib import Path
import platform
import re
import shutil
import signal
import subprocess
import sys
import textwrap
import unicodedata
from threading import Event, Thread
from time import monotonic


ROOT = Path(__file__).resolve().parents[1]


def nontrading_environment(environment):
    """Only deployment safety. This says nothing about a particular account or session."""
    return (not environment.get("POLYSIA_LIVE_BINDING")
            and environment.get("POLYSIA_EXECUTION_MODE") in (None, "shadow")
            and environment.get("POLYSIA_LIVE_ENABLED", "false").lower() == "false")


def nontrading_status(state):
    return state.get("live_enabled") is False and state.get("mode") == "shadow"


HEALTH_ERRORS = {"unexpected_http_response", "app_unavailable", "unexpected_service",
                 "database_unavailable", "schema_missing", "schema_incompatible",
                 "schema_uninitialized", "schema_mismatch", "runtime_package_missing", "matching_unavailable"}


# The host can run independently of application dependencies. Only accept the known
# diagnostic actions for a health reason; remote text and database output are untrusted.
SCHEMA_ACTION = "Check /health and the installed host status for the schema and release."
HEALTH_ACTIONS = {
    "database_unavailable": "Check the database service and read back durable state.",
    "schema_missing": SCHEMA_ACTION,
    "schema_uninitialized": SCHEMA_ACTION,
    "schema_incompatible": SCHEMA_ACTION,
    "schema_mismatch": SCHEMA_ACTION,
    "matching_unavailable": "Check the locked engine and reconcile pending simulations.",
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
    return (not os.getenv("CI") and sys.stdout.isatty() and sys.stderr.isatty() and os.getenv("TERM") != "dumb"
            and all((s.encoding or "").lower().replace("-", "") == "utf8" for s in (sys.stdout, sys.stderr)))


# Semantic roles use the terminal's own palette when its background is unknown.
# Only use fixed RGB colors when both the background hint and truecolor are known.
ROLE_COLORS = {
    "info": (96, 36, "68cfff", "075d9b"),
    "success": (92, 32, "46e18e", "067a36"),
    "warning": (93, 33, "ffd166", "875900"),
    "error": (91, 31, "ff777a", "b4232d"),
}
TONES = {
    "Running": ("›", "info"), "Check": ("›", "info"),
    "Done": ("✓", "success"), "OK": ("✓", "success"), "Ready": ("✓", "success"),
    "Retry": ("!", "warning"),
    "Incomplete": ("!", "warning"), "Partial": ("!", "warning"),
    "Interrupted": ("!", "warning"), "Failed": ("×", "error"),
}


def styled(stream):
    return "NO_COLOR" not in os.environ and stream.isatty() and interactive()


def light_background():
    # COLORFGBG is a palette hint, not a query to or input from the terminal.
    background = os.getenv("COLORFGBG", "").rsplit(";", 1)[-1]
    if background == "15":
        return True
    if background == "0":
        return False
    return None


def emphasis(stream, text, *, label=None):
    if not styled(stream):
        return text
    tone = TONES.get(label)
    code = "1"
    if tone:
        bright, normal, dark_rgb, light_rgb = ROLE_COLORS[tone[1]]
        light = light_background()
        if light is not None and os.getenv("COLORTERM", "").lower() in ("truecolor", "24bit"):
            rgb = light_rgb if light else dark_rgb
            code += ";38;2;" + ";".join(str(int(rgb[i:i+2], 16)) for i in (0, 2, 4))
        else:
            code += f";{normal if light else bright}"
    return f"\033[{code}m{text}\033[0m"


def columns():
    # Leave room for the terminal cursor, rather than wrapping at its last cell.
    return max(16, min(112, shutil.get_terminal_size().columns - 2))


def present_text(stream, text):
    encoding = stream.encoding or "utf-8"
    print(text.encode(encoding, errors="backslashreplace").decode(encoding), file=stream, flush=True)


def row_prefix(stream, label):
    symbol = TONES[label][0] + " " if label in TONES and styled(stream) else ""
    plain = symbol + label
    return plain, emphasis(stream, plain, label=label) if label in TONES else plain


def operator_rows(stream, text, *, label="", right="", strong=False, indent="", width=None):
    """Lay out plain cells first; ANSI decoration must never change their widths."""
    width = columns() if width is None else width
    text = literal(text)
    prefix, decoration = row_prefix(stream, label) if label else ("", "")
    if prefix:
        padding = " " * (max(13 - len(prefix), 0) + 2)
        # Compact labels leave enough room for the subject at narrow widths.
        if width < 58 and label in TONES:
            padding = "  "
        prefix += padding
        decoration += padding
    continuation = indent or (" " * len(prefix) if prefix and width >= 58 else "  " if prefix else "")
    rows = textwrap.wrap(text, width, initial_indent=" " * len(prefix),
                         subsequent_indent=continuation, break_on_hyphens=False) or [prefix]
    for i, row in enumerate(rows):
        leader = prefix if i == 0 else continuation
        body = row[len(leader):]
        rendered = (decoration if i == 0 else continuation) + (emphasis(stream, body) if strong else body)
        if right and i == len(rows) - 1:
            space = width - len(leader) - len(body) - len(right)
            if space >= 2:
                rendered += " " * space + right
            else:
                yield rendered
                rendered = right.rjust(width)
        yield rendered.rstrip()


def line(stream, text, indent="", *, label="", right="", strong=False):
    for row in operator_rows(stream, text, label=label, right=right, strong=strong, indent=indent):
        present_text(stream, row)


def fact(stream, label, value, *, exact=False):
    value = literal(value)
    prefix = f"{label:<13}  "
    if exact and len(prefix) + len(value) > columns():
        # Paths, hashes and copyable commands must remain intact in captured output.
        line(stream, label)
        present_text(stream, value)
    elif exact:
        present_text(stream, prefix + value)
    else:
        line(stream, value, " " * len(prefix), label=label)


class Terminal:
    def __init__(self, project, *, install=False):
        self.project = project
        self.install = install
        self.completed = []
        self.current = None
        self.start = monotonic()
        self.workspace = False

    def meter(self):
        return f"{len(self.completed)}/5 verified"

    def section(self, title):
        print(file=sys.stderr, flush=True)
        line(sys.stderr, title, strong=True)

    @contextmanager
    def phase(self, title, *, announce=False, silent=False):
        self.current = title
        started = monotonic()
        done = Event()
        # Redraw only an explicitly silent, single-row phase. Other phases can
        # emit diagnostics, so their progress must never erase terminal rows.
        width = columns()
        meter = self.meter() if self.workspace else ""
        right = f"{meter}  0s" if meter else "0s"
        redraw = (self.install and silent and styled(sys.stderr)
                  and len(list(operator_rows(sys.stderr, title, label="Running", right=right, width=width))) == 1)
        active_row = False

        def active():
            nonlocal redraw, active_row
            elapsed = f"{monotonic()-started:.0f}s"
            right = f"{meter}  {elapsed}" if meter else elapsed
            rows = list(operator_rows(sys.stderr, title, label="Running", right=right))
            if redraw and (columns() != width or len(rows) != 1):
                # Resizing may reflow previous rows. Preserve the transcript.
                if active_row:
                    print(file=sys.stderr, flush=True)
                active_row = redraw = False
            if redraw:
                print("\r\033[K" + rows[0], end="", file=sys.stderr, flush=True)
                active_row = True
            else:
                line(sys.stderr, title, label="Running", right=right)

        def progress():
            if not done.wait(5):
                active()
                while not done.wait(5 if redraw else 30):
                    active()

        # Quiet interactive phases display one live row; fast phases that may
        # emit diagnostics get a single result, and slow ones report progress.
        if announce or silent or not styled(sys.stderr) or not self.install:
            active()
        timer = Thread(target=progress, daemon=True)
        try:
            timer.start()
        except RuntimeError:
            timer = None
        finished = False
        try:
            yield
            finished = True
        finally:
            done.set()
            if timer:
                timer.join()
            if active_row:
                if columns() == width:
                    print("\r\033[K", end="", file=sys.stderr, flush=True)
                else:
                    print(file=sys.stderr, flush=True)
            if not finished and self.install:
                line(sys.stderr, title, label="Incomplete", right=f"{monotonic()-started:.1f}s")
        self.completed.append(title)
        self.current = None
        line(sys.stderr, title, label="Done", right=f"{monotonic()-started:.1f}s")

    def report(self, title, action, facts, *, failed=False, stream=None, label=None):
        if stream is None:
            stream = sys.stderr if failed else sys.stdout
        rows = [("Workspace", self.project)] if self.project else []
        rows.extend(facts)
        rows.append(("Elapsed", f"{monotonic()-self.start:.2f} s"))
        label = label or ("Failed" if failed else "OK")
        print(file=stream, flush=True)
        line(stream, title, label=label, strong=True)
        # A diagnostic command must remain one copyable line even on a narrow terminal.
        explanation, _, command = action.partition("\n")
        line(stream, explanation)
        if command:
            present_text(stream, literal(command))
        print(file=stream, flush=True)
        for label, value in rows:
            fact(stream, label, value, exact=label in ("Release", "Reference", "SHA-256", "Find event"))


def terminal(project, *, install=False):
    # The privileged bootstrap and updater carry ops.py without optional UI modules.
    if install or (interactive() and getattr(os, "geteuid", lambda: 0)() != 0):
        return Terminal(project, install=install)
    return None


@contextmanager
def phase(view, title, *, announce=False, silent=False):
    if view:
        with view.phase(title, announce=announce, silent=silent):
            yield
    else:
        progress(title + ".")
        yield


def present(label, message, *, stream=None):
    stream = sys.stdout if stream is None else stream
    explanation, separator, command = str(message).partition("\n")
    if styled(stream) and label in TONES:
        line(stream, explanation, label=label, strong=label in ("Ready", "OK", "Failed", "Partial", "Interrupted"))
    else:
        present_text(stream, label + "  " + literal(explanation))
    if separator:
        present_text(stream, literal(command))



def compose_args(project, directory, *overrides):
    args = ["docker", "compose", "--ansi", "never", "--env-file", os.devnull]
    for path in (directory / "compose.yaml", *overrides):
        args.extend(("--file", str(path)))
    return [*args, "--project-name", project]


def compose(project, *args, capture=False, timeout=180, quiet=False, stderr=None, overrides=()):
    result = subprocess.run(
        [*compose_args(project, ROOT, *overrides), *args],
        cwd=ROOT, timeout=timeout, check=True, stdout=subprocess.PIPE if capture else (subprocess.DEVNULL if quiet else sys.stderr),
        stderr=stderr if stderr is not None else (subprocess.DEVNULL if quiet else None),
        text=True,
    )
    return result.stdout


@contextmanager
def diagnostic_tail():
    """Drain stderr without blocking the child or retaining unbounded output."""
    read_fd, write_fd = os.pipe()
    os.set_blocking(read_fd, False)
    stop = Event()
    tail = bytearray()

    def drain(reader):
        with reader:
            while not stop.is_set():
                chunk = reader.read(8192)
                if chunk is None:
                    stop.wait(0.01)
                elif not chunk:
                    return
                else:
                    tail.extend(chunk)
                    del tail[:-8192]

    thread = Thread(target=drain, args=(os.fdopen(read_fd, "rb", buffering=0),))
    thread.start()
    try:
        with os.fdopen(write_fd, "wb") as writer:
            yield writer, tail
    finally:
        # A surviving Compose descendant can retain the writer past timeout or Ctrl+C.
        thread.join(timeout=0.25)
        stop.set()
        thread.join()


def initializer_failure(project, tail):
    # Only the initializer's finite messages can reach the terminal. Compose may
    # include provider text, paths or arbitrary container output on the same stream.
    lines = bytes(tail).splitlines()
    logs = f"docker compose --project-name {project} logs --tail 60 db"
    for line in reversed(lines):
        match = re.fullmatch(rb"Database operation failed \(([0-9A-Z]{5}|connection)\)\. Check service status and retry\.", line)
        if match:
            state = match[1].decode("ascii")
            if state == "57014":
                return (f"Database initialization was canceled (SQLSTATE {state}). Check for an exclusive "
                        "schema maintenance lock. Let its owner finish before repeating Quick Install.\n"
                        f"docker compose --project-name {project} exec -T --user postgres db psql -X -d polysia "
                        "-c \"SELECT pid, mode FROM pg_locks WHERE relation = 'public.schema_metadata'::regclass "
                        "AND granted AND mode = 'AccessExclusiveLock'\"")
            cause = "Database connection failed" if state == "connection" else f"Database initialization failed (SQLSTATE {state})"
            return f"{cause}. Inspect the database logs.\n{logs}"
        if line == b"Unsupported or incomplete workspace. Check the matching release and recovery tools.":
            return ("The installed storage schema is incompatible with this release. Preserve the existing "
                    "workspace and use its matching release or a verified backup and the recovery guide.")
        if line in (b"Workspace update in progress. Retry after Operations verifies the release.",
                    b"Workspace update recovery in progress. Check Operations."):
            return "A release update holds the workspace. Check Software update in Operations before retrying."
    return ("The storage initializer exited without a recognized diagnostic. "
            f"Inspect the database logs and verify the installed schema.\n{logs}")


def application(project, image, *, quiet=False, stderr=None):
    from workspace import one_off
    with one_off(project, image, "initialize") as command:
        subprocess.run(command, cwd=ROOT, timeout=180, check=True,
                       stdout=subprocess.DEVNULL if quiet else sys.stderr, stderr=stderr)


def setup(project, view=None, *, install=False, image_id=None):
    from workspace import IMAGE, docker, ownership_operation, preflight, verify_image
    port = os.getenv("POLYSIA_PORT", "18765")
    services = {}
    with phase(view, "Host and image"):
        revision = check_install(project, port)
        candidate = {"candidate_image": image_id} if image_id is not None else {}
        try:
            image = preflight(project, "setup", port, observed=services, **candidate)
        except subprocess.TimeoutExpired as exc:
            raise ownership_timeout(ownership_operation(exc.cmd), exc) from exc
        expected = os.getenv("POLYSIA_TEST_PRELOADED_IMAGE")
        if image_id is not None:
            if (not re.fullmatch(IMAGE, image_id) or expected and expected != image_id
                    or image and image != image_id):
                raise InstallError("The selected application image differs. Inspect the matching installation; do not replace it.")
            if not image:
                try:
                    verify_image(image_id, revision)
                    docker("image", "tag", image_id, project + "-app:latest")
                except subprocess.SubprocessError as exc:
                    raise InstallError("The verified application image is unavailable. Repeat the candidate install; no build was started.") from exc
                image = preflight(project, "setup", port, **candidate)
            expected = image_id
        if expected and image != expected:
            raise InstallError("The preloaded qualification image is missing or changed.")
        if not image:
            try:
                compose(project, "build", "app", timeout=900, quiet=bool(view))
            except subprocess.SubprocessError as exc:
                raise InstallError("Application build failed. Inspect the build from this checkout.\n"
                                   f"docker compose --project-name {project} build app") from exc
            image = preflight(project, "setup")
            if not image:
                raise InstallError("The build did not produce the expected image. Check Docker image status.")
    with phase(view, "Workspace storage"):
        running = {name for name, info in services.items() if info["State"]["Running"]}
        if any(info["State"].get(key) for info in services.values()
               for key in ("Paused", "Restarting", "Dead")):
            raise InstallError("Inspect paused or unstable services before repeating setup.")
        db_ready = services.get("db", {}).get("State", {}).get("Health", {}).get("Status") == "healthy"
        if not install or "db" not in running or image_id is not None and not db_ready:
            compose(project, "up", "-d", "--no-build", "--no-recreate", "--wait", "--wait-timeout", "90", "db",
                    quiet=bool(view))
            image = preflight(project, "initialize", **({"observed": services} if image_id is not None else {}))
            if expected and image != expected:
                raise InstallError("The selected application image changed. Inspect the installation before retrying.")
            if image_id is not None:
                running = {name for name, info in services.items() if info["State"]["Running"]}
        psql = ("exec", "-T", "--user", "postgres", "db", "psql", "-X", "-v", "ON_ERROR_STOP=1",
                "-d", "polysia")
        owner = compose(project, *psql, "-Atc",
                        "SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname=current_database()",
                        capture=True).strip()
        if owner != "nobody":
            # The official image can be interrupted after initdb but before
            # its owner script. Reapply that script only to a proven empty DB
            # with no application/worker container and the expected owner.
            if owner != "postgres" or (services and (image_id is None or services.keys() - {"db"})):
                raise InstallError("Unexpected database owner. Inspect the matching installation before retrying.")
            if image_id is not None:
                empty = compose(project, *psql, "-Atc", """
                    SELECT NOT EXISTS (SELECT FROM pg_namespace
                        WHERE nspname NOT IN ('pg_catalog','information_schema','pg_toast','public'))
                       AND NOT EXISTS (SELECT FROM pg_depend
                        WHERE refclassid='pg_namespace'::regclass AND refobjid='public'::regnamespace)
                       AND NOT EXISTS (SELECT FROM pg_extension WHERE extname <> 'plpgsql')
                       AND NOT EXISTS (SELECT FROM pg_largeobject_metadata)
                       AND NOT EXISTS (SELECT FROM pg_authid
                        WHERE (left(rolname,3)<>'pg_' AND rolname NOT IN ('postgres','nobody'))
                           OR (rolname='nobody' AND (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication
                               OR rolbypassrls OR NOT rolcanlogin OR NOT rolinherit OR rolconnlimit<>-1
                               OR rolpassword IS NOT NULL OR rolvaliduntil IS NOT NULL)))
                       AND NOT EXISTS (SELECT FROM pg_auth_members m JOIN pg_roles r
                        ON r.oid IN (m.roleid,m.member) WHERE r.rolname='nobody')
                       AND NOT EXISTS (SELECT FROM pg_database
                        WHERE datname NOT IN ('template0','template1','postgres','polysia'))""",
                    capture=True).strip()
                if empty != "t":
                    raise InstallError("Unexpected database owner or existing database objects. Keep storage intact.")
            compose(project, *psql, "-f", "/docker-entrypoint-initdb.d/001-owner.sql", quiet=bool(view))
        if install and image_id is not None and services.keys() & {"app", "shadow-worker"}:
            # Creation of the first runtime container follows initialization.
            # Never rerun it to repair an interrupted runtime startup. The
            # normal pinned, no-recreate start waits for both services.
            state = status(project, port) if {"db", "app"} <= running else {}
            if state.get("ready") and state.get("release", {}).get("source_revision") != revision:
                raise InstallError("The running release differs. Inspect the matching installation.")
            return revision, image, bool(state.get("ready") and "shadow-worker" in running)
        if install and {"db", "app"} <= running:
            # /health reads the catalog in a fresh read-only transaction. Both containers
            # and the immutable release were checked in this claim before trusting it.
            state = status(project, port)
            if not state.get("ready") or state.get("release", {}).get("source_revision") != revision:
                raise InstallError("Check readiness with python3 tools/ops.py status before repeating install.")
            return revision, image, "shadow-worker" in running
        if install or view:
            try:
                with diagnostic_tail() as (stderr, tail):
                    application(project, image, quiet=True, stderr=stderr)
            except subprocess.CalledProcessError as exc:
                raise InstallError(initializer_failure(project, tail)) from exc
        else:
            application(project, image)
    return revision, image, False


class InstallError(Exception):
    """Safe repair guidance for an incomplete install."""


class MonitoringError(InstallError):
    """The workspace passed its HTTP check but monitoring still needs repair."""


def valid_port(value):
    text = str(value)
    return text.isascii() and text.isdecimal() and 1 <= int(text) <= 65535


def monitoring_port(port):
    value = os.getenv("POLYSIA_MONITOR_PORT") or str(int(port) + 1)
    if not valid_port(value) or int(value) == int(port):
        raise InstallError("Set POLYSIA_MONITOR_PORT to an available loopback port between 1 and 65535 "
                           "different from POLYSIA_PORT.")
    return value


def ownership_timeout(operation, error):
    # Command arguments and captured output may contain private installation data.
    limit = f" after {error.timeout:g} s" if type(error.timeout) in (int, float) else ""
    return InstallError(f"Host and release ownership check timed out{limit} during {operation}. "
                        "Check local Docker daemon status and access before retrying setup.")


def check_host():
    if not sys.platform.startswith("linux") or platform.machine() not in ("x86_64", "amd64"):
        raise InstallError("Open the trusted release on the supported Linux x86_64 host.")
    if not shutil.which("docker"):
        raise InstallError("Install Docker Engine and its Compose plugin, then repeat Quick Install.")
    for operation, args, repair in (
            ("Compose version check", ["docker", "compose", "version"], "Install the Docker Compose plugin."),
            ("Docker daemon check", ["docker", "info", "--format", "{{.OSType}}"],
             "Check Docker daemon status and your access to it.")):
        try:
            subprocess.run(args, check=True, capture_output=True, timeout=15)
        except subprocess.TimeoutExpired as exc:
            raise ownership_timeout(operation, exc) from exc
        except (OSError, subprocess.SubprocessError) as exc:
            raise InstallError(repair + " Repeat Quick Install when it is available.") from exc


def check_install(project, port):
    check_host()
    revision = (ROOT / "polysia/release.txt").read_text(encoding="ascii").strip()
    if not re.fullmatch(r"[a-f0-9]{40}", revision):
        raise InstallError("Use the trusted git archive of the qualified commit for Quick Install.")
    state = status(project, port)
    if state.get("error") in ("unexpected_service", "unexpected_http_response"):
        raise InstallError("This port serves another workspace. Check the project and its loopback port.")
    if state.get("ready") and state.get("release", {}).get("source_revision") != revision:
        raise InstallError("The installed release differs. Read back the installed release and use the staged update route.")

    return revision


def install(project, port, view, *, image_id=None):
    if view:
        view.workspace = True
        view.section("PolySia / Workspace")
        fact(sys.stderr, "Project", project)
        fact(sys.stderr, "Target mode", "Shadow")
    revision, image, running = setup(project, view, install=True, image_id=image_id)
    from monitor import provision
    monitoring_failure = None
    try:
        with phase(view, "Private monitoring", announce=True):
            monitor_port, sign_in = provision(project, port, image, quiet=bool(view))
    except (OSError, ValueError, subprocess.SubprocessError, InstallError) as exc:
        monitoring_failure = str(exc) if isinstance(exc, InstallError) else (
            f"Monitoring setup failed ({type(exc).__name__}). Read its status.")
    with phase(view, "App and Shadow worker" if not running else "App and worker running"):
        if not running:
            start(project, port, view, expected_image=image_id)
    with phase(view, "HTTP and images"):
        state = verify_install(project, port, revision, expected_image=image_id)
    if view:
        print(file=sys.stderr, flush=True)
        line(sys.stderr, f"Workspace checks  {view.meter()}", right=f"{monotonic()-view.start:.1f}s elapsed", strong=True)
    if monitoring_failure is not None:
        raise MonitoringError(monitoring_failure)
    for label, value in status_facts(state):
        fact(sys.stderr, label, value, exact=label == "Release")
    fact(sys.stderr, "Grafana", f"Loopback port {monitor_port}")
    fact(sys.stderr, "Sign-in file", sign_in, exact=True)


def start(project, port, view, *, expected_image=None):
    from workspace import application_image, preflight
    image = preflight(project, "start", port)
    if expected_image is not None and image != expected_image:
        raise InstallError("The selected application image changed. Inspect the installation before restarting it.")
    with application_image(image) as override:
        compose(project, "up", "-d", "--no-build", "--pull", "never", "--no-recreate",
                "--wait", "--wait-timeout", "90", quiet=bool(view), overrides=(override,))


def host_sample(project, port, target):
    """Report one local kernel observation over the protected launcher path."""
    from ipaddress import ip_address
    from time import time
    from workspace import preflight, require, small_file
    services = {}
    preflight(project, "prepare", port, observed=services)
    app = services["app"]["Id"]
    require(re.fullmatch("[a-f0-9]{32}", target) and
            small_file(app, "/tmp/polysia-owner/installation") == target, "Wrong installation.")
    facts = dict(installation=target, observed=int(time()), ipv4=None, ipv6=None,
                 worker_revision=small_file(services["shadow-worker"]["Id"], "/app/polysia/release.txt"),
                 disk_free=shutil.disk_usage(ROOT).free,
                 uptime_seconds=int(float(Path("/proc/uptime").read_text().split()[0])),
                 memory_available=next((int(line.split()[1])*1024 for line in
                     Path("/proc/meminfo").read_text().splitlines() if line.startswith("MemAvailable:")), None))
    for family in (4, 6):
        # Do not probe a remote endpoint or guess among multiple default interfaces.
        try:
            def local(*args):
                return json.loads(subprocess.check_output(["ip", "-j", "-"+str(family), *args],
                                  timeout=2, stderr=subprocess.DEVNULL))
            devices = {r["dev"] for r in local("route","show","default") if "dev" in r}
            if len(devices) != 1:
                continue
            addresses = {ip_address(a["local"]) for row in local("address","show","dev",devices.pop())
                         for a in row["addr_info"] if a.get("scope")=="global"
                         and not any(a.get(k) for k in ("deprecated","tentative","temporary"))}
            if len(addresses) == 1:
                address = addresses.pop()
                if address.version == family:
                    facts["ipv"+str(family)] = str(address)
        except (OSError, ValueError, KeyError, subprocess.SubprocessError):
            continue
    subprocess.run(["docker","exec","-i",app,"python","-m","polysia.api.owner","observe"],
                   input=json.dumps(facts).encode(), timeout=10, check=True)
    from workspace import INSTALLATIONS
    if os.getenv("SSH_CONNECTION") and ROOT.parent==INSTALLATIONS/project/"releases":
        from release_update import Installation,write_json
        site = Installation(project,int(port))
        write_json(site.control/"return.json",
                   dict(installation=target,revision=ROOT.name,checked=int(time())),0o600)


def return_to_installation(project, port, target):
    """Called under the project claim. Only a previously enrolled Shadow stack may start."""
    from workspace import preflight, require, small_file, docker

    services = {}
    preflight(project, "start", port, observed=services)
    require(re.fullmatch("[a-f0-9]{32}", target) and set(services) == {"db", "app", "shadow-worker"},
            "Use the original installation shortcut or check the matching release on the host.")
    app, worker, db = (services[key] for key in ("app", "shadow-worker", "db"))
    require(small_file(app["Id"], "/tmp/polysia-owner/installation") == target,
            "The saved installation differs. Check the original host before starting.")
    require(not app["State"]["Running"] and all(not any(s["State"].get(k)
            for k in ("Paused", "Restarting", "Dead")) for s in services.values()),
            "Check the running services and recovery status. No restart requested.")
    if not db["State"]["Running"]:
        require(not worker["State"]["Running"], "Inspect the running worker before recovery.")
        compose(project, "up", "-d", "--no-recreate", "--wait", "--wait-timeout", "90", "db")
    def verify_database():
        actual = docker("exec", "--user", "postgres", db["Id"], "psql", "-XqAt",
                        "-v", "ON_ERROR_STOP=1", "-d", "polysia", "-c",
                        "SELECT replace(instance_id::text,'-','') FROM public.schema_metadata")
        require(actual == target, "Database identity differs. Keep the app stopped and inspect recovery.")
    verify_database()
    start(project, port, None)
    verify_database()


def verify_install(project, port, revision, state=None, *, expected_image=None):
    from workspace import preflight
    if state is None:
        state = status(project, port)
    if not state.get("ready") or state.get("release", {}).get("source_revision") != revision:
        raise InstallError("Workspace readiness or release identity failed. Run python3 tools/ops.py status --json.")
    if preflight(project, "running", port) != expected_image and expected_image is not None:
        raise InstallError("The running image differs from the selected application image.")
    return state


def open_workspace(port):
    return (f"Use the SSH tunnel to check http://127.0.0.1:{port}/health and open http://127.0.0.1:{port}/. "
            "Check worker progress and telemetry separately.")


def status_facts(state):
    release = state.get("release")
    revision = release.get("source_revision") if isinstance(release, dict) else None
    database = re.match(r"[0-9]+(?:\.[0-9]+)*", str(state.get("database", "")))
    schema = state.get("schema")
    return [("Protection", "Live capability · check wallet permissions" if state.get("live_enabled")
             else "Live held" if state.get("mode")=="live" else "Shadow / Live disabled"),
            ("Database", f"PostgreSQL {database[0] if database else 'unknown'} / "
                         f"schema {schema if type(schema) is int else 'unknown'}"),
            ("Release", revision if isinstance(revision, str) and re.fullmatch(r"[a-f0-9]{40}", revision)
             else "unavailable")]


def inspect_services(project):
    return f"From this release directory run docker compose --project-name {project} ps --all."


@contextmanager
def maintenance_window(services):
    """Use the same nonblocking exclusion as the updater and every workspace operation."""
    import fcntl
    from workspace import require
    state = next((Path(m["Source"]) for m in services["app"]["Mounts"]
                  if m["Destination"]=="/run/polysia-update/state"),None)
    require(state and state.is_absolute() and state.resolve()==state, "Cannot verify the maintenance volume.")
    fd = os.open(state,os.O_RDONLY | os.O_DIRECTORY)
    try:
        try:
            fcntl.flock(fd,fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise InstallError("Work is still in progress. Inspect obligations and review again.") from None
        require(not os.path.lexists(state/"workspace-hold.json"), "Check maintenance before stopping.")
        yield
    finally:
        os.close(fd)


def review_stop(project, port, confirmation, view):
    """Review is read only. Halt must already be effective, even when leaving the review."""
    from hashlib import sha256
    from release_update import QUIET
    from workspace import preflight, require, docker
    services = {}
    preflight(project, "prepare", port, observed=services)
    require(nontrading_status(status(project, port, operational=True)),
            "Return to the verified Shadow profile before stopping the workspace.")
    # A local settlement alone does not establish external custody or a safe handover.
    query = f"""SELECT replace(instance_id::text,'-',''),send_revision,
        (SELECT coalesce(max(seq),0) FROM execution_events),
        (SELECT coalesce(max(version),0) FROM account_history)
        FROM schema_metadata WHERE send_state='halted' AND ({QUIET})"""

    def review():
        row = docker("exec", "--user", "nobody", services["db"]["Id"], "psql", "-XqAt",
                     "-v", "ON_ERROR_STOP=1", "-d", "polysia", "-c", query)
        require(re.fullmatch(r"[a-f0-9]{32}([|][0-9]+){3}", row),
                "Keep services running. Halt Live in Operations, pause supervision and reconcile "
                "all activity. Account custody without a verified handover blocks shutdown.")
        scope = [project, port, row, *(services[k]["Id"] for k in ("app","shadow-worker","db"))]
        return row[:32], sha256(json.dumps(scope).encode()).hexdigest()[:24]

    target, token = review()
    if not confirmation:
        present("Review", f"{project} | installation {target} | Live halted. Stopping ends app, worker "
                f"supervision and database access. Data stays here. To proceed run python3 tools/ops.py "
                f"stop --confirm {token}. Leaving keeps services running and Live halted.")
        return False
    require(confirmation == token, "Shutdown review changed. Review again. No stop requested.")
    with maintenance_window(services):
        require(review()==(target,token),"Shutdown review changed. Services remain running.")
        try:
            compose(project, "stop", "app", "shadow-worker", quiet=bool(view))
            require(review()==(target,token),"Shutdown review changed after interruption.")
        except (InstallError,subprocess.SubprocessError,OSError) as exc:
            # Only the original nontrading pair may be recovered on the original held database.
            same = docker("exec","--user","nobody",services["db"]["Id"],"psql","-XqAt",
                          "-d","polysia","-c","SELECT replace(instance_id::text,'-','') FROM schema_metadata WHERE send_state='halted'")
            require(same==target,"Keep the workspace held. Verify database identity before independent Start.")
            docker("start",services["app"]["Id"],services["shadow-worker"]["Id"])
            raise InstallError("Shutdown interrupted. Original services restarted under Halt. Verify status.") from exc
        compose(project, "stop", "db", quiet=bool(view))
    for service in services.values():
        require(docker("inspect", "-f", "{{.State.Status}}", service["Id"]) == "exited",
                "Stop unverified. Inspect the remaining service before starting.")
    return True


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
                from workspace import preflight
                image = preflight(project, "monitoring", port)
                result = provision(project, port, image, stop=stopped, quiet=bool(view))
            if stopped:
                title, action = "Monitoring stopped", "Monitoring data is retained. Check /health or run python3 tools/ops.py status."
            else:
                monitor_port, _ = result
                title = "Grafana reachable"
                action = (f"Open http://127.0.0.1:{monitor_port}/ through the SSH tunnel. "
                          "Verify fresh app and worker heartbeats for this release. Collection is unverified.")
                facts.append(("Grafana", f"Loopback port {monitor_port}"))
        elif args.action == "setup":
            setup(project, view)
            title, action = "Storage initialized", "Run python3 tools/ops.py start."
        elif args.action == "stop":
            with phase(view, "Check shutdown and retained hold"):
                if not review_stop(project, port, args.confirm, view):
                    return
            title, action = "Workspace stopped", "Resume with python3 tools/ops.py start."
            facts.append(("Storage", "Database volume retained"))
        else:
            with phase(view, "Start services and wait for readiness"):
                revision = check_install(project, port)
                if getattr(args, "installation", None) is not None:
                    return_to_installation(project, port, args.installation)
                else:
                    start(project, port, view)
            with phase(view, "Read workspace identity and protection"):
                state = status(project, port)
                if not state["ready"]:
                    detail = state.get("error")
                    repair, facts = incident(state, project) or (repair, [])
                    reason = detail if isinstance(detail, str) and detail in HEALTH_ERRORS else "unavailable"
                    raise InstallError(f"Readiness check failed ({reason}). {repair}")
                verify_install(project, port, revision, state)
            title, action, facts = "Workspace HTTP ready", open_workspace(port), status_facts(state)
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


def install_ready(project, port, *, directory=None, updater=False):
    """Only the outer route can confirm all of its installation work."""
    from release_supply import LAUNCHER_PATH

    print(flush=True)
    line(sys.stdout, f"{project} / Shadow server", label="Ready", strong=True)
    if updater:
        line(sys.stdout, "Updater enabled. Check feed status in Operations.")
    if (not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,40}", project) or not valid_port(port)
            or directory is not None and not re.fullmatch(LAUNCHER_PATH, str(directory))):
        line(sys.stdout, "Follow Connect and verify in the matching README for this workspace.")
        return 0
    command = r".\tools\connect.ps1 -CreateShortcut"
    if project != "polysia-dev":
        command += " -Project " + project
    if int(port) != 18765:
        command += f" -Port {int(port)}"
    if directory is not None:
        command += f" -ReleaseDirectory {directory}"
    line(sys.stdout, "Next: Laptop / PowerShell", strong=True)
    line(sys.stdout, "In the matching checkout, enter your verified SSH alias when prompted.")
    print(command, flush=True)
    return 0


def install_entry(project, port, *, image_id=None, stable=False):
    view = terminal(project, install=True)
    try:
        install(project, port, view, image_id=image_id)
    except MonitoringError as error:
        line(sys.stderr, "Workspace reachable. Monitoring incomplete.", label="Partial", strong=True)
        line(sys.stderr, f"{error} Collection is unverified.")
        if image_id is None and not stable:
            line(sys.stderr, "After repair, run from this checkout with the same project and ports.")
            print("python3 tools/ops.py monitoring start", file=sys.stderr)
        return 1
    except (KeyboardInterrupt, InstallError, OSError, subprocess.SubprocessError, ValueError) as error:
        interrupted = isinstance(error, KeyboardInterrupt)
        action = (str(error) if isinstance(error, InstallError) else
                  "Check service status from the selected release before retrying.\n"
                  f"docker compose --project-name {project} ps --all")
        facts = [("Checks", view.meter())]
        if view.current:
            facts.append(("Unfinished", view.current))
        view.report("Check installation status" if interrupted else "Installation incomplete",
                    action, facts, failed=True, label="Interrupted" if interrupted else "Failed")
        return 130 if interrupted else 1
    if image_id is not None or stable:
        return 0
    return install_ready(project, port, directory=ROOT)


def stable_host(project):
    if (getattr(os, "geteuid", lambda: -1)() != 0
            or not re.fullmatch(r"polysia-[a-z0-9-]{1,30}", project)):
        raise InstallError("Use a root-controlled host and a polysia- prefixed installation name for the stable channel.")
    if not shutil.which("gh") or not Path("/run/systemd/system").is_dir():
        raise InstallError("Stable installations need systemd and GitHub CLI with immutable release verification.")


def install_stable(project, port):
    """Private engineering setup on the selected installation."""
    from workspace import INSTALLATIONS, claim
    stable_host(project)
    root = INSTALLATIONS / project
    if (ROOT.parent != root / "releases" or (root / "current").resolve() != ROOT
            or ROOT.name != (ROOT / "polysia/release.txt").read_text().strip()):
        raise InstallError("Use the selected root-owned /opt installation and its matching revision for stable updates.")
    with claim(project):
        result = install_entry(project, port, stable=True)
    if not result:
        result = finish_stable(project, port, ROOT)
    if result:
        present("Retry", "Inspect status and repair before repeating install --stable from this release.", stream=sys.stderr)
    return result


def finish_stable(project, port, release, *, record=None):
    operation = "finish updater setup"
    try:
        result = enable_stable(project, port, release)
        if result:
            raise InstallError("Check the installed update service.")
        if record:
            operation = "record installation completion"
            record()
    except KeyboardInterrupt:
        present("Interrupted", f"Unfinished step / {operation}. Check host status.", stream=sys.stderr)
        return 130
    except (InstallError, OSError, ValueError, subprocess.SubprocessError) as error:
        line(sys.stderr, f"Workspace checks passed. Could not {operation}.", label="Partial", strong=True)
        if isinstance(error, InstallError):
            line(sys.stderr, str(error))
        return 1
    return install_ready(project, port, updater=True)


def enable_stable(project, port, release):
    """Enable only the selected release's existing, separately privileged agent."""
    from workspace import INSTALLATIONS
    root = INSTALLATIONS / project
    agent = root / "maintenance" / "agent" / "release_update.py"
    options = ["--project", project, "--port", str(port)]
    view = terminal(None, install=True)
    view.section("Host updater")
    try:
        for title, script, action, timeout in (
                ("Enable host updater", release / "tools/release_update.py", "enable", 180),
                ("Request feed check", agent, "stable", 1200)):
            with phase(view, title, silent=True):
                subprocess.run([sys.executable, "-B", str(script), *options, action], check=True,
                               timeout=timeout, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except (OSError, subprocess.SubprocessError) as error:
        if isinstance(error, subprocess.CalledProcessError) and error.returncode in (-signal.SIGINT, 130):
            raise KeyboardInterrupt from error
        raise InstallError(f"{title} did not finish. Check the installed update service.") from error
    return 0


def _health_body(stream):
    raw = stream.read(65537)
    if len(raw) > 65536:
        raise ValueError("Oversized health response.")
    return json.loads(raw)


def status(project, port, *, operational=False):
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
            or state.get("environment") != project or not (nontrading_status(state) or
                operational and state.get("mode")=="live" and type(state.get("live_enabled")) is bool)):
        return {"ready": False, "error": "unexpected_service"}
    if type(state.get("ready")) is not bool or state["ready"] != (response.status == 200):
        return {"ready": False, "error": "unexpected_http_response"}
    return state


def select_profile(project,port,arguments):
    """Recreate both runtime processes. No signing scope or consent is inherited."""
    from workspace import preflight
    if arguments not in (["live"],["shadow"]) or not sys.stdin.isatty():
        raise InstallError("In a private host terminal choose execution profile live or execution profile shadow.")
    live = arguments==["live"]
    services = {}
    preflight(project,"profile" if live else "reset",port,observed=services)
    if not {"app","shadow-worker"}<=services.keys():
        raise InstallError("Start the verified workspace before selecting a profile.")
    mode, binding = arguments[0],""
    if live:
        if (re.search(r"(?:^|[-_])(?:ci|qa|dev|restore|test|sample|recovery)(?:$|[-_])",project)
                or project.startswith("polysia-r-") or os.getenv("CI")
                or any(k.startswith("POLYSIA_TEST_") for k in os.environ)):
            raise InstallError("Live is unavailable in this environment.")
        observed = status(project,port)
        if not observed.get("ready") or not nontrading_status(observed):
            raise InstallError("Start from a healthy Shadow installation.")
        revision = (ROOT/"polysia/release.txt").read_text(encoding="ascii").strip()
        if observed["release"]["source_revision"]!=revision:
            raise InstallError("The installed release changed.")
        lifetime = compose(project,"exec","-T","app","python","-m","polysia.execution_operator",
                           "profile",capture=True,timeout=15).strip()
        if not re.fullmatch(r"[a-f0-9-]{36}",lifetime):
            raise InstallError("Unverified installation.")
        binding = lifetime+"@"+revision
        present("Live capability",f"{project} · {binding}. Requires separate financial authorization and approval.")
        print("Switching restarts both services and ends active sessions. Reconnect only after verification.")
        if input("Type the project and final eight installation characters to authorize this change: ") != (
                project+" "+lifetime[-8:]):
            raise InstallError("Cancelled. The profile was not changed.")
    elif not services["db"]["State"]["Running"]:
        # A stopped Live installation must be recoverable without starting its old writer.
        compose(project,"up","-d","--wait","--no-recreate","--no-build","--pull","never","db")
        preflight(project,"profile",port)
    env = dict(os.environ,POLYSIA_EXECUTION_MODE=mode,POLYSIA_LIVE_ENABLED=str(live).lower(),
               POLYSIA_LIVE_BINDING=binding)
    # Emergency recovery of an already stopped pair never boots its old writer.
    if any(services[k]["State"]["Running"] for k in ("app","shadow-worker")):
        from release_update import QUIET
        from workspace import docker,require
        if not live and all("POLYSIA_LIVE_ENABLED=false" in services[k]["Config"]["Env"]
                            and services[k]["State"]["Running"] for k in ("app","shadow-worker")):
            present("Profile","Shadow is already selected. No services were restarted.")
            return 0
        with maintenance_window(services):
            safe = docker("exec","--user","nobody",services["db"]["Id"],"psql","-XqAt","-v",
                          "ON_ERROR_STOP=1","-d","polysia","-c",
                          QUIET+" AND (SELECT send_state FROM schema_metadata)='halted'")
            require(safe=="t","Halt Live and verify supervision, custody and obligations before changing profile.")
            compose(project,"stop","shadow-worker","app")
    else:
        compose(project,"stop","shadow-worker")
    subprocess.run([*compose_args(project,ROOT),"up","-d","--wait","--no-deps","--no-build",
                    "--pull","never","--force-recreate","app","shadow-worker"],
                   cwd=ROOT,env=env,timeout=180,check=True)
    current = status(project,port,operational=True)
    if not (current.get("ready") and current.get("mode")==mode and current.get("live_enabled") is live):
        raise InstallError("Profile not verified. Stop the worker and return to Shadow.")
    present("Profile",f"{mode}. No account was authorized. Review account access before continuing.")
    return 0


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
        if name == "install":
            command.add_argument("--stable", action="store_true",
                help="Enable host-managed stable discovery on the selected root-controlled systemd installation.")
            image = command.add_mutually_exclusive_group()
            image.add_argument("--candidate", nargs=4,
                metavar=("BUNDLE", "RECEIPT", "SHA256", "DIRECTORY"),
                help="Install an approved CI candidate into a new or identical release directory; never build the app.")
            image.add_argument("--published", nargs=2, metavar=("TAG", "SOURCE"),
                help="Install an immutable official release using its previously verified bootstrap source; never build the app.")
            image.add_argument("--image-id", metavar="SHA256",
                help=argparse.SUPPRESS)
        if name == "stop":
            command.add_argument("--confirm", help="Confirm the installation and hold from this stop review.")
        if name == "start":
            command.add_argument("--installation", help="Require the saved private shortcut identity before starting.")
        if name == "status":
            command.add_argument("--json", action="store_true", help="Emit JSON on stdout.")
    alerts = sub.add_parser("alerts", help="Manage one private Telegram destination on the protected host.")
    alerts.add_argument("operation", choices=("status","enroll","check","ack","off"))
    alerts.add_argument("--reference", help="Acknowledge this incident without clearing its cause.")
    observe = sub.add_parser("observe", help="Refresh private host details for the named installation.")
    observe.add_argument("installation")
    monitoring = sub.add_parser("monitoring", help="Operate the private Grafana companion.")
    owner = sub.add_parser("owner", help="Issue a one-time sign-in code or revoke workspace sessions.")
    owner.add_argument("operation", choices=("issue", "revoke"))
    monitoring.add_argument("operation", choices=("start", "stop"))
    sub.add_parser("execution", add_help=False, help="Manage worker scopes or select profile live or shadow.")
    sub.add_parser("reads", add_help=False, help="Inspect and manage public read limits. Use reads --help.")
    shadow = sub.add_parser("shadow", add_help=False,
                            help="Manage persisted Shadow runs. Use shadow --help for commands.")
    shadow.add_argument("arguments", nargs=argparse.REMAINDER)
    # Forward subcommand help as well as options to the installed application image.
    args = parser.parse_args(sys.argv[1:2] if sys.argv[1:2] in (["shadow"], ["reads"], ["execution"]) else None)
    if args.action in ("shadow", "reads", "execution"):
        args.arguments = sys.argv[2:] or ["--help"]
    project = os.getenv("POLYSIA_PROJECT", "polysia-dev")
    port = os.getenv("POLYSIA_PORT", "18765")
    if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,40}", project):
        parser.error("Use a lowercase Compose project name of up to 41 characters.")
    if not valid_port(port):
        parser.error("Set POLYSIA_PORT to a TCP port between 1 and 65535.")
    if args.action != "stop" and not nontrading_environment(os.environ):
        parser.error("Remove execution mode overrides and keep POLYSIA_LIVE_ENABLED=false.")

    # The separately installed updater imports status from this file alone.
    if args.action == "alerts":
        import alerts as notifications
        return notifications.run(project, port, args)
    if args.action == "status":
        return dispatch(args, project, port)
    if args.action == "install":
        if args.stable and (args.candidate or args.published or args.image_id is not None):
            parser.error("Select one installation route. Only the selected published release enables its stable agent.")
        monitoring_port(port)
        if args.candidate:
            from release_supply import install_candidate
            bundle, receipt, digest, directory = args.candidate
            return install_candidate(Path(bundle), Path(receipt), digest, Path(directory), project, port)
        if args.published:
            from release_supply import install_published
            tag, source = args.published
            return install_published(tag, Path(source), project, port)
        if args.stable:
            return install_stable(project, port)
    from workspace import claim
    with claim(project):
        return dispatch(args, project, port)


def dispatch(args, project, port):
    match args.action:
        case "setup" | "start" | "stop" | "monitoring":
            return returning_command(args, project, port)
        case "install":
            return install_entry(project, port, image_id=args.image_id)
        case "status":
            view = None if args.json else terminal(project)
            with view.phase("Read workspace health") if view else nullcontext():
                state = status(project, port,operational=True)
            if args.json:
                print(json.dumps(state, sort_keys=True))
            elif view and state["ready"]:
                view.report("Workspace HTTP ready", open_workspace(port), status_facts(state))
            elif state["ready"]:
                database = re.match(r"[0-9]+(?:\.[0-9]+)*", str(state.get("database", "")))
                schema = state.get("schema")
                mode = status_facts(state)[0][1] if state.get("mode")=="live" else "Shadow"
                present("OK", f"HTTP ready | {mode} | PostgreSQL {database[0] if database else 'unknown'} "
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
        case "observe":
            host_sample(project, port, args.installation)
            present("OK", "Host observation refreshed. Inspect Operations privately.")
        case "owner":
            from workspace import preflight
            preflight(project, "owner", port)
            if args.operation == "issue" and not sys.stdout.isatty():
                raise InstallError("Open the protected installation console to issue an owner code.")
            result = compose(project, "exec", "-T", "app", "python", "-m", "polysia.api.owner",
                             args.operation, capture=True, timeout=15).strip()
            if args.operation == "issue":
                if not re.fullmatch(r"[a-f0-9]{32} [a-f0-9]{16}", result):
                    raise InstallError("Workspace identity unavailable. Inspect the selected installation.")
                target, code = result.split()
                present("Workspace", target[-8:])
                present("Owner code", code + "  Expires in two minutes. Keep this window private.")
            else:
                present("OK", result)
        case "reads":
            from workspace import preflight
            preflight(project, "shadow", port)
            print(compose(project, "exec", "-T", "app", "python", "-m", "polysia.read_operator",
                          *args.arguments, capture=True, timeout=30), end="")
        case "shadow" | "execution":
            from workspace import one_off, preflight
            if args.action=="execution" and args.arguments[:1]==["profile"]:
                return select_profile(project,port,args.arguments[1:])
            if args.action=="execution" and args.arguments[0] in ("prepare","guide"):
                observed = {}
                preflight(project,"prepare",port,observed=observed)
                worker = observed["shadow-worker"]
                live = "POLYSIA_LIVE_ENABLED=true" in worker["Config"]["Env"]
                profiles = {tuple(sorted(v for v in observed[k]["Config"]["Env"]
                            if v.startswith(("POLYSIA_EXECUTION_MODE=","POLYSIA_LIVE_"))))
                            for k in ("app","shadow-worker")}
                if (len(profiles)!=1 or not sys.stdin.isatty()
                        or not live and worker["HostConfig"]["NetworkMode"]!="none"
                        or live and status(project,port,operational=True).get("live_enabled") is not True):
                    raise InstallError("Use a disconnected worker or the approved Live profile and a private terminal.")
                subprocess.run(["docker","exec","-it",worker["Id"],"python","-m",
                                "polysia.execution_operator",*args.arguments],cwd=ROOT,check=True,
                               timeout=300 if args.arguments[0]=="guide" else 120)
                return 0
            image = preflight(project, "shadow", port)
            module = "execution_operator" if args.action=="execution" else "shadow"
            with one_off(project, image, module, *args.arguments) as command:
                subprocess.run(command, cwd=ROOT, check=True,
                               timeout=30 if args.action=="execution" else None if args.arguments[:2] == ["worker", "--serve"] else 900)
    return 0


if __name__ == "__main__":
    # Release directories contain verified source bytes, not generated host caches.
    sys.dont_write_bytecode = True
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
