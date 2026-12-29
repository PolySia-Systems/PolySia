"""Initialize the Discovery and workspace tables on a fresh installation."""

from psycopg.types.json import Jsonb

from polysia.search_contract import MAX_CYCLES, MAX_ATTEMPTS
from polysia.storage_schema import DEFAULT_PREFERENCES, SETTINGS_RECORD
from polysia.strategy_policy import EXIT_POLICIES


DEFAULT_PERIOD = "week"


def create_schema(db):
    db.execute(f"""
        CREATE TABLE discovery_searches (
            id uuid PRIMARY KEY, lifetime uuid NOT NULL, scope jsonb NOT NULL,
            generation integer NOT NULL DEFAULT 1 CHECK(generation>0),
            phase text NOT NULL CHECK(phase IN ('ready','running','paused','complete','stopped')),
            reason text NOT NULL DEFAULT '',
            attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND {MAX_ATTEMPTS}),
            cycles integer NOT NULL DEFAULT 0 CHECK(cycles BETWEEN 0 AND {MAX_CYCLES}),
            created_ms bigint NOT NULL, expires_ms bigint NOT NULL CHECK(expires_ms>created_ms),
            due_ms bigint NOT NULL, lease_ms bigint NOT NULL DEFAULT 0,
            checkpoint jsonb NOT NULL DEFAULT '[]' CHECK(jsonb_array_length(checkpoint)<=3),
            published jsonb NOT NULL DEFAULT '[]' CHECK(jsonb_array_length(published) IN (0,3)),
            CHECK (jsonb_typeof(scope)='object' AND attempts<=(scope->>'units')::integer
                   AND cycles<=(scope->>'cycles')::integer)
        );
        CREATE TABLE discovery_flows (
            search_id uuid NOT NULL REFERENCES discovery_searches(id) ON DELETE CASCADE,
            identity text NOT NULL, address text NOT NULL, at_time timestamptz NOT NULL,
            market text NOT NULL, buy boolean NOT NULL, quantity numeric NOT NULL CHECK(quantity>0),
            price numeric NOT NULL CHECK(price BETWEEN 0 AND 1), fingerprint text NOT NULL,
            ambiguous boolean NOT NULL, PRIMARY KEY(search_id,identity)
        );
        CREATE INDEX discovery_flows_wallet ON discovery_flows(search_id,address,at_time);
        CREATE TABLE discovery_history (
            search_id uuid NOT NULL REFERENCES discovery_searches(id) ON DELETE CASCADE,
            cycle integer NOT NULL CHECK (cycle BETWEEN 1 AND {MAX_CYCLES}),
            revision text NOT NULL CHECK (revision ~ '^[0-9a-f]{{64}}$'),
            parts text[] NOT NULL CHECK (cardinality(parts)=3),
            record jsonb NOT NULL CHECK (jsonb_typeof(record)='object'),
            PRIMARY KEY(search_id,cycle)
        );
    """)
    db.execute("""
        CREATE INDEX discovery_history_revision ON discovery_history(revision);
        CREATE TABLE discovery_requests (
            reference uuid PRIMARY KEY, search_id uuid NOT NULL REFERENCES discovery_searches(id),
            request jsonb NOT NULL
        );
        CREATE INDEX discovery_requests_search ON discovery_requests(search_id);
        CREATE TABLE discovery_pages (
            id text PRIMARY KEY CHECK(id ~ '^[0-9a-f]{64}$'), facts jsonb NOT NULL
            CHECK(jsonb_typeof(facts)='object' AND octet_length(facts::text)<=1048576)
        );
        CREATE TABLE discovery_selections (
            family text NOT NULL CHECK (family IN ('predictions','combos','perps')),
            address text NOT NULL CHECK (address ~ '^0x[0-9a-f]{40}$'),
            name text NOT NULL,
            evidence jsonb NOT NULL,
            saved_at timestamptz NOT NULL DEFAULT now(),
            revision integer NOT NULL DEFAULT 1,
            label text NOT NULL DEFAULT '',
            note text NOT NULL DEFAULT '',
            visible boolean NOT NULL DEFAULT true,
            PRIMARY KEY (family,address)
        )
    """)
    db.execute("""
        CREATE TABLE discovery_observations (
            id text PRIMARY KEY,
            family text NOT NULL,
            address text NOT NULL,
            kind text NOT NULL,
            period text NOT NULL,
            observed_at timestamptz NOT NULL,
            evidence jsonb NOT NULL
        )
    """)
    db.execute("CREATE INDEX discovery_observation_scope ON discovery_observations "
               "(family,address,kind,period,observed_at DESC)")
    choices = ", ".join(repr(policy) for policy in EXIT_POLICIES)
    db.execute(f"""
        CREATE TABLE discovery_drafts (
            id uuid PRIMARY KEY,
            revision integer NOT NULL CHECK (revision > 0),
            address text NOT NULL,
            family text GENERATED ALWAYS AS ('predictions'::text) STORED,
            FOREIGN KEY (family,address) REFERENCES discovery_selections(family,address),
            name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
            budget_usd numeric(10,2) NOT NULL CHECK (budget_usd > 0 AND budget_usd <= 1000000),
            entry_usd numeric(10,2) NOT NULL CHECK (entry_usd > 0 AND entry_usd <= budget_usd),
            policy text NOT NULL CHECK (policy IN ({choices})),
            rules jsonb CHECK (jsonb_typeof(rules)='object' AND rules ? 'version' AND rules->>'version'='1'),
            sizing jsonb CHECK (jsonb_typeof(sizing)='object' AND sizing ? 'mode' AND
                sizing->>'mode' IN ('fixed','minimum','percentage','mirror')),
            updated_at timestamptz NOT NULL DEFAULT now()
        )
    """)
    db.execute("""
        CREATE TABLE draft_receipts (
            draft_id uuid REFERENCES discovery_drafts(id),
            revision integer CHECK (revision > 0),
            reference text NOT NULL UNIQUE CHECK (reference ~ '^[0-9a-f]{64}$'),
            terms_id text NOT NULL CHECK (terms_id ~ '^[0-9a-f]{64}$'),
            recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
            PRIMARY KEY (draft_id,revision)
        )
    """)
    db.execute("""
        CREATE TABLE discovery_settings (
            singleton boolean PRIMARY KEY CHECK (singleton),
            period text NOT NULL CHECK (period IN ('day','week','month','all')),
            revision integer NOT NULL CHECK (revision >= 0),
            preferences jsonb NOT NULL
        )
    """)
    db.execute(SETTINGS_RECORD)
    db.execute("INSERT INTO discovery_settings VALUES (true, %s, 0, %s)", (DEFAULT_PERIOD,Jsonb(DEFAULT_PREFERENCES)))
