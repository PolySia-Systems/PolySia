"""Compose the workspace schema only at installation and application startup."""

import sys

import psycopg

from polysia import discovery_schema, joint_shadow, shadow_store, watch_accounts
from polysia.foundation import database, validate_mode
from polysia.storage_schema import SCHEMA_VERSION


def initialize_schema():
    validate_mode()
    with database() as db:
        db.execute("SELECT pg_advisory_xact_lock(81074001)")
        if db.execute("SELECT to_regclass('public.schema_metadata')").fetchone()[0]:
            versions = [row[0] for row in db.execute("SELECT revision FROM public.schema_metadata")]
            if versions != [SCHEMA_VERSION]:
                raise RuntimeError(
                    "Unsupported workspace schema. Initialize a fresh database for this release."
                )
            return
        watch_accounts.create_schema(db)
        discovery_schema.create_schema(db)
        shadow_store.create_schema(db)
        joint_shadow.create_schema(db)
        db.execute("CREATE TABLE schema_metadata (revision integer PRIMARY KEY, instance_id uuid NOT NULL DEFAULT gen_random_uuid())")
        db.execute("INSERT INTO schema_metadata(revision) VALUES (%s)", (SCHEMA_VERSION,))


if __name__ == "__main__":
    if len(sys.argv) != 1:
        sys.exit("Usage: python -m polysia.initialize")
    try:
        initialize_schema()
    except psycopg.Error as error:
        sys.exit(f"Database operation failed ({error.sqlstate or 'connection'}). Check service status and retry.")
    except (ValueError, RuntimeError) as error:
        sys.exit(str(error))
