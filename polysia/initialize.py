"""Compose the workspace schema only at installation and application startup."""

import os
import sys
from uuid import UUID

import psycopg
from psycopg.types.json import Jsonb

from polysia import discovery_schema, joint_shadow, shadow_store, wallet_bookmarks
from polysia.foundation import database, storage_status, require_nontrading
from polysia.storage_schema import DEFAULT_READ_CAPS, INTENT_SCOPE, OWNER_CONTROLS, SCHEMA_VERSION, SETTINGS_RECORD


def initialize_schema(*, upgrade=False):
    setup = os.getenv("POLYSIA_SETUP_ID")
    if setup:
        instance = UUID(os.getenv("POLYSIA_SETUP_INSTANCE", ""))
        command = UUID(setup)
    with database() as db:
        db.execute("SELECT pg_advisory_xact_lock(81074001)")
        if db.execute("SELECT to_regclass('public.schema_metadata')").fetchone()[0]:
            if setup and db.execute("""SELECT FROM schema_metadata WHERE instance_id=%s
                    AND send_state='halted' AND send_revision=1 AND send_command=%s""",
                    (instance, command)).fetchone() is None:
                raise RuntimeError("The original installation identity and hold are required.")
            if upgrade:
                require_nontrading()
                # Only on a stopped, protected copy. Never upgrade from normal startup.
                versions = db.execute("SELECT revision FROM schema_metadata FOR UPDATE").fetchall()
                source = 14 if upgrade is True else upgrade
                if source not in (14, 15) or versions != [(source,)]:
                    raise RuntimeError("The offline transition requires the selected source schema.")
                db.execute("LOCK TABLE account_access, execution_accounts, execution_intents IN ACCESS EXCLUSIVE MODE NOWAIT")
                if db.execute("""SELECT 1 FROM execution_accounts WHERE NOT stopped
                              UNION ALL SELECT 1 FROM execution_intents
                              WHERE status NOT IN ('closed','withheld') OR reserve<>0 LIMIT 1""").fetchone():
                    raise RuntimeError("Stop execution and reconcile existing work before upgrading.")
                if source == 14:
                    db.execute(INTENT_SCOPE)
                db.execute(SETTINGS_RECORD)
                db.execute(OWNER_CONTROLS)
                db.execute("""UPDATE discovery_settings SET preferences =
                    '{"operations_refresh":"normal"}'::jsonb || preferences""")
                db.execute("UPDATE schema_metadata SET revision=%s, send_state='halted'", (SCHEMA_VERSION,))
            if not storage_status(db)["ready"]:
                raise RuntimeError(
                    "Unsupported or incomplete workspace. Check the matching release and recovery tools."
                )
            return
        require_nontrading()
        if upgrade:
            raise RuntimeError("A previous workspace is required for the offline transition.")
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
            CREATE TABLE read_changes(reference uuid PRIMARY KEY, revision integer NOT NULL, evidence jsonb NOT NULL)
        """)
        db.execute(INTENT_SCOPE)
        db.execute("INSERT INTO read_policy VALUES (true,0,%s,'{}',false)", (Jsonb(DEFAULT_READ_CAPS),))
        wallet_bookmarks.create_schema(db)
        shadow_store.create_schema(db)
        joint_shadow.create_schema(db)
        db.execute("CREATE TABLE schema_metadata (revision integer PRIMARY KEY, instance_id uuid NOT NULL DEFAULT gen_random_uuid())")
        db.execute(OWNER_CONTROLS)
        if setup:
            # The first committed schema already belongs to this attempt and cannot spend.
            db.execute("""INSERT INTO schema_metadata
                (revision,instance_id,send_state,send_revision,send_command,send_since)
                VALUES (%s,%s,'halted',1,%s,floor(extract(epoch FROM clock_timestamp())*1000)::bigint)""",
                (SCHEMA_VERSION, instance, command))
        else:
            db.execute("INSERT INTO schema_metadata(revision) VALUES (%s)", (SCHEMA_VERSION,))


if __name__ == "__main__":
    if sys.argv[1:] not in ([], ["--upgrade-from-14"], ["--upgrade-from-15"]):
        sys.exit("Usage: python -m polysia.initialize [--upgrade-from-14 | --upgrade-from-15]")
    try:
        initialize_schema(upgrade=int(sys.argv[1].split("-")[-1]) if sys.argv[1:] else False)
    except psycopg.Error as error:
        sys.exit(f"Database operation failed ({error.sqlstate or 'connection'}). Check service status and retry.")
    except (ValueError, RuntimeError) as error:
        sys.exit(str(error))
