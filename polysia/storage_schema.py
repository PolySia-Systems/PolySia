"""Identity and catalog requirements for directly initialized workspace storage."""

from polysia.strategy_policy import EXIT_POLICIES

SCHEMA_VERSION = 11

STRATEGY_CONSTRAINT = f"""
EXISTS (SELECT FROM pg_constraint
        WHERE conrelid='public.discovery_drafts'::regclass
          AND conname='discovery_drafts_policy_check' AND convalidated
          AND pg_get_expr(conbin,conrelid)=$policy$(policy = ANY (ARRAY[{", ".join(repr(p) + "::text" for p in EXIT_POLICIES)}]))$policy$)
"""

# Match the columns used by installed workspace queries. Readiness inspects
# PostgreSQL's catalog only, without scanning any workspace or financial rows.
REQUIRED_COLUMNS = {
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

CONFLICT_KEYS = {
    ("discovery_selections", ("address","family")),
    ("discovery_observations", ("id",)),
    ("discovery_drafts", ("id",)),
    ("discovery_settings", ("singleton",)),
    ("watched_wallets", ("address",)),
}

TABLES = tuple(sorted(REQUIRED_COLUMNS))
