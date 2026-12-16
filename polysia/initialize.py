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
        discovery_schema.create_schema(db)
        db.execute("""
            CREATE TABLE account_access (
                operation uuid PRIMARY KEY, lifetime uuid NOT NULL, wallet text NOT NULL,
                actor text NOT NULL, evidence jsonb NOT NULL
            );
            CREATE INDEX account_subject ON account_access(lifetime, actor, wallet);
            CREATE TABLE execution_accounts (
                wallet text PRIMARY KEY CHECK (wallet ~ '^0x[0-9a-f]{40}$'),
                lifetime uuid NOT NULL, owner_ref text NOT NULL,
                revision bigint NOT NULL CHECK (revision>0), policy jsonb NOT NULL,
                paused boolean NOT NULL, generation bigint NOT NULL CHECK (generation>0),
                stopped boolean NOT NULL, CHECK (policy->>'environment'='isolated')
            );
            CREATE TABLE execution_intents (
                id uuid PRIMARY KEY, wallet text NOT NULL REFERENCES execution_accounts(wallet),
                draft uuid NOT NULL REFERENCES discovery_drafts(id), source_action text NOT NULL,
                status text NOT NULL CHECK (status IN ('reserved','withheld','uncertain','partial','settling','closed','disputed')),
                reserve numeric(24,6) NOT NULL CHECK(reserve>=0), approved jsonb NOT NULL,
                UNIQUE (wallet, draft, source_action)
            );
            CREATE TABLE execution_events (
                seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
                wallet text NOT NULL REFERENCES execution_accounts(wallet),
                intent uuid REFERENCES execution_intents(id), reference text NOT NULL,
                booked_at timestamptz NOT NULL DEFAULT clock_timestamp(), evidence jsonb NOT NULL,
                UNIQUE(wallet, reference)
            );
            CREATE TABLE read_policy (
                singleton boolean PRIMARY KEY CHECK(singleton), revision integer NOT NULL CHECK(revision>=0),
                caps jsonb NOT NULL, traffic jsonb NOT NULL, held boolean NOT NULL
            );
            INSERT INTO read_policy VALUES (true,0,'{"concurrency":null,"budget":null}','{}',false);
            CREATE TABLE read_changes(reference uuid PRIMARY KEY, revision integer NOT NULL, evidence jsonb NOT NULL)
        """)
        watch_accounts.create_schema(db)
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
