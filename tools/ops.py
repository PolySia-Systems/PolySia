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
from threading import Event, Lock, Thread
from time import monotonic


ROOT = Path(__file__).resolve().parents[1]
PROJECT_NAME = r"[a-z0-9][a-z0-9_-]{0,40}"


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


# Keep meaning in the text. Only the marker uses the terminal's own palette.
MARKERS = {
    "Running": ("›", 36), "Check": ("›", 36),
    "Done": ("✓", 32), "OK": ("✓", 32), "Ready": ("✓", 32),
    "Retry": ("!", 33), "Incomplete": ("!", 33), "Partial": ("!", 33),
    "Interrupted": ("!", 33), "Failed": ("×", 31),
}


def styled(stream):
    return "NO_COLOR" not in os.environ and stream.isatty() and interactive()


def terminal_size():
    # COLUMNS and LINES can outlive a resize. Progress owns only the stderr TTY.
    if sys.stderr.isatty():
        try:
            return os.get_terminal_size(sys.stderr.fileno())
        except (AttributeError, OSError):
            pass
    return shutil.get_terminal_size()


def columns(size=None):
    width = (size or terminal_size()).columns or 80
    return max(16, min(78, width - 2))


def present_text(stream, text):
    encoding = stream.encoding or "utf-8"
    print(text.encode(encoding, errors="backslashreplace").decode(encoding), file=stream, flush=True)


def operator_rows(stream, text, *, label="", right="", strong=False, width=None):
    """Wrap the plain text before adding styling. Never drop the final timing."""
    width = columns() if width is None else width
    color = styled(stream)
    marker = MARKERS.get(label) if color else None
    step = label in ("Done", "Running")
    if marker:
        symbol, code = marker
        prefix = f"{symbol} {label}  "
        if step and len(prefix) + len(text) + len(right) + 1 > width:
            prefix = symbol + " "
    elif label in MARKERS:
        prefix = (label + "  ").ljust(9 if step and width >= 58 else 0)
    else:
        prefix = label
    indent = " " * len(prefix)
    continuation = indent if width >= 58 else ("  " if prefix else "")
    rows = textwrap.wrap(literal(text), width, initial_indent=indent,
                         subsequent_indent=continuation, break_on_hyphens=False) or [indent]
    if right:
        if len(rows[-1]) + 1 + len(right) > width:
            rows.append("")
        rows[-1] = rows[-1].ljust(width - len(right)) + right
    if marker:
        prefix = f"\033[{code}m{symbol}\033[0m" + prefix[1:]
        if label in ("Ready", "Partial", "Interrupted", "Failed"):
            prefix = prefix.replace(label, f"\033[1m{label}\033[0m")
    rows[0] = prefix + rows[0][len(indent):]
    return [f"\033[1m{row}\033[0m" if strong and color else row.rstrip() for row in rows]


def line(stream, text, *, label="", right="", strong=False):
    for row in operator_rows(stream, text, label=label, right=right, strong=strong):
        present_text(stream, row)


def fact(stream, label, value, *, exact=False):
    width = columns()
    prefix = (label + " ").ljust(11 if width < 41 else 14)
    if not exact:
        line(stream, value, label=prefix)
        return
    value = literal(value)
    if len(prefix) + len(value) > width:
        present_text(stream, label)
        prefix = ""
    present_text(stream, prefix + value)


def guidance(stream, message, *, label=""):
    # Operators can copy a whole command even when the terminal soft-wraps it.
    explanation, _, command = str(message).partition("\n")
    if label and (label not in MARKERS or not styled(stream)):
        present_text(stream, label + "  " + literal(explanation))
    else:
        line(stream, explanation, label=label)
    if command:
        present_text(stream, literal(command))


class Terminal:
    def __init__(self, project, *, install=False):
        self.project = project
        self.install = install
        self.completed = []
        self.current = None
        self.start = monotonic()
        self.workspace = False

    def meter(self, width=None):
        width = columns() if width is None else width
        count = len(self.completed)
        cells = f"[{'#'*count}{'-'*(5-count)}] " if width >= 60 else ""
        return f"{cells}{count}/5 verified"

    @contextmanager
    def phase(self, title, *, quiet=False):
        """Only redraw an entirely quiet step or a guarded span inside a noisy step."""
        self.current = title
        started = monotonic()
        done = Event()
        lock = Lock()
        live_size = None

        def update(*, begin=False):
            nonlocal live_size
            size = terminal_size()
            width = columns(size)
            elapsed = f"{monotonic()-started:.0f}s"
            right = f"{self.meter(width)} {elapsed}" if self.workspace else elapsed
            rows = operator_rows(sys.stderr, title, label="Running", width=width, right=right)
            if live_size is not None and (size != live_size or len(rows) != 1):
                # After reflow, show a fresh reading without clearing the old row.
                print(file=sys.stderr, flush=True)
                live_size = None
            if begin and size.columns and size.lines > 1 and len(rows) == 1:
                live_size = size
            if live_size is not None:
                # Reserve the row below once. Overwrite the fixed-width line without flashing it blank.
                prefix = "\n\033[A\r" if begin else "\r"
                print(prefix + rows[0], end="", file=sys.stderr, flush=True)
                return
            for row in rows:
                present_text(sys.stderr, row)

        @contextmanager
        def quiet_output():
            # Leave the terminal clear before a child can print diagnostics.
            nonlocal live_size
            if not self.install or not styled(sys.stderr):
                yield
                return
            try:
                with lock:
                    update(begin=True)
                yield
            finally:
                with lock:
                    if live_size is not None:
                        end = "\r\033[K" if terminal_size() == live_size else "\n"
                        print(end, end="", file=sys.stderr, flush=True)
                        live_size = None

        def progress():
            interval = 5 if interactive() else 30
            next_log = started + 5
            while not done.wait(1):
                with lock:
                    if live_size is not None or monotonic() >= next_log:
                        update()
                        next_log = monotonic() + interval

        if not quiet or not self.install or not styled(sys.stderr):
            update()
        timer = Thread(target=progress, daemon=True)
        try:
            timer.start()
        except RuntimeError:
            timer = None
        finished = False
        try:
            with quiet_output() if quiet else nullcontext():
                yield quiet_output
            finished = True
        finally:
            done.set()
            if timer:
                timer.join()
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
        line(stream, title, label=label)
        guidance(stream, action)
        print(file=stream, flush=True)
        for label, value in rows:
            fact(stream, label, value, exact=label in ("Release", "Reference", "SHA-256", "Find event"))


def terminal(project, *, install=False):
    # The privileged bootstrap and updater carry ops.py without optional UI modules.
    if install or (interactive() and getattr(os, "geteuid", lambda: 0)() != 0):
        return Terminal(project, install=install)
    return None


def phase(view, title, *, quiet=False):
    if view:
        return view.phase(title, quiet=quiet)
    progress(title + ".")
    return nullcontext(nullcontext)


def present(label, message, *, stream=None):
    stream = sys.stdout if stream is None else stream
    guidance(stream, message, label=label)


def compose_args(project, directory, *overrides):
    args = ["docker", "compose", "--ansi", "never", "--env-file", os.devnull]
    for path in (directory / "compose.yaml", *overrides):
        args.extend(("--file", str(path)))
    return [*args, "--project-name", project]


def compose(project, *args, capture=False, timeout=180, quiet=False, stderr=None, overrides=(), directory=ROOT):
    result = subprocess.run(
        [*compose_args(project, directory, *overrides), *args],
        cwd=directory, timeout=timeout, check=True, stdout=subprocess.PIPE if capture else (subprocess.DEVNULL if quiet else sys.stderr),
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
    with phase(view, "Host and image") as quiet_output:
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
                with quiet_output():
                    compose(project, "build", "app", timeout=900, quiet=bool(view))
            except subprocess.SubprocessError as exc:
                raise InstallError("Application build failed. Inspect the build from this checkout.\n"
                                   f"docker compose --project-name {project} build app") from exc
            image = preflight(project, "setup")
            if not image:
                raise InstallError("The build did not produce the expected image. Check Docker image status.")
    with phase(view, "Workspace storage") as quiet_output:
        running = {name for name, info in services.items() if info["State"]["Running"]}
        if any(info["State"].get(key) for info in services.values()
               for key in ("Paused", "Restarting", "Dead")):
            raise InstallError("Inspect paused or unstable services before repeating setup.")
        db_ready = services.get("db", {}).get("State", {}).get("Health", {}).get("Status") == "healthy"
        if not install or "db" not in running or image_id is not None and not db_ready:
            with quiet_output():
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
                raise InstallError("Check readiness before repeating install.\n" + status_command(project, port))
            return revision, image, "shadow-worker" in running
        if install or view:
            try:
                with diagnostic_tail() as (stderr, tail), quiet_output():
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
        line(sys.stderr, f"Workspace / {project} / Shadow", strong=True)
    revision, image, running = setup(project, view, install=True, image_id=image_id)
    from monitor import provision
    monitoring_failure = None
    try:
        with phase(view, "Private monitoring") as quiet_output:
            monitor_port, sign_in = provision(project, port, image, quiet=bool(view), quiet_output=quiet_output)
    except (OSError, ValueError, subprocess.SubprocessError, InstallError) as exc:
        monitoring_failure = str(exc) if isinstance(exc, InstallError) else (
            f"Monitoring setup failed ({type(exc).__name__}). Read its status.")
    with phase(view, "App + Shadow worker" if not running else "App + worker running") as quiet_output:
        if not running:
            start(project, port, view, expected_image=image_id, quiet_output=quiet_output)
    with phase(view, "HTTP and images"):
        state = verify_install(project, port, revision, expected_image=image_id)
    if view:
        line(sys.stderr, f"Checks  {view.meter()}", right=f"{monotonic()-view.start:.1f}s elapsed")
    if monitoring_failure is not None:
        raise MonitoringError(monitoring_failure)
    for label, value in status_facts(state):
        fact(sys.stderr, label, value, exact=label == "Release")
    fact(sys.stderr, "Grafana", f"Loopback port {monitor_port}")
    fact(sys.stderr, "Sign-in file", sign_in, exact=True)


def start(project, port, view, *, expected_image=None, quiet_output=nullcontext):
    from workspace import application_image, preflight
    image = preflight(project, "start", port)
    if expected_image is not None and image != expected_image:
        raise InstallError("The selected application image changed. Inspect the installation before restarting it.")
    with application_image(image) as override, quiet_output():
        compose(project, "up", "-d", "--no-build", "--pull", "never", "--no-recreate",
                "--wait", "--wait-timeout", "90", quiet=bool(view), overrides=(override,))


def cpu_sample(path=Path("/proc/stat")):
    """Linux aggregate CPU. Exclude guest fields already counted in user and nice."""
    from time import sleep

    def counters():
        with path.open() as stream:
            label, *values = stream.readline().split()
        if label != "cpu" or len(values) < 8:
            raise ValueError
        return tuple(map(int, values[:8]))

    try:
        start = monotonic()
        before = counters()
        sleep(0.25)
        delta = [end - initial for end, initial in zip(counters(), before)]
        elapsed = round((monotonic() - start) * 1000)
        if min(delta) < 0 or sum(delta) == 0 or not 1 <= elapsed <= 2000:
            return None
        # The host may be virtual. Steal, idle and iowait are not CPU work.
        return dict(busy=sum(delta[i] for i in (0, 1, 2, 5, 6)),
                    total=sum(delta), elapsed_ms=elapsed)
    except (OSError, ValueError):
        return None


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
    cpu = cpu_sample()
    disk = shutil.disk_usage(ROOT)
    memory = {line.split(":")[0]: int(line.split()[1]) * 1024
              for line in Path("/proc/meminfo").read_text().splitlines()
              if line.startswith(("MemTotal:", "MemAvailable:"))}
    facts = dict(installation=target, observed=int(time()), ipv4=None, ipv6=None,
                 worker_revision=small_file(services["shadow-worker"]["Id"], "/app/polysia/release.txt"),
                 disk_free=disk.free, disk_total=disk.total, cpu=cpu,
                 uptime_seconds=int(float(Path("/proc/uptime").read_text().split()[0])),
                 memory_available=memory.get("MemAvailable"), memory_total=memory.get("MemTotal"))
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
    """Restart only the same verified containers. A new worker cannot inherit a signer."""
    from workspace import preflight, require, small_file, docker

    services = {}
    preflight(project, "reset", port, observed=services)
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
    if "POLYSIA_LIVE_ENABLED=true" in app["Config"]["Env"]:
        contract = owner_contract()
        revision = (ROOT/"polysia/release.txt").read_text(encoding="ascii").strip()
        with maintenance_window(services) as state:
            binding = contract.installation_binding(state, revision, os.environ)
            record = contract.installation_record(state)
            require(record["instance"].replace("-","")==target and all(
                service["Image"]==record["image"] and "POLYSIA_LIVE_BINDING="+binding in service["Config"]["Env"]
                and "POLYSIA_LIVE_ENABLED=true" in service["Config"]["Env"] for service in (app,worker)),
                "The saved installation or worker changed. Check verified setup.")
        compose(project,"up","-d","--wait","--no-recreate","--no-build","--pull","never","app","shadow-worker")
    else:
        require("POLYSIA_LIVE_ENABLED=false" in worker["Config"]["Env"], "Worker settings differ.")
        start(project, port, None)
    verify_database()


def verify_install(project, port, revision, state=None, *, expected_image=None):
    from workspace import preflight
    if state is None:
        state = status(project, port)
    if not state.get("ready") or state.get("release", {}).get("source_revision") != revision:
        raise InstallError("Workspace readiness or release identity failed.\n" + status_command(project, port, as_json=True))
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
    return f"From this release directory, run:\ndocker compose --project-name {project} ps --all"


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
        yield state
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
            "Halt Live, reconcile outstanding activity and enter operator maintenance before shutdown.")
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
                "supervision and database access. Data stays here. Leaving keeps services running and Live halted. "
                f"To proceed, run:\npython3 tools/ops.py stop --confirm {token}")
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
            repair = f"Inspect the monitoring containers.\ndocker ps -a --filter label=com.docker.compose.project={project}-monitor"
            with phase(view, "Stop private monitoring" if stopped else "Start and verify private monitoring"):
                from workspace import preflight
                image = preflight(project, "monitoring", port)
                result = provision(project, port, image, stop=stopped, quiet=bool(view))
            if stopped:
                title, action = "Monitoring stopped", "Monitoring data is retained. Check /health or run:\n" + status_command(project, port)
            else:
                monitor_port, _ = result
                title = "Grafana reachable"
                action = (f"Open http://127.0.0.1:{monitor_port}/ through the SSH tunnel. "
                          "Verify fresh app and worker heartbeats for this release. Collection is unverified.")
                facts.append(("Grafana", f"Loopback port {monitor_port}"))
        elif args.action == "setup":
            setup(project, view)
            title, action = "Storage initialized", "Start the workspace.\npython3 tools/ops.py start"
        elif args.action == "stop":
            with phase(view, "Check shutdown and retained hold"):
                if not review_stop(project, port, args.confirm, view):
                    return
            title, action = "Workspace stopped", "To resume, run:\npython3 tools/ops.py start"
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


def valid_target(project, port, directory):
    from release_supply import LAUNCHER_PATH

    return (re.fullmatch(PROJECT_NAME, project) is not None and valid_port(port)
            and (directory is None or re.fullmatch(LAUNCHER_PATH, str(directory)) is not None))


def status_command(project, port, *, as_json=False):
    # Quick Install changes the child's working directory, never the caller's shell.
    if not valid_target(project, port, ROOT):
        return "Check status from the verified release directory with the original project and port."
    return (f"POLYSIA_PROJECT={project} POLYSIA_PORT={int(port)} python3 -B {ROOT}/tools/ops.py status"
            + (" --json" if as_json else ""))


def launcher_identity(project, port, directory):
    """Verify the release and identity before reporting installation readiness."""
    revision = (directory / "polysia/release.txt").read_text(encoding="ascii").strip()
    state = status(project, port, operational=True, handoff=True)
    release = state.get("release")
    limited = (state.get("ready") is False and state.get("error") == "matching_unavailable"
               and state.get("matching") == "unavailable")
    target = state.get("installation")
    if (not re.fullmatch(r"[a-f0-9]{40}", revision)
            or not isinstance(release, dict) or release.get("source_revision") != revision
            or not (state.get("ready") is True or limited) or state.get("core_ready") is not True
            or not (nontrading_status(state) or state.get("mode") == "live" and state.get("live_enabled") is True)
            or not isinstance(target, str) or not re.fullmatch(r"[a-f0-9]{32}", target)):
        raise InstallError("Check the selected running workspace before opening the launcher.")
    return target


def launcher_details(project, port, directory):
    from hashlib import sha256
    if not valid_target(project, port, directory):
        raise InstallError("Use the matching release at a shell-safe absolute path.")
    target = launcher_identity(project, port, directory)
    digest = sha256((directory / "tools/connect.ps1").read_bytes()).hexdigest()
    return f"Workspace {target[-8:]} / port {port} / tools/connect.ps1 SHA-256 {digest}"


def install_ready(project, port, *, directory, updater=False, owner=False):
    """Only the outer route can confirm all of its installation work."""
    try:
        details = launcher_details(project, port, directory)
    except (InstallError, OSError, ValueError):
        line(sys.stderr, "Workspace installed. Private connection unverified.", label="Partial")
        line(sys.stderr, "Check the selected release and reopen the matching trusted launcher.")
        return 1
    print(flush=True)
    capability = "Live available · review spending controls in Operations" if owner else "Shadow"
    line(sys.stdout, f"{project} / {capability}", label="Ready")
    if updater:
        line(sys.stdout, "Updater enabled. Check feed status in Operations.")
    line(sys.stdout, details)
    line(sys.stdout, "Choose Open in the matching Windows launcher or use the saved shortcut.")
    return 0


def install_entry(project, port, *, image_id=None, stable=False):
    view = terminal(project, install=True)
    try:
        install(project, port, view, image_id=image_id)
    except MonitoringError as error:
        line(sys.stderr, "Workspace reachable. Monitoring incomplete.", label="Partial")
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
        line(sys.stderr, f"Workspace checks passed. Could not {operation}.", label="Partial")
        if isinstance(error, InstallError):
            line(sys.stderr, str(error))
        return 1
    return install_ready(project, port, directory=release, updater=True)


def enable_stable(project, port, release):
    """Enable only the selected release's existing, separately privileged agent."""
    from workspace import INSTALLATIONS
    root = INSTALLATIONS / project
    agent = root / "maintenance" / "agent" / "release_update.py"
    options = ["--project", project, "--port", str(port)]
    view = terminal(None, install=True)
    line(sys.stderr, "Host updater", strong=True)
    try:
        for title, script, action, timeout in (
                ("Enable host updater", release / "tools/release_update.py", "enable", 180),
                ("Request feed check", agent, "stable", 1200)):
            with phase(view, title, quiet=True):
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


def status(project, port, *, operational=False, handoff=False):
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
    if handoff:
        state["installation"] = response.getheader("X-PolySia-Installation")
    return state


def connection_channel(project,port):
    """Serve only one fixed, bounded wallet operation on the private SSH tunnel."""
    from workspace import claim, preflight, require
    while message := sys.stdin.buffer.readline(128):
        read = re.fullmatch(rb"read ([a-f0-9]{32}) ([a-f0-9]{40}) ([a-f0-9]{8})\r?\n", message)
        match = re.fullmatch(rb"connect ([a-f0-9]{32}) ([a-f0-9]{40})\r?\n",message)
        if not match and not read:
            return 1
        target,revision = (part.decode("ascii") for part in (read or match).groups()[:2])
        try:
            with claim(project):
                services = {}
                preflight(project,"prepare",port,observed=services)
                current = status(project,port,operational=True,handoff=True)
                if read:
                    require(current.get("ready") and current.get("installation") == target
                            and current.get("release", {}).get("source_revision") == revision,
                            "Check the selected installation.")
                    command = ["docker", "exec", "-i", services["app"]["Id"], "python", "-m",
                               "polysia.api.owner", "read-access", target, read[3].decode("ascii")]
                else:
                    require(current.get("ready") and current.get("live_enabled")
                            and current.get("installation")==target
                            and current.get("release",{}).get("source_revision")==revision
                            and services["shadow-worker"]["HostConfig"]["NetworkMode"]==project+"_default",
                            "Check the live installation.")
                    commands = [tuple(sorted(v for v in services[name]["Config"]["Env"]
                        if v.startswith(("POLYSIA_EXECUTION_MODE=","POLYSIA_LIVE_")))) for name in ("app","shadow-worker")]
                    require(commands[0]==commands[1] and "POLYSIA_LIVE_ENABLED=true" in commands[0],
                            "Worker settings changed.")
                    ticket = subprocess.check_output(["docker","exec",services["app"]["Id"],"python","-m",
                        "polysia.api.owner","pickup",target,revision],timeout=10,stderr=subprocess.DEVNULL)
                    require(0<len(ticket)<=8100 and ticket.count(b"\n")==1 and ticket.endswith(b"\n"),
                            "Invalid connection")
                    worker = services["shadow-worker"]["Id"]
                    command = ["docker","exec","-i",worker,"python","-m","polysia.execution_operator","connect"]
            with subprocess.Popen(command,
                    stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL) as child:
                if not read:
                    child.stdin.write(ticket)
                child.stdin.flush()
                require(child.stdout.readline(16)==b"ready\n","No pending connection.")
                print("ready",flush=True)
                raw = sys.stdin.buffer.readline(69)
                if not raw.endswith(b"\n") or len(raw)>68:
                    child.stdin.close()
                    return 1
                if not read:
                    # The SSH dialog may outlive its initiating tab. Recheck the exact
                    # public ticket under the app lock before releasing any input.
                    from hashlib import sha256
                    verified = subprocess.check_output(["docker","exec",services["app"]["Id"],
                        "python","-m","polysia.api.owner","accept-input",target,revision,
                        sha256(ticket).hexdigest()], timeout=10, stderr=subprocess.DEVNULL)
                    require(verified==b"accepted\n", "Expired launch request.")
                child.stdin.write(raw)
                del raw
                child.stdin.close()
                require(child.stdout.readline(16)==b"review\n" and child.wait(timeout=5)==0,
                        "Check wallet permission.")
                print("review",flush=True)
        except (InstallError,ValueError,OSError,subprocess.SubprocessError):
            print("held",flush=True)
    return 0


def owner_contract():
    """Load the standard-library contract only from the trusted installer tree."""
    sys.path.insert(0, str(ROOT))
    try:
        from polysia import lifetime
        return lifetime
    finally:
        sys.path.pop(0)


def prepare_owner(state, lifetime, revision, image, receipt, setup):
    """Bind the non-authorizing creation record to its original database."""
    from release_update import write_json
    from workspace import require
    contract = owner_contract()
    path = state / contract.OWNER_FILE
    info = state.lstat()
    require(os.geteuid() == info.st_uid == 0 and not info.st_mode & 0o022
            and not os.path.lexists(state / "workspace-hold.json"), "Check protected installation storage.")
    if not os.path.lexists(path):
        require(setup and setup["instance"] == lifetime, "Verify installation provenance before continuing.")
        record = dict(role="preparing", instance=lifetime, revision=revision, image=image,
                      receipt=receipt, installation=setup["installation"])
        contract.owner_binding(dict(record,role="owner"), revision, os.environ)
        write_json(path, record, 0o644)
    observed = contract.installation_record(state)
    require(observed.get("role") in ("preparing","owner")
            and (not setup or observed.get("installation") == setup["installation"])
            and (observed.get("instance"), observed.get("image"), observed.get("receipt")) == (lifetime, image, receipt),
            "Installation identity changed. Keep spending held and verify the original selection.")
    contract.owner_binding(dict(observed,role="owner"),revision,os.environ)
    return observed


def bind_owner(state, lifetime, revision, image, receipt):
    from release_update import write_json
    contract = owner_contract()
    record = prepare_owner(state,lifetime,revision,image,receipt,None)
    if record["role"]=="preparing":
        write_json(state/contract.OWNER_FILE,dict(record,role="owner"),0o644)
    return contract.installation_binding(state,revision,os.environ)


def select_profile(project,port,arguments,*,candidate=None,directory=ROOT):
    """Recreate both runtime processes. No signing scope or consent is inherited."""
    from workspace import preflight
    if arguments == ["live"] and (candidate is None or owner_contract().fixture_environment(os.environ)):
        raise InstallError("Live unavailable. Reopen verified installation setup.")
    if arguments not in (["live"],["shadow"]) or candidate is None and not sys.stdin.isatty():
        raise InstallError("Use verified setup. Only the operator can enter maintenance.")
    live = arguments==["live"]
    services = {}
    image = preflight(project,"profile" if live else "reset",port,observed=services,directory=directory)
    if not {"app","shadow-worker"}<=services.keys():
        raise InstallError("Start the verified workspace before selecting a profile.")
    mode, binding = arguments[0],""
    if live:
        if (candidate["image"] != image or not all(services[k]["State"]["Running"] for k in ("app","shadow-worker"))
                or services["shadow-worker"]["HostConfig"]["NetworkMode"] != project + "_default"):
            raise InstallError("Check both running services and the selected candidate.")
        observed = status(project,port)
        if not observed.get("ready") or not nontrading_status(observed):
            raise InstallError("Check the protected installation and both running services before continuing.")
        revision = (directory/"polysia/release.txt").read_text(encoding="ascii").strip()
        if observed["release"]["source_revision"]!=revision or revision!=candidate["revision"]:
            raise InstallError("The installed release changed.")
        lifetime = compose(project,"exec","-T","app","python","-m","polysia.execution_operator",
                           "profile",capture=True,timeout=15,directory=directory).strip()
        if not re.fullmatch(r"[a-f0-9-]{36}",lifetime):
            raise InstallError("Unverified installation.")
    elif not services["db"]["State"]["Running"]:
        # A stopped Live installation must be recoverable without starting its old writer.
        compose(project,"up","-d","--wait","--no-recreate","--no-build","--pull","never","db")
        preflight(project,"profile",port)
    # Emergency recovery of an already stopped pair never boots its old writer.
    if any(services[k]["State"]["Running"] for k in ("app","shadow-worker")):
        from release_update import IDLE, QUIET
        from workspace import docker,require
        if not live and all("POLYSIA_LIVE_ENABLED=false" in services[k]["Config"]["Env"]
                            and services[k]["State"]["Running"] for k in ("app","shadow-worker")):
            present("Profile","Shadow is already selected. No services were restarted.")
            return 0
        with maintenance_window(services) as state:
            def query(sql):
                return docker("exec","--user","nobody",services["db"]["Id"],"psql","-XqAt","-v",
                              "ON_ERROR_STOP=1","-d","polysia","-c",sql)
            previous = candidate.get("previous") if live else None
            if previous:
                contract = owner_contract()
                require(previous == contract.installation_record(state) and previous["instance"]==lifetime
                        and previous["role"]=="owner" and previous["revision"]!=revision,
                        "The owner installation changed after update verification.")
                contract.owner_binding(previous,previous["revision"],os.environ)
            elif live:
                record = prepare_owner(state,lifetime,revision,image,candidate["receipt"],candidate.get("setup"))
                if record["role"]=="preparing":
                    from uuid import UUID
                    command = UUID(hex=record["installation"])
                    require(query(f"""SELECT instance_id::text FROM schema_metadata
                        WHERE instance_id='{UUID(lifetime)}' AND send_revision=1
                        AND send_state='halted' AND send_command='{command}'
                        AND NOT EXISTS(SELECT FROM account_access)
                        AND NOT EXISTS(SELECT FROM execution_accounts) AND NOT EXISTS(SELECT FROM execution_events)
                        AND NOT EXISTS(SELECT FROM execution_intents)""")==lifetime,
                        "Could not verify the new installation hold.")
            safe = query((IDLE if live and not previous else QUIET)+" AND (SELECT send_state FROM schema_metadata)='halted'")
            require(safe=="t","Halt Live and verify supervision, custody and obligations before changing profile.")
            if previous:
                from release_update import write_json
                updated = dict(previous,revision=revision,image=image,receipt=candidate["receipt"])
                contract.owner_binding(updated,revision,os.environ)
                write_json(state/contract.OWNER_FILE,updated,0o644)
            if live:
                binding = bind_owner(state, lifetime, revision, image, candidate["receipt"])
                if pending := candidate.get("pending"):
                    from release_update import sync_directory
                    pending.unlink()
                    sync_directory(pending.parent)
            compose(project,"stop","shadow-worker","app",**({"directory":directory} if live else {}))
    else:
        compose(project,"stop","shadow-worker")
    from workspace import application_image
    env = dict(os.environ,POLYSIA_PORT=str(port),POLYSIA_EXECUTION_MODE=mode,POLYSIA_LIVE_ENABLED=str(live).lower(),
               POLYSIA_LIVE_BINDING=binding)
    with application_image(image) as override:
        subprocess.run([*compose_args(project,directory,override),"up","-d","--wait","--no-deps","--no-build",
                        "--pull","never","--force-recreate","app","shadow-worker"],
                       cwd=directory,env=env,timeout=180,check=True)
    from time import sleep
    deadline = monotonic()+15
    current = status(project,port,operational=True)
    while live and current.get("mode")=="live" and not current.get("live_enabled") and monotonic()<deadline:
        sleep(.25)
        current = status(project,port,operational=True)
    if live and preflight(project,"prepare",port,directory=directory)!=image:
        raise InstallError("The installed image changed. Keep spending held.")
    if not (current.get("ready") and current.get("mode")==mode and current.get("live_enabled") is live):
        raise InstallError("Could not verify the selected services. Keep spending held and reopen verified setup.")
    present("Profile",f"{mode}. No account was authorized. Review account access before continuing.")
    return 0


def main():
    parser = argparse.ArgumentParser(
        description=textwrap.fill(__doc__, columns()), formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog="Examples\npython3 tools/ops.py setup\npython3 tools/ops.py status --json",
        **({"color": False} if sys.version_info >= (3, 14) else {}))
    sub = parser.add_subparsers(dest="action", metavar="COMMAND", required=True)
    for name, summary in (
        ("install", "Install a trusted release and verify both services and the private workspace."),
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
    sub.add_parser("execution", add_help=False, help="Inspect a mandate, pause entries or enter maintenance. Connect wallets in Accounts.")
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
    if not re.fullmatch(PROJECT_NAME, project):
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
    if args.action=="execution" and args.arguments==["channel"]:
        return connection_channel(project,port)
    inherited = os.environ.pop("POLYSIA_INSTALL_LOCK", None) if args.action == "install" and args.image_id else None
    with claim(project, **({"inherited":inherited} if inherited is not None else {})):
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
                    stream = sys.stderr if interactive() else sys.stdout
                    present("Failed", f"Readiness check: {detail}. {action}", stream=stream)
                    for label, value in evidence:
                        fact(stream, label, value, exact=True)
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
            if args.action=="execution" and args.arguments==["maintenance"]:
                return select_profile(project,port,["shadow"])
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
