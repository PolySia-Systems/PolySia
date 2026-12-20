"""Workspace identity, exclusion and read-only readiness."""

from contextlib import contextmanager
from functools import cache
from hashlib import sha256
from importlib.metadata import PackageNotFoundError, version
import json
import os
from pathlib import Path
import platform
import re

import psycopg

from polysia.storage_schema import CATALOG_ISSUES, CONTROLS, SCHEMA_VERSION


def validate_mode():
    if (os.getenv("POLYSIA_EXECUTION_MODE", "shadow") != "shadow"
            or os.getenv("POLYSIA_LIVE_ENABLED", "false").lower() != "false"):
        raise ValueError("This release requires POLYSIA_EXECUTION_MODE=shadow and POLYSIA_LIVE_ENABLED=false.")


class MaintenanceActive(psycopg.OperationalError):
    """The host is replacing an application image."""


def database_instance(db):
    return db.execute("SELECT instance_id::text FROM public.schema_metadata").fetchone()[0]


def control_stamp(db, scope, target, facts):
    return instance_stamp(database_instance(db), scope, target, facts)


def instance_stamp(instance, scope, target, facts):
    """Bind the observed control state to one resource in one database lifetime."""
    payload = [scope, str(instance), str(target), facts]
    return sha256(json.dumps(payload, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()).hexdigest()


def database():
    return psycopg.connect(connect_timeout=3, options="-c statement_timeout=5000")


WORKSPACE_STATE = Path("/run/polysia-update/state")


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
def installed_release():
    try:
        revision = Path(__file__).with_name("release.txt").read_text(encoding="ascii").strip()
    except (OSError, UnicodeError):
        revision = ""
    packages = {}
    for package in ("nautilus-trader", "polymarket-client"):
        try:
            packages[package] = version(package)
        except PackageNotFoundError:
            packages[package] = None
    return {"source_revision": revision if re.fullmatch(r"[a-f0-9]{40}", revision) else None,
            "packages": packages}


def required_package_version(package):
    installed_version = installed_release()["packages"][package]
    if not installed_version:
        raise RuntimeError(f"Missing installed package identity for {package}. Rebuild the locked application image.")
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


def status():
    validate_mode()
    state = {"application": "polysia", "environment": os.getenv("POLYSIA_ENVIRONMENT_NAME"),
             "mode": "shadow", "live_enabled": False, "python": platform.python_version(),
             "release": installed_release()}
    missing = [name for name, installed in state["release"]["packages"].items() if not installed]
    if missing:
        return dict(state, ready=False, error="runtime_package_missing", components=missing)
    try:
        with database() as db:
            db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
            state["database"] = db.info.parameter_status("server_version")
            return dict(state, **storage_status(db))
    except psycopg.Error:
        return dict(state, ready=False, error="database_unavailable")
