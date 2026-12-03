"""M0 schema, read-only readiness and isolated persistence probes."""

import argparse
from weakref import finalize
from functools import cache
from importlib.metadata import PackageNotFoundError, version
from importlib.util import find_spec
import json
import os
from pathlib import Path
import platform
import re
import sys
from uuid import UUID, uuid4

import psycopg


SCHEMA_VERSION = 2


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
            raise MaintenanceActive("Workspace update in progress. Retry after Operations verifies the release.")
        if (directory / "workspace-hold.json").exists():
            raise MaintenanceActive("Workspace update recovery in progress. Check Operations.")
        connection = WorkspaceConnection.connect(connect_timeout=3, options="-c statement_timeout=5000")
        connection._release_workspace_lock = finalize(connection, os.close, descriptor)
        return connection
    except BaseException:
        os.close(descriptor)
        raise


def migrate():
    validate_mode()
    with database() as db:
        db.execute("SELECT pg_advisory_xact_lock(81074001)")
        db.execute("CREATE TABLE IF NOT EXISTS schema_migrations (version integer PRIMARY KEY)")
        versions = [row[0] for row in db.execute("SELECT version FROM schema_migrations ORDER BY version")]
        if not versions:
            db.execute("CREATE TABLE foundation_probes (id uuid PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now())")
            db.execute("INSERT INTO schema_migrations VALUES (1)")
            versions = [1]
        elif versions not in ([1], [1, SCHEMA_VERSION]):
            raise RuntimeError("Unknown schema revision. Use the matching application build.")
        if find_spec("polysia.discovery_schema") is not None:
            from polysia import discovery_schema

            discovery_schema.migrate(db)

        from polysia import shadow_store
        shadow_store.migrate(db)
        from polysia import joint_shadow
        joint_shadow.migrate(db)
        if versions == [1]:
            db.execute("""
                ALTER TABLE discovery_drafts
                    DROP CONSTRAINT discovery_drafts_policy_version_check,
                    ADD CONSTRAINT discovery_drafts_policy_version_check CHECK (policy_version IN (1, 3))
            """)
            db.execute("INSERT INTO schema_migrations VALUES (%s)", (SCHEMA_VERSION,))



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


def status():
    validate_mode()
    state = {"application": "polysia", "environment": os.getenv("POLYSIA_ENVIRONMENT_NAME"),
             "mode": "shadow", "live_enabled": False, "python": platform.python_version(),
             "release": installed_release()}
    try:
        with database() as db:
            db.execute("SET TRANSACTION READ ONLY")
            revision = db.execute("SELECT max(version) FROM schema_migrations").fetchone()[0]
            state.update(database=db.info.parameter_status("server_version"), schema=revision)
            if revision != SCHEMA_VERSION:
                return dict(state, ready=False, error="schema_mismatch")
    except psycopg.errors.UndefinedTable:
        return dict(state, ready=False, error="schema_missing")
    except psycopg.Error:
        return dict(state, ready=False, error="database_unavailable")
    return dict(state, ready=True)


def write_probe(probe_id):
    with connect() as db:
        db.execute("INSERT INTO foundation_probes (id) VALUES (%s)", (probe_id,))


def verify_probe(probe_id):
    failed_id = uuid4()
    try:
        with connect() as db:
            db.execute("INSERT INTO foundation_probes (id) VALUES (%s)", (failed_id,))
            db.execute("INSERT INTO foundation_probes (id) VALUES (%s)", (probe_id,))
    except psycopg.errors.UniqueViolation as exc:
        sqlstate = exc.sqlstate
    else:
        raise RuntimeError("The committed probe did not survive the database restart.")
    with connect() as db:
        found = db.execute(
            "SELECT id FROM foundation_probes WHERE id IN (%s, %s)", (probe_id, failed_id)
        ).fetchall()
        if found != [(probe_id,)]:
            raise RuntimeError("The failed transaction changed committed data.")
        db.execute("DELETE FROM foundation_probes WHERE id = %s", (probe_id,))
    return {"probe": str(probe_id), "survived_restart": True, "failed_write_sqlstate": sqlstate,
            "partial_write_rolled_back": True}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    for action in ("migrate", "status"):
        commands.add_parser(action)
    for action in ("write-probe", "verify-probe"):
        commands.add_parser(action).add_argument("id", type=UUID)
    args = parser.parse_args()
    validate_mode()
    match args.action:
        case "migrate":
            migrate()
            result = {"migration": SCHEMA_VERSION}
        case "status":
            result = status()
        case "write-probe":
            write_probe(args.id)
            result = {"committed": str(args.id)}
        case "verify-probe":
            result = verify_probe(args.id)
    print(json.dumps(result, sort_keys=True))
    return int(result.get("ready") is False)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except psycopg.Error as error:
        sys.exit(f"Database operation failed ({error.sqlstate or 'connection'}). Check service status and retry.")
    except (ValueError, RuntimeError) as error:
        sys.exit(str(error))
