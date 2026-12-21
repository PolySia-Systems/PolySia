"""Owner archive format and restore validation."""

from polysia.storage_schema import CATALOG_ISSUES, CONTROLS, SCHEMA_VERSION, TABLES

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
       OR EXISTS (SELECT FROM public.execution_accounts
            WHERE policy->>'environment' IS DISTINCT FROM 'isolated')
       OR EXISTS (SELECT FROM public.execution_events e JOIN public.execution_intents i ON i.id=e.intent
            WHERE e.wallet IS DISTINCT FROM i.wallet)
       OR EXISTS (SELECT FROM public.account_access
            WHERE evidence->>'operation' IS DISTINCT FROM operation::text
               OR evidence->>'wallet' IS DISTINCT FROM wallet
               OR evidence->>'permission' IS DISTINCT FROM 'read')
       OR EXISTS (SELECT FROM public.read_changes
            WHERE evidence->'request'->>'reference' IS DISTINCT FROM reference::text
               OR evidence->>'resulting_revision' IS DISTINCT FROM revision::text)
       OR EXISTS (SELECT FROM public.discovery_requests r JOIN public.discovery_searches s ON s.id=r.search_id
            CROSS JOIN LATERAL (SELECT r.request->'command' AS cmd,r.request->'applied' AS effect) e
            WHERE cmd->>'lifetime' IS DISTINCT FROM s.lifetime::text
               OR cmd->>'reference' IS DISTINCT FROM r.reference::text
               OR effect->>'lifetime' IS DISTINCT FROM s.lifetime::text
               OR effect->>'reference' IS DISTINCT FROM r.reference::text
               OR effect->>'search' IS DISTINCT FROM s.id::text
               OR effect->>'expires_ms' IS DISTINCT FROM s.expires_ms::text
               OR effect->'units' IS DISTINCT FROM s.scope->'units'
               OR effect->'cycles' IS DISTINCT FROM s.scope->'cycles'
               OR effect->'minutes' IS DISTINCT FROM s.scope->'minutes'
               OR ((effect->>'generation')::int BETWEEN 1 AND s.generation
                   AND (effect->>'used')::int BETWEEN 0 AND s.attempts
                   AND (effect->>'completed')::int BETWEEN 0 AND s.cycles
                   AND (effect->>'ceiling')::int BETWEEN 0 AND (s.scope->>'units')::int
                   AND (CASE cmd->>'action'
                       WHEN 'start' THEN cmd->'units'=effect->'units' AND cmd->'minutes'=effect->'minutes'
                           AND cmd->'cycles'=effect->'cycles' AND effect->>'phase' IN ('ready','running')
                           AND effect->'ceiling'=effect->'units'
                           AND (r.reference<>s.id OR effect->>'phase'='ready')
                       WHEN 'limit' THEN effect->>'phase'='paused' AND cmd->'ceiling'=effect->'ceiling'
                       WHEN 'resume' THEN effect->>'phase'='ready'
                       WHEN 'stop' THEN effect->>'phase'='stopped'
                       ELSE false END)
                   AND (cmd->>'action'='start' OR (cmd->>'search'=s.id::text
                       AND (cmd->>'generation')::int+1=(effect->>'generation')::int))) IS DISTINCT FROM true)
       OR EXISTS (
           -- Join receipts never transfer authority. Only the original start and
           -- subsequent controls can change the cap or release a paused worker.
           WITH changes AS (
               SELECT r.search_id, r.reference, r.request->'command'->>'action' AS action,
                      (e->>'generation')::int AS gen, (e->>'ceiling')::int AS cap,
                      (e->>'used')::int AS spent, (e->>'completed')::int AS done
               FROM public.discovery_requests r
               CROSS JOIN LATERAL (SELECT r.request->'applied' AS e) a
               WHERE r.reference=r.search_id OR r.request->'command'->>'action'<>'start'
           ), ordered AS (
               SELECT *, lag(action) OVER w AS prior, lag(cap) OVER w AS prior_cap,
                      lag(gen) OVER w AS epoch, lag(spent) OVER w AS used, lag(done) OVER w AS completed,
                      lead(gen) OVER w AS successor
               FROM changes WINDOW w AS (PARTITION BY search_id ORDER BY gen)
           )
           SELECT FROM ordered o JOIN public.discovery_searches s ON s.id=o.search_id
           WHERE (prior IS NULL AND (action<>'start' OR gen<>1 OR spent<>0 OR done<>0))
              OR (prior IS NOT NULL AND (gen<=epoch OR prior='stop' OR spent<used OR done<completed
                  OR spent>greatest(used,prior_cap)
                  OR (action<>'limit' AND cap<>prior_cap)
                  OR ((gen=epoch+1 OR prior='limit') AND (spent<>used OR done<>completed))
                  OR (prior='limit' AND gen<>epoch+1)
                  OR (prior<>'limit' AND (done-completed>gen-epoch-1-(action='resume')::integer
                      OR (action='resume' AND gen=epoch+2 AND spent<>used)))))
              OR (action='resume' AND (spent>=cap OR done>=(s.scope->>'cycles')::int))
              OR (successor IS NULL AND (
                  cap<>coalesce(s.scope->>'ceiling',s.scope->>'units')::int
                  OR s.attempts>greatest(spent,cap)
                  OR (action IN ('start','resume') AND s.generation>gen AND (
                      s.cycles-done>s.generation-gen-(s.phase IN ('paused','stopped','running'))::integer
                      OR (s.phase IN ('ready','complete') AND s.cycles=done)
                      OR (s.phase='paused' AND s.reason NOT IN ('storage','limit')
                          AND s.generation-gen<=1+s.cycles-done)
                      OR (s.phase IN ('paused','stopped') AND s.generation=gen+1 AND s.attempts<>spent)))
                  OR ((gen=s.generation OR action IN ('stop','limit'))
                      AND (spent<>s.attempts OR done<>s.cycles))
                  OR (gen=s.generation AND s.phase<>CASE action WHEN 'limit' THEN 'paused'
                      WHEN 'stop' THEN 'stopped' ELSE 'ready' END)
                  OR (gen<s.generation AND action IN ('stop','limit') AND s.phase<>'stopped'))))
       OR EXISTS (SELECT FROM public.discovery_searches s
            WHERE s.scope->>'method' IS DISTINCT FROM 'overall-buyers.v1'
               OR (s.scope->>'units' IN ('3','4','5','6','7','8','9','10','11','12')) IS DISTINCT FROM true
               OR (s.scope->>'cycles' IN ('1','2')) IS DISTINCT FROM true
               OR (s.scope ? 'ceiling' AND
                   (jsonb_typeof(s.scope->'ceiling')='number' AND (s.scope->>'ceiling')::int
                       BETWEEN 0 AND (s.scope->>'units')::int) IS DISTINCT FROM true)
               OR NOT EXISTS (SELECT FROM public.discovery_requests r WHERE r.search_id=s.id AND r.reference=s.id)
               OR EXISTS (SELECT FROM jsonb_array_elements_text(s.published || s.checkpoint) AS ref(id)
                          WHERE NOT EXISTS (SELECT FROM public.discovery_pages p WHERE p.id=ref.id)))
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
