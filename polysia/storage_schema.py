"""Identity and catalog requirements for directly initialized workspace storage."""

from polysia.strategy_policy import EXIT_POLICIES, HOLD_TO_RESOLUTION

SCHEMA_VERSION = 13
REQUIRED_PREFERENCES = dict(budget_usd="50.00", entry_usd="5.00", policy=HOLD_TO_RESOLUTION,
                           appearance="system", time_zone="UTC")
# Schema 12 snapshots can predate the optional display choice.
DEFAULT_PREFERENCES = dict(REQUIRED_PREFERENCES, table_spacing="auto")
DEFAULT_READ_CAPS = dict(concurrency=None, budget=None)

STRATEGY_CONSTRAINT = f"""
EXISTS (SELECT FROM pg_constraint
        WHERE conrelid='public.discovery_drafts'::regclass
          AND conname='discovery_drafts_policy_check' AND convalidated
          AND pg_get_expr(conbin,conrelid)=$policy$(policy = ANY (ARRAY[{", ".join(repr(p) + "::text" for p in EXIT_POLICIES)}]))$policy$)
"""

# Match the columns used by installed workspace queries.
REQUIRED_COLUMNS = {
    "discovery_searches": dict(id="uuid", lifetime="uuid", scope="jsonb", generation="integer",
                               phase="text", reason="text", attempts="integer", cycles="integer",
                               created_ms="bigint", expires_ms="bigint", due_ms="bigint", lease_ms="bigint",
                               checkpoint="jsonb", published="jsonb"),
    "discovery_requests": dict(reference="uuid", search_id="uuid", request="jsonb"),
    "discovery_pages": dict(id="text", facts="jsonb"),
    "execution_accounts": dict(wallet="text", lifetime="uuid", owner_ref="text", revision="bigint", policy="jsonb",
                               paused="boolean", generation="bigint", stopped="boolean"),
    "execution_intents": dict(id="uuid", wallet="text", draft="uuid", source_action="text", status="text",
                              reserve="numeric(24,6)", approved="jsonb"),
    "execution_events": dict(seq="bigint", wallet="text", intent="uuid", reference="text",
                             booked_at="timestamp with time zone", evidence="jsonb"),
    "account_access": dict(operation="uuid", lifetime="uuid", wallet="text", actor="text", evidence="jsonb"),
    "read_policy": dict(singleton="boolean", revision="integer", caps="jsonb", traffic="jsonb", held="boolean"),
    "read_changes": dict(reference="uuid", revision="integer", evidence="jsonb"),
    "schema_metadata": dict(revision="integer", instance_id="uuid"),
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
    "discovery_settings": dict(singleton="boolean", period="text", revision="integer", preferences="jsonb"),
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
    ("discovery_searches", ("id",)),
    ("discovery_requests", ("reference",)),
    ("discovery_pages", ("id",)),
    ("execution_accounts", ("wallet",)),
    ("execution_intents", ("id",)),
    ("execution_intents", ("draft","source_action","wallet")),
    ("execution_events", ("seq",)),
    ("execution_events", ("reference","wallet")),
    ("account_access", ("operation",)),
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
"""

CONTROLS = f"""
SELECT array_agg(revision ORDER BY revision) AS versions, count(instance_id)=1 AS identified,
       {STRATEGY_CONSTRAINT} AS strategy,
       (SELECT count(*)=1 AND bool_and(singleton AND revision>=0 AND period IN ('day','week','month','all')
               AND jsonb_typeof(preferences)='object'
               AND preferences ?& ARRAY{list(REQUIRED_PREFERENCES)}) FROM public.discovery_settings) AS settings,
       (SELECT count(*)=1 AND bool_and(singleton AND held IS NOT NULL AND revision>=0
               AND jsonb_typeof(traffic)='object' AND jsonb_typeof(caps)='object'
               AND caps ?& ARRAY{list(DEFAULT_READ_CAPS)}) FROM public.read_policy) AS policy
FROM public.schema_metadata
"""
