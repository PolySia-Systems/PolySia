"""Canonical workspace initialization and read-only readiness."""

from weakref import finalize
from functools import cache
from importlib.metadata import PackageNotFoundError, version
import os
from pathlib import Path
import platform
import re
import sys

import psycopg

from polysia.storage_schema import CONFLICT_KEYS, REQUIRED_COLUMNS, REQUIRED_KEYS, SCHEMA_VERSION, STRATEGY_CONSTRAINT

def validate_mode():
    if (os.getenv("POLYSIA_EXECUTION_MODE", "shadow") != "shadow"
            or os.getenv("POLYSIA_LIVE_ENABLED", "false").lower() != "false"):
        raise ValueError("This release requires POLYSIA_EXECUTION_MODE=shadow and POLYSIA_LIVE_ENABLED=false.")


class MaintenanceActive(psycopg.OperationalError):
    """The host is replacing an application image."""


def database():
    return psycopg.connect(connect_timeout=3, options="-c statement_timeout=5000")


class WorkspaceConnection(psycopg.Connection):
    def close(self):
        try:
            super().close()
        finally:
            release = getattr(self, "_release_workspace_lock", None)
            if release:
                release()


def connect():
    """Keep normal workspace transactions outside the host update window."""
    import fcntl

    directory = Path("/run/polysia-update/state")
    descriptor = os.open(directory, os.O_RDONLY | os.O_DIRECTORY)
    try:
        try:
            fcntl.flock(descriptor, fcntl.LOCK_SH | fcntl.LOCK_NB)
        except BlockingIOError:
            raise MaintenanceActive("Workspace update in progress. Read back the release and retry after the host status confirms readiness.")
        if (directory / "workspace-hold.json").exists():
            raise MaintenanceActive("Workspace update recovery in progress. Check the installed host status.")
        connection = WorkspaceConnection.connect(connect_timeout=3, options="-c statement_timeout=5000")
        connection._release_workspace_lock = finalize(connection, os.close, descriptor)
        return connection
    except BaseException:
        os.close(descriptor)
        raise


def initialize_schema():
    from polysia import discovery_schema, joint_shadow, shadow_store

    validate_mode()
    with database() as db:
        db.execute("SELECT pg_advisory_xact_lock(81074001)")
        if db.execute("SELECT to_regclass('public.schema_metadata')").fetchone()[0]:
            versions = [row[0] for row in db.execute("SELECT revision FROM public.schema_metadata")]
            if versions != [SCHEMA_VERSION]:
                raise RuntimeError("Unsupported workspace schema. Initialize a fresh database for this release.")
            return
        discovery_schema.create_schema(db)
        shadow_store.create_schema(db)
        joint_shadow.create_schema(db)
        db.execute("CREATE TABLE schema_metadata (revision integer PRIMARY KEY)")
        db.execute("INSERT INTO schema_metadata VALUES (%s)", (SCHEMA_VERSION,))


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


def incompatible_keys(db):
    rows = db.execute("""
        SELECT c.relname, array_agg(a.attname::text ORDER BY a.attname::text COLLATE "C"),
               i.indimmediate
        FROM pg_catalog.pg_index i
        JOIN pg_catalog.pg_class c ON c.oid = i.indrelid
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum, position)
          ON k.position <= i.indnkeyatts
        JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid AND a.attnum = k.attnum
        WHERE n.nspname = 'public' AND c.relname = ANY(%s)
          AND i.indisunique AND i.indisvalid AND i.indisready AND i.indislive
          AND i.indpred IS NULL AND i.indexprs IS NULL
        GROUP BY c.relname, i.indexrelid, i.indimmediate
        HAVING bool_and(a.attnotnull)
    """, (list(REQUIRED_COLUMNS),))
    immediate, deferred = set(), set()
    for table, columns, enforced_immediately in rows:
        keys = immediate if enforced_immediately else deferred
        keys.add((table, tuple(columns)))
    # PostgreSQL may infer every matching index for ON CONFLICT, including a
    # deferrable duplicate that fails at execution even beside an immediate key.
    incompatible = (REQUIRED_KEYS - immediate) | (CONFLICT_KEYS & deferred)
    return {table for table, _ in incompatible}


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
            columns = {}
            rows = db.execute("""
                SELECT c.relname, a.attname, pg_catalog.format_type(a.atttypid, a.atttypmod)
                FROM pg_catalog.pg_class c
                JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
                JOIN pg_catalog.pg_attribute a ON c.oid = a.attrelid
                WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname = ANY(%s)
                    AND a.attnum > 0 AND NOT a.attisdropped
            """, (list(REQUIRED_COLUMNS),))
            for table, column, kind in rows:
                columns.setdefault(table, {})[column] = kind
            missing = sorted(REQUIRED_COLUMNS.keys() - columns.keys())
            if missing:
                return dict(state, ready=False, error="schema_missing", components=missing)
            incompatible = {table for table, required in REQUIRED_COLUMNS.items()
                            if not required.items() <= columns[table].items()}
            incompatible.update(incompatible_keys(db))
            if incompatible:
                return dict(state, ready=False, error="schema_incompatible", components=sorted(incompatible))
            versions, has_settings = db.execute("""
                SELECT array_agg(revision ORDER BY revision),
                       EXISTS (SELECT FROM public.discovery_settings WHERE singleton)
                FROM public.schema_metadata
            """).fetchone()
            state["schema"] = versions[-1] if versions else None
            if versions != [SCHEMA_VERSION]:
                return dict(state, ready=False, error="schema_mismatch")
            if not db.execute("SELECT " + STRATEGY_CONSTRAINT).fetchone()[0]:
                return dict(state, ready=False, error="schema_incompatible", components=["discovery_drafts"])
            if not has_settings:
                return dict(state, ready=False, error="schema_uninitialized", components=["discovery_settings"])
    except psycopg.Error:
        return dict(state, ready=False, error="database_unavailable")
    return dict(state, ready=True)


if __name__ == "__main__":
    try:
        if len(sys.argv) != 1:
            sys.exit("Usage: python -m polysia.foundation")
        initialize_schema()
    except psycopg.Error as error:
        sys.exit(f"Database operation failed ({error.sqlstate or 'connection'}). Check service status and retry.")
    except (ValueError, RuntimeError) as error:
        sys.exit(str(error))
