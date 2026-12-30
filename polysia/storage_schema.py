"""Identity and catalog requirements for directly initialized workspace storage."""

from polysia.search_contract import (
    ATTEMPTS_PER_CHECK, MAX_ATTEMPTS, MAX_CYCLES, MAX_MINUTES, MAX_RUNS, METHOD,
    MINUTES_PER_ADDITIONAL_CHECK, MIN_RUNS, SCHEDULED_CYCLES, SEED,
)
from polysia.strategy_policy import EXIT_POLICIES, HOLD_TO_RESOLUTION

SCHEMA_VERSION = 16

SETTINGS_RECORD = """
ALTER TABLE discovery_settings ADD COLUMN change_record jsonb
    CHECK (change_record IS NULL OR jsonb_typeof(change_record)='object');
"""

OWNER_CONTROLS = """
CREATE INDEX execution_pending ON execution_intents(wallet, id)
    WHERE status IN ('reserved','uncertain','partial','settling','disputed');
ALTER TABLE schema_metadata
    ADD COLUMN send_state text NOT NULL DEFAULT 'open' CHECK(send_state IN ('open','entries_paused','halted')),
    ADD COLUMN send_revision bigint NOT NULL DEFAULT 0 CHECK(send_revision>=0),
    ADD COLUMN send_command uuid,
    ADD COLUMN send_since bigint NOT NULL DEFAULT 0 CHECK(send_since>=0);
"""

# Revision 14 stored raw source IDs under a non-null draft. Keep those IDs and
# the original approval JSON unchanged. A manual instruction has no draft or leader.
INTENT_SCOPE = """
ALTER TABLE account_access ADD COLUMN activity jsonb
    CHECK(activity IS NULL OR (jsonb_typeof(activity)='object' AND activity->>'wallet'=wallet) IS TRUE),
    ADD COLUMN archived boolean NOT NULL DEFAULT false
    CHECK(NOT archived OR (activity IS NULL AND evidence->>'status'='revoked') IS TRUE);
CREATE TABLE account_history (
    origin uuid NOT NULL REFERENCES account_access(operation) ON DELETE CASCADE,
    reference text NOT NULL, version bigint NOT NULL CHECK(version>0),
    occurred bigint NOT NULL, observed timestamp with time zone NOT NULL,
    event jsonb NOT NULL CHECK((event->>'reference'=reference) IS TRUE),
    current boolean NOT NULL, scan uuid,
    PRIMARY KEY (origin,reference,version)
);
CREATE UNIQUE INDEX current_movement ON account_history(origin,reference) WHERE current;
CREATE INDEX history_page ON account_history(origin,occurred DESC,reference) WHERE current;
CREATE INDEX history_changes ON account_history(origin,observed DESC,reference) WHERE version>1;
ALTER TABLE execution_accounts DROP CONSTRAINT execution_accounts_policy_check,
    ADD CONSTRAINT execution_permission CHECK ((
        policy->>'wallet'=wallet AND policy->>'network'='Polygon'
        AND policy->>'environment' IN ('isolated','provider')
        AND jsonb_typeof(policy->'strategies')='object'
        AND policy->>'session'<>'' AND policy->>'signer'<>''
        AND policy->>'reference'<>''
    ) IS TRUE);
ALTER TABLE execution_intents
    DROP CONSTRAINT execution_intents_wallet_draft_source_action_key,
    ALTER COLUMN draft DROP NOT NULL,
    ADD COLUMN claim_scope text GENERATED ALWAYS AS (
        CASE WHEN draft IS NULL THEN 'manual'
        ELSE 'copy/' || draft::text || '/' || lower(approved#>>'{venue,signal,leader}') END
    ) STORED NOT NULL,
    ADD CONSTRAINT execution_identity CHECK ((
        approved->>'wallet'=wallet AND approved#>>'{subject,wallet}'=wallet
        AND approved#>>'{order,id}'=id::text
        AND source_action=approved->>'source_action' AND source_action<>''
        AND approved->>'environment' IN ('isolated','provider')
        AND CASE WHEN draft IS NULL THEN
            approved->>'origin'='manual' AND approved#>>'{instruction,id}'=source_action
            AND source_action ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
            AND approved#>>'{instruction,wallet}'=wallet
            AND NOT (approved ?| ARRAY['draft','terms','leader','opening'])
            AND (approved#>'{venue,signal}') IS NULL
        ELSE
            coalesce(approved->>'origin','copy')='copy' AND NOT (approved ? 'instruction')
            AND draft::text=approved->>'draft' AND draft::text=approved#>>'{terms,id}'
            AND approved#>>'{terms,address}'=approved#>>'{venue,signal,leader}'
            AND approved#>>'{venue,signal,id}'=source_action
            AND approved#>>'{venue,signal,leader}' ~ '^0x[0-9a-fA-F]{40}$'
        END
    ) IS TRUE),
    ADD CONSTRAINT execution_occurrence UNIQUE (wallet, claim_scope, source_action)
"""
HISTORY_REFS = "SELECT unnest(parts) FROM public.discovery_history"
DEFAULT_PREFERENCES = dict(budget_usd="50.00", entry_usd="5.00", policy=HOLD_TO_RESOLUTION,
                           appearance="system", time_zone="UTC", table_spacing="auto", operations_refresh="normal")
DEFAULT_READ_CAPS = dict(concurrency=None, budget=None)

# Correlated with discovery_searches AS s. Only immutable operation effects
# establish control. A worker pause pins its exact generation and usage until
# the next command. Joining an existing search confers no authority.
INVALID_SEARCH = f"""
s.scope->>'method' IS DISTINCT FROM '{METHOD}'
OR (jsonb_typeof(s.scope->'units')='number' AND (s.scope->>'units')::int BETWEEN {ATTEMPTS_PER_CHECK} AND {MAX_ATTEMPTS}
                   AND jsonb_typeof(s.scope->'cycles')='number' AND (s.scope->>'cycles')::int BETWEEN 1 AND {MAX_CYCLES}
                   AND jsonb_typeof(s.scope->'minutes')='number' AND (s.scope->>'minutes')::int BETWEEN 1 AND {MAX_MINUTES}
                   AND (s.scope->>'units')::int >= {ATTEMPTS_PER_CHECK}*(s.scope->>'cycles')::int
                   AND (s.scope->>'minutes')::int >= 1+{MINUTES_PER_ADDITIONAL_CHECK}*((s.scope->>'cycles')::int-1)) IS DISTINCT FROM true
OR (s.scope ? 'ceiling' AND
                   (jsonb_typeof(s.scope->'ceiling')='number' AND (s.scope->>'ceiling')::int
                       BETWEEN 0 AND (s.scope->>'units')::int) IS DISTINCT FROM true)
OR s.scope->>'seed' IS DISTINCT FROM '{SEED}'
OR (s.scope ? 'trial' AND (
    s.scope->'enrich'='true'::jsonb AND s.scope->'settlements'='true'::jsonb
    AND s.scope->'trial'=jsonb_build_object('policy','{HOLD_TO_RESOLUTION}',
        'max_runs',s.scope#>'{{trial,max_runs}}','budget_usd',s.scope#>'{{trial,budget_usd}}',
        'entry_usd',s.scope#>'{{trial,entry_usd}}')
    AND jsonb_typeof(s.scope#>'{{trial,max_runs}}')='number'
    AND (s.scope#>>'{{trial,max_runs}}') ~ '^[1-9][0-9]*$'
    AND (s.scope#>>'{{trial,max_runs}}')::numeric BETWEEN {MIN_RUNS} AND {MAX_RUNS}
    AND CASE WHEN jsonb_typeof(s.scope#>'{{trial,budget_usd}}')='string'
        AND jsonb_typeof(s.scope#>'{{trial,entry_usd}}')='string'
        AND (s.scope#>>'{{trial,budget_usd}}') ~ '^(0|[1-9][0-9]{{0,6}})[.][0-9]{{2}}$'
        AND (s.scope#>>'{{trial,entry_usd}}') ~ '^(0|[1-9][0-9]{{0,6}})[.][0-9]{{2}}$'
        THEN (s.scope#>>'{{trial,entry_usd}}')::numeric BETWEEN 0.01 AND (s.scope#>>'{{trial,budget_usd}}')::numeric
          AND (s.scope#>>'{{trial,budget_usd}}')::numeric <= 1000000
        ELSE false END
    ) IS DISTINCT FROM true)
OR (s.scope ? 'settlements' AND (s.scope->'settlements'<>'true'::jsonb
    OR (s.scope->>'units')::int<={ATTEMPTS_PER_CHECK}*(s.scope->>'cycles')::int))
OR (s.scope ? 'enrich' AND (jsonb_typeof(s.scope->'enrich')<>'boolean'
    OR (s.scope->'enrich'='true'::jsonb AND ((s.scope->>'cycles')::int<{SCHEDULED_CYCLES}
        OR (s.scope->>'units')::int<={ATTEMPTS_PER_CHECK}*(s.scope->>'cycles')::int))))
OR s.expires_ms IS DISTINCT FROM s.created_ms+60000::bigint*(s.scope->>'minutes')::int
OR NOT EXISTS (SELECT FROM public.discovery_requests r WHERE r.search_id=s.id AND r.reference=s.id)
OR EXISTS (SELECT FROM public.discovery_requests r
     CROSS JOIN LATERAL (SELECT r.request->'command' AS cmd,r.request->'applied' AS effect) e
     WHERE r.search_id=s.id AND (cmd->>'lifetime' IS DISTINCT FROM s.lifetime::text
        OR cmd->>'reference' IS DISTINCT FROM r.reference::text
        OR effect->>'lifetime' IS DISTINCT FROM s.lifetime::text
        OR effect->>'reference' IS DISTINCT FROM r.reference::text
        OR effect->>'search' IS DISTINCT FROM s.id::text
        OR effect->>'expires_ms' IS DISTINCT FROM s.expires_ms::text
        OR effect->'units' IS DISTINCT FROM s.scope->'units'
        OR effect->'cycles' IS DISTINCT FROM s.scope->'cycles'
        OR coalesce(effect->'enrich','false'::jsonb) IS DISTINCT FROM coalesce(s.scope->'enrich','false'::jsonb)
        OR effect->'settlements' IS DISTINCT FROM s.scope->'settlements'
        OR effect->'trial' IS DISTINCT FROM s.scope->'trial'
        OR effect->'minutes' IS DISTINCT FROM s.scope->'minutes'
        OR ((effect->>'generation')::int BETWEEN 1 AND s.generation
            AND (effect->>'used')::int BETWEEN 0 AND s.attempts
            AND (effect->>'completed')::int BETWEEN 0 AND s.cycles
            AND (effect->>'ceiling')::int BETWEEN 0 AND (s.scope->>'units')::int
            AND (CASE cmd->>'action'
                WHEN 'start' THEN cmd->'units'=effect->'units' AND cmd->'minutes'=effect->'minutes'
                    AND cmd->'cycles'=effect->'cycles' AND effect->>'phase' IN ('ready','running')
                    AND coalesce(cmd->'enrich','false'::jsonb)=coalesce(effect->'enrich','false'::jsonb)
                    AND (cmd->'settlements' IS NOT DISTINCT FROM effect->'settlements')
                    AND (cmd->'trial' IS NOT DISTINCT FROM effect->'trial')
                    AND effect->'ceiling'=effect->'units'
                    AND (r.reference<>s.id OR effect->>'phase'='ready')
                WHEN 'limit' THEN effect->>'phase'='paused' AND cmd->'ceiling'=effect->'ceiling'
                WHEN 'resume' THEN effect->>'phase'='ready'
                WHEN 'stop' THEN effect->>'phase'='stopped'
                ELSE false END)
            AND (cmd->>'action'='start' OR (cmd->>'search'=s.id::text
                AND (cmd->>'generation')::int+1=(effect->>'generation')::int))) IS DISTINCT FROM true))
OR EXISTS (
    -- Join receipts never transfer authority. Only the original start and
    -- subsequent controls can change the cap or release a paused worker.
    WITH changes AS (
        SELECT r.request->'pause' AS pause, r.request->'command'->>'action' AS action,
               (e->>'generation')::int AS gen, (e->>'ceiling')::int AS cap,
               (e->>'used')::int AS spent, (e->>'completed')::int AS done
        FROM public.discovery_requests r
        CROSS JOIN LATERAL (SELECT r.request->'applied' AS e) a
        WHERE r.search_id=s.id AND (r.reference=r.search_id OR r.request->'command'->>'action'<>'start')
    ), ordered AS (
        SELECT *, lag(action) OVER w AS prior, lag(cap) OVER w AS prior_cap,
               lag(gen) OVER w AS epoch, lag(spent) OVER w AS used, lag(done) OVER w AS completed,
               lead(gen) OVER w AS successor, lag(pause) OVER w AS prior_pause
        FROM changes WINDOW w AS (ORDER BY gen)
    )
    SELECT FROM ordered o
    WHERE (prior IS NULL AND (action<>'start' OR gen<>1 OR spent<>0 OR done<>0))
       OR (prior IS NOT NULL AND (gen<=epoch OR prior='stop' OR spent<used OR done<completed
           OR spent>greatest(used,prior_cap)
           OR (action<>'limit' AND cap<>prior_cap)
           OR ((gen=epoch+1 OR prior='limit') AND (spent<>used OR done<>completed))
           OR (prior='limit' AND gen<>epoch+1)
           OR (prior<>'limit' AND (done-completed>gen-epoch-1-(action='resume')::integer
               OR (action='resume' AND gen=epoch+2 AND spent<>used)))))
       OR (pause IS NOT NULL AND action NOT IN ('start','resume'))
       OR (prior_pause IS NOT NULL AND prior_pause IS DISTINCT FROM
           jsonb_build_array(gen-1,spent,done))
       OR (action='resume' AND prior<>'limit' AND prior_pause IS NULL)
       OR (action='resume' AND (spent>=cap OR done>=(s.scope->>'cycles')::int))
       OR (successor IS NULL AND (
           (s.phase<>'stopped' AND pause IS DISTINCT FROM
              CASE WHEN s.phase='paused' AND action IN ('start','resume')
                   THEN jsonb_build_array(s.generation,s.attempts,s.cycles) END)
           OR cap<>coalesce(s.scope->>'ceiling',s.scope->>'units')::int
           OR s.attempts>greatest(spent,cap)
           OR (action IN ('start','resume') AND s.generation>gen AND (
               s.cycles-done>s.generation-gen-(s.phase IN ('paused','stopped','running'))::integer
               OR (s.phase IN ('ready','complete') AND s.cycles=done)
               OR (s.phase='paused' AND s.reason='adjusted')
               OR (s.phase='paused' AND s.reason NOT IN ('storage','limit')
                   AND s.generation-gen<=1+s.cycles-done)
               OR (s.phase IN ('paused','stopped') AND s.generation=gen+1 AND s.attempts<>spent)))
           OR ((gen=s.generation OR action IN ('stop','limit'))
               AND (spent<>s.attempts OR done<>s.cycles))
           OR (s.phase='complete' AND s.cycles<>(s.scope->>'cycles')::int AND s.attempts<>cap)
           OR (s.phase IN ('ready','paused','running') AND s.cycles>=(s.scope->>'cycles')::int)
           OR (s.phase='ready' AND s.attempts>=cap)
           OR (gen=s.generation AND s.phase<>CASE action WHEN 'limit' THEN 'paused'
               WHEN 'stop' THEN 'stopped' ELSE 'ready' END)
           OR (gen<s.generation AND action IN ('stop','limit') AND s.phase<>'stopped'))))
"""

STRATEGY_CONSTRAINT = f"""
EXISTS (SELECT FROM pg_constraint
        WHERE conrelid='public.discovery_drafts'::regclass
          AND conname='discovery_drafts_policy_check' AND convalidated
          AND pg_get_expr(conbin,conrelid)=$policy$(policy = ANY (ARRAY[{", ".join(repr(p) + "::text" for p in EXIT_POLICIES)}]))$policy$)
"""

# Match the columns used by installed workspace queries.
REQUIRED_COLUMNS = {
    "discovery_flows": dict(search_id="uuid",identity="text",address="text",at_time="timestamp with time zone",
                            market="text",buy="boolean",quantity="numeric",price="numeric",fingerprint="text",ambiguous="boolean"),
    "discovery_history": dict(search_id="uuid", cycle="integer", revision="text", parts="text[]", record="jsonb"),
    "discovery_searches": dict(id="uuid", lifetime="uuid", scope="jsonb", generation="integer",
                               phase="text", reason="text", attempts="integer", cycles="integer",
                               created_ms="bigint", expires_ms="bigint", due_ms="bigint", lease_ms="bigint",
                               checkpoint="jsonb", published="jsonb"),
    "discovery_requests": dict(reference="uuid", search_id="uuid", request="jsonb"),
    "discovery_pages": dict(id="text", facts="jsonb"),
    "execution_accounts": dict(wallet="text", lifetime="uuid", owner_ref="text", revision="bigint", policy="jsonb",
                               paused="boolean", generation="bigint", stopped="boolean"),
    "execution_intents": dict(id="uuid", wallet="text", draft="uuid", claim_scope="text", source_action="text", status="text",
                              reserve="numeric(24,6)", approved="jsonb"),
    "execution_events": dict(seq="bigint", wallet="text", intent="uuid", reference="text",
                             booked_at="timestamp with time zone", evidence="jsonb"),
    "account_access": dict(operation="uuid", lifetime="uuid", wallet="text", actor="text", evidence="jsonb",
                           activity="jsonb", archived="boolean"),
    "account_history": dict(origin="uuid", reference="text", version="bigint", occurred="bigint",
                            observed="timestamp with time zone", event="jsonb", current="boolean", scan="uuid"),
    "read_policy": dict(singleton="boolean", revision="integer", caps="jsonb", traffic="jsonb", held="boolean"),
    "read_changes": dict(reference="uuid", revision="integer", evidence="jsonb"),
    "schema_metadata": dict(revision="integer", instance_id="uuid", send_state="text",
                            send_revision="bigint", send_command="uuid", send_since="bigint"),
    "discovery_selections": dict(address="text", name="text", evidence="jsonb",
                                 saved_at="timestamp with time zone", family="text",label="text",note="text",
                                 visible="boolean", revision="integer"),
    "discovery_observations": dict(id="text", family="text", address="text", kind="text", period="text",
                                   observed_at="timestamp with time zone", evidence="jsonb"),
    "discovery_drafts": dict(id="uuid", revision="integer", address="text", name="text",
                             budget_usd="numeric(10,2)", entry_usd="numeric(10,2)",
                             policy="text", sizing="jsonb", rules="jsonb", updated_at="timestamp with time zone"),
    "draft_receipts": dict(draft_id="uuid", revision="integer", reference="text", terms_id="text",
                           recorded_at="timestamp with time zone"),
    "discovery_settings": dict(singleton="boolean", period="text", revision="integer", preferences="jsonb", change_record="jsonb"),
    "watch_identities": dict(id="uuid"),
    "watched_wallets": dict(id="uuid", address="text", label="text", revision="integer"),
    "shadow_runs": dict(id="uuid", config="jsonb", state="jsonb"),
    "shadow_journal": dict(seq="bigint", run_id="uuid", kind="text", occurred_ms="bigint", evidence="jsonb"),
    "shadow_observations": dict(run_id="uuid", source_id="text", event="jsonb"),
    "shadow_intents": dict(id="uuid", run_id="uuid", seq="bigint", asset="text", intent="jsonb", result="jsonb"),
    "shadow_shared_accounts": dict(id="uuid", request="jsonb", config="jsonb", state="jsonb"),
}


# Keys used by workspace upserts, single-row lookups, replay ordering and deduplication.
REQUIRED_KEYS = {
    ("discovery_history", ("cycle","search_id")),
    ("discovery_flows", ("identity","search_id")),
    ("discovery_searches", ("id",)),
    ("discovery_requests", ("reference",)),
    ("discovery_pages", ("id",)),
    ("execution_accounts", ("wallet",)),
    ("execution_intents", ("id",)),
    ("execution_intents", ("claim_scope","source_action","wallet")),
    ("execution_events", ("seq",)),
    ("execution_events", ("reference","wallet")),
    ("account_access", ("operation",)),
    ("account_history", ("origin","reference","version")),
    ("read_policy", ("singleton",)),
    ("read_changes", ("reference",)),
    ("schema_metadata", ("revision",)),
    ("draft_receipts", ("draft_id", "revision")),
    ("draft_receipts", ("reference",)),
    ("discovery_selections", ("address","family")),
    ("discovery_observations", ("id",)),
    ("discovery_drafts", ("id",)),
    ("discovery_settings", ("singleton",)),
    ("watch_identities", ("id",)),
    ("watched_wallets", ("id",)),
    ("watched_wallets", ("address",)),
    ("shadow_runs", ("id",)),
    ("shadow_journal", ("seq",)),
    ("shadow_observations", ("run_id", "source_id")),
    ("shadow_intents", ("id",)),
    ("shadow_shared_accounts", ("id",)),
}

# A deferred duplicate can also be inferred for ON CONFLICT and break the upsert.
CONFLICT_KEYS = {
    ("execution_intents", ("claim_scope","source_action","wallet")),
    ("discovery_flows", ("identity","search_id")),
    ("discovery_pages", ("id",)),
    ("discovery_selections", ("address","family")),
    ("discovery_observations", ("id",)),
    ("discovery_drafts", ("id",)),
    ("discovery_settings", ("singleton",)),
    ("watched_wallets", ("address",)),
}

TABLES = tuple(sorted(REQUIRED_COLUMNS))

# Use the same catalog and singleton checks in health, startup, dump and psql
# restore. Only the three control rows need to be read on the readiness path.
_COLUMNS = ", ".join(repr((table, name, kind)) for table, columns in REQUIRED_COLUMNS.items()
                     for name, kind in columns.items())
_KEYS = ", ".join(f"('{table}', ARRAY{list(columns)}, {(table,columns) in CONFLICT_KEYS})"
                  for table, columns in sorted(REQUIRED_KEYS))

CATALOG_ISSUES = f"""
WITH tables AS (
    SELECT c.oid, c.relname::text AS name
    FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind='r' AND c.relname=ANY(ARRAY{list(TABLES)})
), required_columns(tab, col, kind) AS (VALUES {_COLUMNS}),
required_keys(tab, cols, upsert) AS (VALUES {_KEYS}),
usable AS (
    SELECT t.name, array_agg(a.attname::text ORDER BY a.attname::text COLLATE "C") AS cols,
           i.indimmediate
    FROM pg_catalog.pg_index i JOIN tables t ON t.oid=i.indrelid
    JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum, position)
      ON k.position <= i.indnkeyatts
    JOIN pg_catalog.pg_attribute a ON t.oid=a.attrelid AND a.attnum=k.attnum
    WHERE i.indisunique AND i.indisvalid AND i.indisready AND i.indislive
      AND i.indpred IS NULL AND i.indexprs IS NULL
    GROUP BY t.name, i.indexrelid, i.indimmediate
    HAVING bool_and(a.attnotnull)
)
SELECT DISTINCT tab, t.oid IS NULL AS missing
FROM required_columns r LEFT JOIN tables t ON r.tab=t.name
LEFT JOIN pg_catalog.pg_attribute a ON a.attrelid=t.oid AND a.attname=r.col
    AND a.attnum>0 AND NOT a.attisdropped
WHERE pg_catalog.format_type(a.atttypid, a.atttypmod) IS DISTINCT FROM r.kind
UNION
SELECT tab, false FROM required_keys r
WHERE NOT EXISTS (SELECT FROM usable u WHERE u.name=r.tab AND u.cols=r.cols AND u.indimmediate)
   OR (upsert AND EXISTS (SELECT FROM usable u WHERE u.name=r.tab AND u.cols=r.cols AND NOT u.indimmediate))
UNION
SELECT t.name, false FROM tables t
WHERE t.name IN ('execution_accounts','execution_intents') AND NOT EXISTS (
    SELECT FROM pg_catalog.pg_constraint c
    WHERE c.conrelid=t.oid AND c.contype='c' AND c.convalidated AND c.conenforced
        AND c.conname=CASE t.name WHEN 'execution_intents' THEN 'execution_identity' ELSE 'execution_permission' END
)
UNION
SELECT t.name, false FROM tables t WHERE t.name='execution_intents' AND NOT EXISTS (
    SELECT FROM pg_catalog.pg_attribute a WHERE a.attrelid=t.oid AND a.attname='claim_scope'
        AND a.attgenerated='s' AND a.attnotnull AND NOT a.attisdropped
)
"""

CONTROLS = f"""
SELECT array_agg(revision ORDER BY revision) AS versions, count(instance_id)=1 AND bool_and(send_revision>=0 AND send_since>=0
       AND send_state IN ('open','entries_paused','halted')) AS identified,
       {STRATEGY_CONSTRAINT} AS strategy,
       (SELECT count(*)=1 AND bool_and(singleton AND revision>=0 AND period IN ('day','week','month','all')
               AND jsonb_typeof(preferences)='object'
               AND preferences ?& ARRAY{list(DEFAULT_PREFERENCES)}) FROM public.discovery_settings) AS settings,
       (SELECT count(*)=1 AND bool_and(singleton AND held IS NOT NULL AND revision>=0
               AND jsonb_typeof(traffic)='object' AND jsonb_typeof(caps)='object'
               AND caps ?& ARRAY{list(DEFAULT_READ_CAPS)}) FROM public.read_policy) AS policy
FROM public.schema_metadata
"""
