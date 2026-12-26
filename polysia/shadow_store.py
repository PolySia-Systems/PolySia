"""Shadow run snapshots, durable intent and append-only decision evidence."""

import re
from decimal import Decimal
from time import time_ns
from typing import NamedTuple
from uuid import UUID, uuid4

from psycopg.types.json import Jsonb
from polysia.strategy_policy import EXIT_ON_LATER_SALE, EXIT_POLICIES, affordable
from polysia.foundation import connect, control_stamp, database_instance, required_package_version, validate_mode
from polysia.strategy_terms import review_stamp, terms_id
from polysia.shadow_capacity import sale_capacity
from polysia.pricing import MAX_DELAY_MS, MAX_INTENTS


POLL_INTERVAL_MS = 10_000
FEE_MODEL = "assumed 1% of gross notional in simulated USD, rounded up to 0.000001"
SETTLEMENT_MODEL = "modeled cash return after 60 seconds"
SETTLEMENT_MS = 60_000


def now_ms():
    return time_ns() // 1_000_000


def remaining_poll_ms(state, started):
    previous = state.get("last_attempt_ms")
    return 0 if previous is None else max(0, previous + POLL_INTERVAL_MS - started)


def create_schema(db):
    db.execute("""
        CREATE TABLE shadow_runs (
            id uuid PRIMARY KEY, config jsonb NOT NULL, state jsonb NOT NULL
        )
    """)
    db.execute("""
        CREATE TABLE shadow_journal (
            seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
            run_id uuid NOT NULL REFERENCES shadow_runs, kind text NOT NULL,
            occurred_ms bigint NOT NULL, evidence jsonb NOT NULL
        )
    """)
    db.execute("CREATE INDEX shadow_journal_run ON shadow_journal(run_id, seq)")
    db.execute("""
        CREATE TABLE shadow_observations (
            run_id uuid NOT NULL REFERENCES shadow_runs, source_id text NOT NULL,
            event jsonb NOT NULL, PRIMARY KEY (run_id, source_id)
        )
    """)
    db.execute("""
        CREATE TABLE shadow_intents (
            id uuid PRIMARY KEY, run_id uuid NOT NULL REFERENCES shadow_runs,
            seq bigint GENERATED ALWAYS AS IDENTITY, asset text NOT NULL,
            intent jsonb NOT NULL, result jsonb
        )
    """)
    db.execute("CREATE INDEX shadow_intents_run ON shadow_intents(run_id, asset, seq)")


def append(db, run_id, kind, when, details):
    db.execute("INSERT INTO shadow_journal(run_id, kind, occurred_ms, evidence) VALUES (%s,%s,%s,%s)",
               (run_id, kind, when, Jsonb(details)))


def save(db, run_id, state):
    db.execute("UPDATE shadow_runs SET state=%s WHERE id=%s", (Jsonb(state), run_id))


class RunMissing(ValueError):
    pass


def read(db, run_id, *, locked=False, permit=None):
    row = db.execute("SELECT config,state FROM shadow_runs WHERE id=%s" + (" FOR UPDATE" if locked else ""),
                     (run_id,)).fetchone()
    if not row:
        raise RunMissing("Shadow run not found")
    if locked and ("research" in row[0] or permit is not None):
        if permit is None or row[0].get("research") != permit.identity:
            raise ValueError("This recording belongs to a bounded research grant.")
        permit.check(db)
    return row


def create(db, *, leader, budget, entry, policy, source, start_ms, draft=None, sizing=None, rules=None,
           reference_run=None, permit=None):
    validate_mode()
    if not re.fullmatch(r"0x[0-9a-f]{40}", leader) or policy not in EXIT_POLICIES:
        raise ValueError("A single wallet and a supported policy are required")
    if source not in ("public", "replay"):
        raise ValueError("Choose public observation or a recorded replay")
    if not all(n.is_finite() and 0 < n <= Decimal("1000000") and n == n.quantize(Decimal(".01"))
               for n in (entry, budget)) or not affordable(entry, budget):
        raise ValueError("Require 0.01 <= entry ceiling <= budget <= 1000000 USD")
    run_id = uuid4()
    config = dict(leader=leader, budget=format(budget, "f"), entry=format(entry, "f"), policy=policy,
                  mode="shadow", source=source, draft=draft, start_ms=start_ms,
                  fee_model=FEE_MODEL, settlement_model=SETTLEMENT_MODEL,
                  capacity=dict(leaders=1, max_observations=512, max_intents=MAX_INTENTS, pending_orders=1),
                  adverse_deviation="zero versus leader fill price", slippage="IOC limit at executable top of book",
                  latency_limit_ms=MAX_DELAY_MS, allocation="independent simulated USD, unleveraged",
                  risk="entire allocated stake at risk", book_model="L1_MBP",
                  engine_version=required_package_version("nautilus-trader"),
                  sdk_version=required_package_version("polymarket-client"))
    if permit is not None:
        if source != "replay" or policy != "hold_to_resolution" or draft is not None:
            raise ValueError("Research requires an independent local recording.")
        config["research"] = permit.identity
    if reference_run is not None:
        reference, _ = read(db, reference_run)
        if reference.get("research", {}).get("search") != config.get("research", {}).get("search"):
            raise ValueError("Use a reference from the same scope.")
        if (source != "replay" or sizing or reference.get("sizing",{}).get("mode") != "mirror"
                or any(reference.get(k)!=config[k] for k in ("leader","start_ms","policy","source","mode"))
                or any(Decimal(reference[k])!=Decimal(config[k]) for k in ("budget","entry"))):
            raise ValueError("Choose a mirror replay for this wallet, start time, policy, budget and entry.")
        config["reference_run"] = str(reference_run)
    if rules is not None:
        raise ValueError("Independent runs do not support advanced rules. Use Shared supplied Replay.")
    if sizing is not None:
        from polysia.strategy_models import CopySize
        from polysia.strategy_policy import supplied_only
        config["sizing"] = CopySize.model_validate(sizing).model_dump(exclude_unset=True)
        if source == "public" and supplied_only(config):
            raise ValueError("Share sizing requires a recorded source")
    if policy == EXIT_ON_LATER_SALE:
        config.update(book_model="L2_MBP", capacity=sale_capacity(),
                      exit_rule="Request the remaining copied shares on a strictly later eligible sale of this outcome.")
    state = dict(cash=format(budget, "f"), reserved="0", fees="0", lots={}, receivables=[],
                 cursor_ms=start_ms, floor_ms=start_ms, paused=False, gap=False,
                 pending=None, last_poll_ms=None, supervised=False, generation=0, last_attempt_ms=None)
    if policy == EXIT_ON_LATER_SALE:
        state["admission"] = dict(window=0, observations=0, bytes=0, entries=0, omitted_deliveries=0)
    db.execute("INSERT INTO shadow_runs VALUES (%s,%s,%s)", (run_id, Jsonb(config), Jsonb(state)))
    append(db, run_id, "activated", start_ms, config)
    return run_id


class ObsoletePoll(RuntimeError):
    """The subscription was removed or replaced while data was in flight."""


class PollOwner(NamedTuple):
    subscription: int | None
    token: str


def check_generation(state, generation):
    if isinstance(generation, PollOwner):
        if state.get("poll_token") != generation.token:
            raise ObsoletePoll("A newer poll owns this run")
        generation = generation.subscription
    if generation is not None and (not state.get("supervised") or state.get("generation") != generation):
        raise ObsoletePoll("This polling generation was stopped")


class ReaderLimit(ValueError):
    """The locked workspace cannot admit this subscription."""


READER_LIMIT = 2


def reader_snapshot(db):
    """Same statement and slot accounting for inspection and locked admission."""
    rows = db.execute("""
        SELECT id,'independent',1,(state->>'last_poll_ms')::bigint
          FROM shadow_runs WHERE state->>'supervised'='true'
        UNION ALL
        SELECT id,'joint_shadow_forward',(config->>'reader_slots')::int,(state->>'last_poll_ms')::bigint
          FROM shadow_shared_accounts
         WHERE state->>'supervised'='true' AND config->>'mode'='joint_shadow_forward'
        ORDER BY 1 LIMIT %s
    """, (READER_LIMIT + 1,)).fetchall()
    if any(slots not in (1, 2) for _, _, slots, _ in rows) or sum(row[2] for row in rows) > READER_LIMIT:
        raise ValueError("Inconsistent supervised reader state")
    return dict(observed_ms=now_ms(), limit=READER_LIMIT, occupied=sum(row[2] for row in rows),
                holders=[dict(target=str(key), mode=mode, slots=slots, last_poll_ms=poll)
                         for key, mode, slots, poll in rows])


def reserve_subscription_slots(db, requested):
    """Caller holds the workspace subscription advisory lock."""
    if reader_snapshot(db)["occupied"] + requested > READER_LIMIT:
        raise ReaderLimit("Two supervised public wallet readers fit this workspace. Check the current holders.")


def control_version(db, run_id, state):
    sequence = db.execute("""
        SELECT max(seq) FROM shadow_journal WHERE run_id=%s AND kind IN
        ('activated','pause','resume','gap','subscription_started','subscription_stopped','restored_paused')
    """, (run_id,)).fetchone()[0]
    facts = {key: state.get(key) for key in ("generation", "supervised", "paused", "gap", "floor_ms",
                                            "capacity_reached", "intent_limit", "disputes",
                                            "interrupted_ms", "recovered_ms")}
    return control_stamp(db, "independent", run_id, [sequence, facts])


def check_control(db, run_id, state, expected):
    if expected is not None and expected != control_version(db, run_id, state):
        raise ValueError("Control state changed. Inspect the current run before continuing.")


def cancel_unsent(db, run_id, state, reason, when, *, include_sale=False):
    pending = state["pending"]
    if pending is None:
        return
    row = db.execute("SELECT intent FROM shadow_intents WHERE id=%s", (pending,)).fetchone()
    intent = row[0]
    if intent["side"] != "BUY" and not include_sale:
        return
    db.execute("UPDATE shadow_intents SET result=%s WHERE id=%s",
               (Jsonb(dict(suppressed=reason)), pending))
    state.update(pending=None, reserved="0")
    kind = "unsent_entry_suppressed" if intent["side"] == "BUY" else "unsent_sale_suppressed"
    append(db, run_id, kind, when, dict(intent_id=pending, reason=reason))


def set_subscription(db, run_id, enabled, *, expected=None):
    db.execute("SELECT pg_advisory_xact_lock(81074021)")
    cfg, state = read(db, run_id, locked=True)
    check_control(db, run_id, state, expected)
    if cfg["source"] != "public":
        raise ValueError("Supervision requires a public Shadow run")
    if bool(state.get("supervised")) == enabled:
        return state
    if enabled:
        reserve_subscription_slots(db, 1)
    when = now_ms()
    if not enabled:
        cancel_unsent(db, run_id, state, "subscription removed", when)
        state["paused"] = True
    state.update(supervised=enabled, generation=state.get("generation", 0) + 1, last_attempt_ms=None, poll_token=None,
                 floor_ms=max(state["floor_ms"], when))
    save(db, run_id, state)
    append(db, run_id, "subscription_started" if enabled else "subscription_stopped", when,
           dict(generation=state["generation"], paused=state["paused"]))
    return state


def subscribe(run_id, enabled, *, expected=None, receipt=False):
    validate_mode()
    with connect() as db:
        state = set_subscription(db, run_id, enabled, expected=expected)
        return control_version(db, run_id, state) if receipt else state


def activate_draft(draft_id, revision, *, review, supervised=False):
    validate_mode()
    draft_id = str(UUID(str(draft_id)))
    with connect() as db:
        db.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s,7302))", (draft_id,))
        row = db.execute("SELECT revision,address,budget_usd,entry_usd,policy,name,sizing,rules "
                         "FROM discovery_drafts WHERE id=%s FOR SHARE", (draft_id,)).fetchone()
        if not row or row[0] != revision:
            raise ValueError("Draft missing or revised; reload its preview before activation")
        draft = dict(id=draft_id, revision=row[0], address=row[1], budget_usd=format(row[2], "f"),
                     entry_usd=format(row[3], "f"), policy=row[4], name=row[5])
        if row[6] is not None:
            draft["sizing"] = row[6]
        if row[7] is not None:
            draft["rules"] = row[7]
        from polysia.strategy_policy import supplied_only
        if supplied_only(draft):
            raise ValueError("Public activity lacks the required action or market evidence. Use supplied Replay.")
        action = "activate_supervised" if supervised else "activate"
        if review != review_stamp(database_instance(db), action, draft, terms_id(draft)):
            raise ValueError("Review this saved revision again before activation")
        existing = db.execute("SELECT id FROM shadow_runs WHERE config->>'source'='public' "
                              "AND config->'draft'->>'id'=%s AND config->'draft'->>'revision'=%s "
                              "ORDER BY (config->>'start_ms')::bigint,id LIMIT 1", (draft_id, str(revision))).fetchone()
        if existing:
            return existing[0]
        run_id = create(db, leader=row[1], budget=row[2], entry=row[3], policy=row[4], source="public",
                        start_ms=now_ms(), sizing=row[6], rules=row[7], draft={"id": draft_id, "revision":revision, "name":row[5]})
        if supervised:
            set_subscription(db, run_id, True)
        return run_id
