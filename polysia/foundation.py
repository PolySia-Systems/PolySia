"""M0 schema, read-only readiness and isolated persistence probes."""

import argparse
from weakref import finalize
from functools import cache
from importlib.metadata import PackageNotFoundError, version
import json
import os
from pathlib import Path
import platform
import re
import sys
from uuid import UUID, uuid4

import psycopg


SCHEMA_VERSION = 2

# Match the columns used by installed workspace queries. Readiness inspects
# PostgreSQL's catalog only, without scanning any workspace or financial rows.
REQUIRED_COLUMNS = {
    "schema_migrations": dict(version="integer"),
    "foundation_probes": dict(id="uuid", created_at="timestamp with time zone"),
    "discovery_selections": dict(address="text", name="text", evidence="jsonb",
                                 saved_at="timestamp with time zone"),
    "discovery_drafts": dict(id="uuid", revision="integer", address="text", name="text",
                             budget_usd="numeric(10,2)", entry_usd="numeric(10,2)",
                             policy_version="integer", updated_at="timestamp with time zone"),
    "discovery_settings": dict(singleton="boolean", period="text", revision="integer"),
    "watched_wallets": dict(id="uuid", address="text", label="text"),
    "shadow_runs": dict(id="uuid", config="jsonb", state="jsonb"),
    "shadow_journal": dict(seq="bigint", run_id="uuid", kind="text", occurred_ms="bigint", evidence="jsonb"),
    "shadow_observations": dict(run_id="uuid", source_id="text", event="jsonb"),
    "shadow_intents": dict(id="uuid", run_id="uuid", seq="bigint", asset="text", intent="jsonb", result="jsonb"),
    "shadow_joint_replays": dict(id="uuid", request="jsonb", config="jsonb", state="jsonb"),
}


# Keys used by workspace upserts, single-row lookups, replay ordering and deduplication.
REQUIRED_KEYS = {
    ("schema_migrations", ("version",)),
    ("foundation_probes", ("id",)),
    ("discovery_selections", ("address",)),
    ("discovery_drafts", ("id",)),
    ("discovery_settings", ("singleton",)),
    ("watched_wallets", ("id",)),
    ("watched_wallets", ("address",)),
    ("shadow_runs", ("id",)),
    ("shadow_journal", ("seq",)),
    ("shadow_observations", ("run_id", "source_id")),
    ("shadow_intents", ("id",)),
    ("shadow_joint_replays", ("id",)),
}

CONFLICT_KEYS = {
    ("discovery_selections", ("address",)),
    ("discovery_drafts", ("id",)),
    ("discovery_settings", ("singleton",)),
    ("watched_wallets", ("address",)),
}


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
    from polysia import discovery_schema, joint_shadow, shadow_store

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
        discovery_schema.migrate(db)
        shadow_store.migrate(db)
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
                SELECT array_agg(version ORDER BY version),
                       EXISTS (SELECT FROM public.discovery_settings WHERE singleton)
                FROM public.schema_migrations
            """).fetchone()
            state["schema"] = versions[-1] if versions else None
            if versions != [1, SCHEMA_VERSION]:
                return dict(state, ready=False, error="schema_mismatch")
            if not db.execute("""SELECT EXISTS (SELECT FROM pg_constraint
                    WHERE conrelid='public.discovery_drafts'::regclass
                    AND conname='discovery_drafts_policy_version_check' AND convalidated
                    AND pg_get_expr(conbin,conrelid)='(policy_version = ANY (ARRAY[1, 3]))')""").fetchone()[0]:
                return dict(state, ready=False, error="schema_incompatible", components=["discovery_drafts"])
            if not has_settings:
                return dict(state, ready=False, error="schema_uninitialized", components=["discovery_settings"])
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
