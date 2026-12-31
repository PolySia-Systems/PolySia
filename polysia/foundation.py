"""Workspace identity, exclusion and read-only readiness."""

from contextlib import contextmanager
from functools import cache
from importlib.metadata import PackageNotFoundError, version
import os
from pathlib import Path
import platform
import re
import time
from uuid import UUID

import psycopg

from polysia import STABLE_VERSION
from polysia.errors import EngineUnavailable
from polysia.lifetime import installation_binding, instance_stamp
from polysia.storage_schema import CATALOG_ISSUES, CONTROLS, SCHEMA_VERSION


def require_nontrading():
    """Maintenance, provisioning and restore never inherit the order capability."""
    if live_profile():
        raise ValueError("Disable Live before maintenance or recovery.")


def live_profile():
    """Validate a host capability. This grants no account access or right to send."""
    mode = os.getenv("POLYSIA_EXECUTION_MODE","shadow")
    enabled = os.getenv("POLYSIA_LIVE_ENABLED","false").lower()
    binding = os.getenv("POLYSIA_LIVE_BINDING","")
    if (mode,enabled,binding)==("shadow","false",""):
        return False
    if ((mode,enabled)==("live","true") and binding
            and binding == installation_binding(WORKSPACE_STATE, installed_release()["source_revision"], os.environ)):
        return True
    raise ValueError("Unverified execution settings. Return to Shadow and inspect the installation.")


def writer_session(root):
    """Only an exclusive lock held by the supervisor makes its timestamp usable."""
    import fcntl
    try:
        with (root/"heartbeat").open("r") as clock:
            token, _, release = clock.read(78).partition("\n")
            if (str(UUID(token)) != token or release!=installed_release()["source_revision"]
                    or not 0 <= time.time()-os.fstat(clock.fileno()).st_mtime < 5):
                return None
            try:
                fcntl.flock(clock,fcntl.LOCK_SH | fcntl.LOCK_NB)
            except BlockingIOError:
                return token
    except (OSError,ValueError):
        pass
    return None


def order_capability(db):
    return live_profile() and os.environ["POLYSIA_LIVE_BINDING"].split("@")[0]==database_instance(db)


class MaintenanceActive(psycopg.OperationalError):
    """The host is replacing an application image."""


def database_instance(db):
    return db.execute("SELECT instance_id::text FROM public.schema_metadata").fetchone()[0]


def control_stamp(db, scope, target, facts):
    return instance_stamp(database_instance(db), scope, target, facts)


STATEMENT_TIMEOUT_MS = 5000


def database():
    live_profile()
    return psycopg.connect(connect_timeout=3, options=f"-c statement_timeout={STATEMENT_TIMEOUT_MS}")


WORKSPACE_STATE = Path("/run/polysia-update/state")
ORDER_RUNTIME = Path("/run/polysia-orders/writer")


@contextmanager
def workspace_operation():
    """Exclude replacement until the whole operation, including local repair, settles."""
    import fcntl

    descriptor = os.open(WORKSPACE_STATE, os.O_RDONLY | os.O_DIRECTORY)
    try:
        try:
            fcntl.flock(descriptor, fcntl.LOCK_SH | fcntl.LOCK_NB)
        except BlockingIOError:
            raise MaintenanceActive("Workspace update in progress. Read back the release and retry after the host status confirms readiness.")
        if (WORKSPACE_STATE / "workspace-hold.json").exists():
            raise MaintenanceActive("Workspace update recovery in progress. Check the installed host status.")
        yield
    finally:
        os.close(descriptor)


@contextmanager
def connect():
    with workspace_operation(), database() as db:
        yield db


@cache
def product_version():
    value = Path(__file__).with_name("version.txt").read_text(encoding="ascii").strip()
    if not re.fullmatch(STABLE_VERSION, value):
        raise RuntimeError("Invalid product version. Check the installed release.")
    return value


@cache
def installed_release():
    try:
        revision = Path(__file__).with_name("release.txt").read_text(encoding="ascii").strip()
    except (OSError, UnicodeError):
        revision = ""
    packages = {}
    for package in ("nautilus-trader", "polymarket-client"):
        try:
            packages[package] = version(package)
        except (PackageNotFoundError, OSError, KeyError, UnicodeError):
            # A damaged dist-info directory can outlive its metadata or version.
            # Keep the independent package visible for core readiness.
            packages[package] = None
    return {"version": product_version(),
            "source_revision": revision if re.fullmatch(r"[a-f0-9]{40}", revision) else None,
            "packages": packages}


def required_package_version(package):
    installed_version = installed_release()["packages"][package]
    if not installed_version:
        raise EngineUnavailable(f"Missing installed package identity for {package}. Rebuild the locked application image.")
    return installed_version


def storage_status(db):
    issues = db.execute(CATALOG_ISSUES).fetchall()
    if issues:
        missing = sorted(name for name, absent in issues if absent)
        if missing:
            return dict(ready=False, error="schema_missing", components=missing)
        return dict(ready=False, error="schema_incompatible", components=sorted(name for name, _ in issues))
    versions, identified, strategy, settings, policy = db.execute(CONTROLS).fetchone()
    if versions != [SCHEMA_VERSION] or not identified:
        return dict(ready=False, error="schema_mismatch", schema=versions[-1] if versions else None)
    if not strategy:
        return dict(ready=False, error="schema_incompatible", components=["discovery_drafts"])
    missing = [table for table, valid in (("discovery_settings",settings),("read_policy",policy)) if not valid]
    if missing:
        return dict(ready=False, error="schema_uninitialized", schema=SCHEMA_VERSION, components=missing)
    return dict(ready=True, schema=SCHEMA_VERSION)


# Session ownership makes a supervisor outage visible to the app without
# granting the worker a writable host mount or creating persistent state.
MATCHING_OUTAGE = 81074048


def status():
    configured = live_profile()
    state = {"application": "polysia", "environment": os.getenv("POLYSIA_ENVIRONMENT_NAME"),
             "mode": "live" if configured else "shadow", "live_enabled": False, "python": platform.python_version(),
             "release": installed_release()}
    missing = [name for name, installed in state["release"]["packages"].items() if not installed]
    try:
        with database() as db:
            db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
            state["database"] = db.info.parameter_status("server_version")
            storage = storage_status(db)
            if configured and storage["ready"]:
                state["live_enabled"] = (order_capability(db) and not (WORKSPACE_STATE / "workspace-hold.json").exists()
                                         and writer_session(ORDER_RUNTIME) is not None)
            state["core_ready"] = storage["ready"] and "polymarket-client" not in missing
            if missing:
                return dict(state, ready=False, error="runtime_package_missing", components=missing)
            if storage["ready"] and db.execute("""SELECT EXISTS (SELECT FROM pg_locks
                    WHERE locktype='advisory' AND classid=0 AND objid=%s AND objsubid=1 AND granted
                      AND database=(SELECT oid FROM pg_database WHERE datname=current_database()))""",
                    (MATCHING_OUTAGE,)).fetchone()[0]:
                return dict(state, **(storage | dict(ready=False, error="matching_unavailable")))
            return dict(state, **storage)
    except psycopg.Error:
        return dict(state, ready=False, error="database_unavailable")
