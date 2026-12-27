"""Owner archive format and restore validation."""

from polysia.search_contract import SCHEDULED_CYCLES
from polysia.storage_schema import CATALOG_ISSUES, CONTROLS, INVALID_SEARCH, SCHEMA_VERSION, TABLES

MAX_BYTES = 256 * 1024 * 1024
POSTGRES_MAJOR = 19
HEADER = f"-- PolySia Shadow workspace backup v1 PostgreSQL {POSTGRES_MAJOR}\n".encode("ascii")

# Run in the importing session, before psql consumes any archive statements.
CHECK_SERVER = f"""
DO $guard$
BEGIN
    IF current_setting('server_version_num')::integer / 10000 <> {POSTGRES_MAJOR}
    THEN RAISE EXCEPTION 'Unsupported PostgreSQL server major';
    END IF;
END
$guard$;
"""

CHECK = f"""
DO $guard$
BEGIN
    IF current_setting('server_version_num')::integer / 10000 <> {POSTGRES_MAJOR}
       OR EXISTS ({CATALOG_ISSUES})
       OR NOT EXISTS (SELECT FROM ({CONTROLS}) controls
                      WHERE versions=ARRAY[{SCHEMA_VERSION}] AND identified AND strategy AND settings AND policy)
       OR (SELECT array_agg(n.nspname || '.' || c.relname ORDER BY n.nspname, c.relname)
           FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
           WHERE c.relkind IN ('r','p','f','m') AND n.nspname !~ '^pg_'
             AND n.nspname <> 'information_schema')
           IS DISTINCT FROM ARRAY[{", ".join("'public." + name + "'" for name in TABLES)}]::text[]
       OR EXISTS (SELECT FROM public.execution_accounts a
            WHERE a.policy->>'environment' IS DISTINCT FROM 'isolated' AND (
                a.policy->>'environment' IS DISTINCT FROM 'provider' OR NOT (a.paused AND a.stopped)
                OR EXISTS (SELECT FROM public.execution_intents i WHERE i.wallet=a.wallet
                           AND (i.reserve<>0 OR i.status NOT IN ('closed','withheld')))
                OR NOT EXISTS (SELECT FROM public.execution_events e JOIN public.account_access r
                          ON r.operation::text=e.evidence->>'grant_revision'
                          WHERE e.wallet=a.wallet AND e.intent IS NULL AND e.evidence->>'kind'='provision'
                          AND e.reference=a.policy->>'reference' AND r.wallet=a.wallet AND r.lifetime=a.lifetime
                          AND r.actor=a.owner_ref AND r.evidence->>'session'=a.policy->>'session'
                          AND r.evidence->>'signer'=a.policy->>'signer'
                          AND r.evidence->>'status' IN ('revoked','expired'))))
       OR EXISTS (SELECT FROM public.execution_events e JOIN public.execution_intents i ON i.id=e.intent
            WHERE e.wallet IS DISTINCT FROM i.wallet)
       OR EXISTS (SELECT FROM public.account_access
            WHERE evidence->>'operation' IS DISTINCT FROM operation::text
               OR evidence->>'wallet' IS DISTINCT FROM wallet
               OR evidence->>'permission' IS DISTINCT FROM 'read'
               OR activity IS NOT NULL AND (activity->>'wallet' IS DISTINCT FROM wallet
                    OR NOT EXISTS (SELECT FROM public.account_access origin
                        WHERE origin.operation::text=account_access.activity->>'origin'
                        AND (origin.lifetime,origin.actor,origin.wallet)=
                            (account_access.lifetime,account_access.actor,account_access.wallet))))
       OR EXISTS (SELECT FROM public.account_history GROUP BY origin,reference
            HAVING count(*) FILTER(WHERE current)<>1 OR max(version)<>count(*)
            OR max(version) FILTER(WHERE current)<>max(version))
       OR EXISTS (SELECT FROM public.read_changes
            WHERE evidence->'request'->>'reference' IS DISTINCT FROM reference::text
               OR evidence->>'resulting_revision' IS DISTINCT FROM revision::text)
       OR EXISTS (SELECT FROM public.discovery_searches s
            WHERE ({INVALID_SEARCH})
               OR EXISTS (SELECT FROM jsonb_array_elements_text(s.published || s.checkpoint) AS ref(id)
                          WHERE NOT EXISTS (SELECT FROM public.discovery_pages p WHERE p.id=ref.id)))
       OR EXISTS (SELECT FROM public.discovery_history h JOIN public.discovery_searches s ON s.id=h.search_id
                  WHERE h.cycle>s.cycles OR (s.scope->>'cycles')::int<{SCHEDULED_CYCLES}
                     OR (h.record#>>'{{summary,cycle}}')::int IS DISTINCT FROM h.cycle
                     OR ((h.record#>>'{{summary,used}}')::int BETWEEN 0 AND s.attempts) IS DISTINCT FROM true
                     OR h.record#>>'{{summary,observed_at}}' IS DISTINCT FROM h.record->'times'->>2
                     OR jsonb_array_length(h.record->'times') IS DISTINCT FROM 3
                     OR EXISTS (SELECT FROM unnest(h.parts) part
                                WHERE NOT EXISTS (SELECT FROM public.discovery_pages p WHERE p.id=part)))
       OR EXISTS (SELECT FROM public.discovery_searches s WHERE (s.scope->>'cycles')::int>={SCHEDULED_CYCLES} AND s.published!='[]'
                  AND s.cycles<>(SELECT count(*) FROM public.discovery_history h WHERE h.search_id=s.id))
       OR EXISTS (SELECT FROM public.discovery_drafts d
          LEFT JOIN public.draft_receipts r ON r.draft_id=d.id
          GROUP BY d.id, d.revision
          HAVING count(r.revision) <> d.revision OR max(r.revision) <> d.revision)
       OR EXISTS (SELECT FROM public.draft_receipts WHERE reference !~ '^[0-9a-f]{{64}}$'
          OR terms_id !~ '^[0-9a-f]{{64}}$' OR recorded_at IS NULL)
       OR EXISTS (SELECT FROM public.shadow_runs WHERE config->>'mode' IS DISTINCT FROM 'shadow'
          OR (config->>'source' IN ('public','replay')) IS DISTINCT FROM true
          OR jsonb_typeof(state) IS DISTINCT FROM 'object')
       OR EXISTS (SELECT FROM public.shadow_shared_accounts
          WHERE (config->>'mode' IN ('joint_shadow_replay','joint_shadow_forward')) IS DISTINCT FROM true
             OR (config->>'mode' = 'joint_shadow_forward' AND (
                  config->>'source' IS DISTINCT FROM 'public'
                  OR config->>'evidence_model' IS DISTINCT FROM 'observed_book_depth'
                  OR jsonb_typeof(state->'members') IS DISTINCT FROM 'object'))
             OR jsonb_typeof(state) IS DISTINCT FROM 'object')
    THEN RAISE EXCEPTION 'Unsupported workspace storage or execution mode';
    END IF;
END
$guard$;
"""
