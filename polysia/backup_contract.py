"""Schema and archive format accepted by installed backup and operator restore."""

TABLES = (
    "discovery_drafts", "discovery_selections", "discovery_settings", "foundation_probes",
    "schema_migrations", "shadow_intents", "shadow_journal", "shadow_observations", "shadow_runs",
)
MAX_BYTES = 256 * 1024 * 1024
HEADER = b"-- PolySia Shadow workspace backup v1\n"
# Schema 1 spans multiple milestones. Test the actual storage footprint and fail closed
# when the source introduces another store that would need a recovery contract.
CHECK = """
DO $guard$
BEGIN
    IF current_setting('server_version_num')::integer / 10000 <> 18
       OR (SELECT array_agg(version ORDER BY version) FROM public.schema_migrations)
           IS DISTINCT FROM ARRAY[1]
       OR (SELECT array_agg(n.nspname || '.' || c.relname ORDER BY n.nspname, c.relname)
           FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
           WHERE c.relkind IN ('r','p','f','m') AND n.nspname !~ '^pg_'
             AND n.nspname <> 'information_schema' AND (n.nspname,c.relname) NOT IN
                 (('public','watched_wallets'), ('public','shadow_joint_replays')))
           IS DISTINCT FROM ARRAY[%s]::text[]
       OR EXISTS (SELECT FROM public.shadow_runs WHERE config->>'mode' IS DISTINCT FROM 'shadow'
          OR (config->>'source' IN ('public','replay')) IS DISTINCT FROM true
          OR jsonb_typeof(state) IS DISTINCT FROM 'object')
    THEN RAISE EXCEPTION 'Unsupported workspace storage or execution mode';
    END IF;
    IF to_regclass('public.shadow_joint_replays') IS NOT NULL THEN
        IF EXISTS (SELECT FROM public.shadow_joint_replays
                   WHERE config->>'mode' IS DISTINCT FROM 'joint_shadow_replay'
                      OR jsonb_typeof(state) IS DISTINCT FROM 'object') THEN
            RAISE EXCEPTION 'Unsupported joint replay storage or mode';
        END IF;
    END IF;
END
$guard$;
""" % ", ".join("'public." + name + "'" for name in TABLES)
