"""Owner archive format and restore validation."""

from polysia.storage_schema import SCHEMA_VERSION, STRATEGY_CONSTRAINT, TABLES

MAX_BYTES = 256 * 1024 * 1024
HEADER = b"-- PolySia Shadow workspace backup v1\n"

CHECK = f"""
DO $guard$
BEGIN
    IF current_setting('server_version_num')::integer / 10000 <> 18
       OR (SELECT array_agg(revision) FROM public.schema_metadata)
           IS DISTINCT FROM ARRAY[{SCHEMA_VERSION}]
       OR (SELECT array_agg(n.nspname || '.' || c.relname ORDER BY n.nspname, c.relname)
           FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
           WHERE c.relkind IN ('r','p','f','m') AND n.nspname !~ '^pg_'
             AND n.nspname <> 'information_schema')
           IS DISTINCT FROM ARRAY[{", ".join("'public." + name + "'" for name in TABLES)}]::text[]
       OR NOT {STRATEGY_CONSTRAINT}
       OR EXISTS (SELECT FROM public.shadow_runs WHERE config->>'mode' IS DISTINCT FROM 'shadow'
          OR (config->>'source' IN ('public','replay')) IS DISTINCT FROM true
          OR jsonb_typeof(state) IS DISTINCT FROM 'object')
       OR EXISTS (SELECT FROM public.shadow_shared_accounts
          WHERE (config->>'mode' IN ('joint_shadow_replay','joint_shadow_forward')) IS DISTINCT FROM true
             OR (config->>'mode' = 'joint_shadow_forward' AND (
                  config->>'source' IS DISTINCT FROM 'public'
                  OR config->>'model_version' IS DISTINCT FROM 'joint-forward-book-1'
                  OR jsonb_typeof(state->'members') IS DISTINCT FROM 'object'))
             OR jsonb_typeof(state) IS DISTINCT FROM 'object')
    THEN RAISE EXCEPTION 'Unsupported workspace storage or execution mode';
    END IF;
END
$guard$;
"""
