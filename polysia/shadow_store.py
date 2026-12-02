"""Shadow run snapshots, durable intent and append-only decision evidence."""

import re
from decimal import Decimal
from time import time_ns
from uuid import UUID, uuid4

from psycopg.types.json import Jsonb
from polysia.foundation import connect, validate_mode


def now_ms():
    return time_ns() // 1_000_000


def migrate(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS shadow_runs (
            id uuid PRIMARY KEY, config jsonb NOT NULL, state jsonb NOT NULL
        )
    """)
    db.execute("""
        CREATE TABLE IF NOT EXISTS shadow_journal (
            seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
            run_id uuid NOT NULL REFERENCES shadow_runs, kind text NOT NULL,
            occurred_ms bigint NOT NULL, evidence jsonb NOT NULL
        )
    """)
    db.execute("CREATE INDEX IF NOT EXISTS shadow_journal_run ON shadow_journal(run_id, seq)")
    db.execute("""
        CREATE TABLE IF NOT EXISTS shadow_observations (
            run_id uuid NOT NULL REFERENCES shadow_runs, source_id text NOT NULL,
            event jsonb NOT NULL, PRIMARY KEY (run_id, source_id)
        )
    """)
    db.execute("""
        CREATE TABLE IF NOT EXISTS shadow_intents (
            id uuid PRIMARY KEY, run_id uuid NOT NULL REFERENCES shadow_runs,
            seq bigint GENERATED ALWAYS AS IDENTITY, asset text NOT NULL,
            intent jsonb NOT NULL, result jsonb
        )
    """)
    db.execute("CREATE INDEX IF NOT EXISTS shadow_intents_run ON shadow_intents(run_id, asset, seq)")


def append(db, run_id, kind, when, details):
    db.execute("INSERT INTO shadow_journal(run_id, kind, occurred_ms, evidence) VALUES (%s,%s,%s,%s)",
               (run_id, kind, when, Jsonb(details)))


def save(db, run_id, state):
    db.execute("UPDATE shadow_runs SET state=%s WHERE id=%s", (Jsonb(state), run_id))


def read(db, run_id, *, locked=False):
    row = db.execute("SELECT config,state FROM shadow_runs WHERE id=%s" + (" FOR UPDATE" if locked else ""),
                     (run_id,)).fetchone()
    if not row:
        raise ValueError("Shadow run not found")
    return row


def create(db, *, leader, budget, entry, policy, source, start_ms, draft=None):
    validate_mode()
    if not re.fullmatch(r"0x[0-9a-f]{40}", leader) or policy not in (1, 2):
        raise ValueError("A single wallet and a supported policy are required")
    if source not in ("public", "replay") or (source == "public" and policy != 1):
        raise ValueError("Public runs support saved v1 drafts; v2 copied-lot reductions require replay inputs")
    if not all(n.is_finite() and 0 < n <= Decimal("1000000") and n == n.quantize(Decimal(".01"))
               for n in (entry, budget)) or entry > budget:
        raise ValueError("Require 0.01 <= fixed entry <= budget <= 1000000 USD")
    run_id = uuid4()
    config = dict(leader=leader, budget=str(budget), entry=str(entry), policy=policy,
                  mode="shadow", source=source, draft=draft, start_ms=start_ms,
                  fee_model="assumed 1% of gross notional in simulated USD, rounded up to 0.000001",
                  settlement_model="modeled cash return after 60 seconds",
                  capacity=dict(leaders=1, max_observations=512, max_intents=64, pending_orders=1),
                  adverse_deviation="zero versus leader fill price", slippage="IOC limit at executable top of book",
                  latency_limit_ms=30000, allocation="independent simulated USD, unleveraged",
                  risk="entire allocated stake at risk", model_version=1, engine_version="2.0.0rc10", sdk_version="0.21.0")
    state = dict(cash=str(budget), reserved="0", fees="0", lots={}, receivables=[],
                 cursor_ms=start_ms, floor_ms=start_ms, paused=False, gap=False,
                 pending=None, last_poll_ms=None)
    db.execute("INSERT INTO shadow_runs VALUES (%s,%s,%s)", (run_id, Jsonb(config), Jsonb(state)))
    append(db, run_id, "activated", start_ms, config)
    return run_id


def activate_draft(draft_id, revision):
    with connect() as db:
        row = db.execute("SELECT revision,address,budget_usd,entry_usd,policy_version,name "
                         "FROM discovery_drafts WHERE id=%s FOR SHARE", (UUID(draft_id),)).fetchone()
        if not row or row[0] != revision:
            raise ValueError("Draft missing or revised; reload its preview before activation")
        return create(db, leader=row[1], budget=row[2], entry=row[3], policy=row[4], source="public",
                      start_ms=now_ms(), draft={"id": draft_id, "revision":revision, "name":row[5]})
