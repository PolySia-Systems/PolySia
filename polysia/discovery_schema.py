"""M1 private workspace for the single operator using the loopback SSH tunnel."""

from decimal import Decimal
import re
import hashlib
import json
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
from datetime import datetime

import psycopg

from psycopg.types.json import Jsonb

from polysia.discovery_models import DiscoveryLayout, stored_layout
from polysia.strategy_policy import EXIT_POLICIES, affordable
from polysia.search_contract import MAX_CYCLES, MAX_ATTEMPTS
from polysia.storage_schema import DEFAULT_PREFERENCES
from polysia.foundation import connect, control_stamp, database_instance
from polysia.preview import with_preview
from polysia.strategy_terms import review_stamp, save_reference, terms_id
from polysia.projections import projected
from polysia.discovery_models import LinkedRun, SelectionReceipt
from polysia.strategy_models import DraftCreate, DraftEdit, DraftInput
from polysia.value_types import address_value, money, period_value, revision_value
from polysia.errors import Failure, WorkspaceError


FAMILIES = ("predictions", "combos", "perps")
DEFAULT_PERIOD = 'week'


class SelectionRow(SelectionReceipt):
    label: str
    note: str
    saved_at: datetime
    evidence: dict


class RetainedSelection(SelectionReceipt):
    evidence: dict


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
    db.execute("INSERT INTO discovery_settings VALUES (true, %s, 0, %s)", (DEFAULT_PERIOD,Jsonb(DEFAULT_PREFERENCES)))


def initial_appearance():
    try:
        with connect() as db:
            # A locked preference must not block initial access to Operations.
            db.execute("SET LOCAL statement_timeout = '250ms'")
            row = db.execute("SELECT preferences->>'appearance' FROM discovery_settings WHERE singleton").fetchone()
            return row[0] if row else None
    except (psycopg.Error, OSError):
        return None


def saved_selections(db):
    rows = projected(db, SelectionRow, """
        SELECT family,address,name,evidence,saved_at,revision,label,note,visible
        FROM discovery_selections ORDER BY saved_at DESC,address,family
    """)
    result = []
    for item in rows:
        item["saved_at"] = item["saved_at"].isoformat()
        for key in ("first_budget_review", "budget_review"):
            if key in item["evidence"]:
                item[key] = item["evidence"].pop(key)
        result.append(item)
    return result


DRAFT_SELECT = """
    SELECT id::text AS id,revision,address,name,entry_usd::text AS entry_usd,budget_usd::text AS budget_usd,policy,sizing,rules
    FROM discovery_drafts
"""


def persisted_draft(instance, rendered):
    return dict(rendered, edit_base=review_stamp(instance, "edit", rendered, rendered["terms_id"]))


def check_edit(db, instance, draft, *, lock=False):
    if not draft["revision"]:
        return
    row = projected(db, DraftInput, DRAFT_SELECT + " WHERE id=%s" + (" FOR UPDATE" if lock else ""),
                    (draft["id"],)).fetchone()
    if (not row or row["revision"] != draft["revision"] or
            review_stamp(instance, "edit", row, terms_id(row)) != draft["edit_base"]):
        raise WorkspaceError(Failure.CONFLICT, "This draft changed or was restored. Review the saved version.")


def workspace():
    with connect() as db:
        db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        period, settings_revision, prefs = db.execute("SELECT period,revision,preferences FROM discovery_settings "
                                                       "WHERE singleton").fetchone()
        instance = database_instance(db)
        drafts = [
            persisted_draft(instance, with_preview({k: v for k, v in row.items() if v is not None}))
            for row in projected(db, DraftInput, DRAFT_SELECT + " ORDER BY updated_at DESC,id")
        ]
        linked_runs = list(projected(db, LinkedRun, """
            SELECT r.id::text AS run_id, d.id::text AS draft_id,
                   (r.config->'draft'->>'revision')::integer AS draft_revision,
                   r.config->>'leader' AS address, r.config->'draft'->>'name' AS name,
                   r.config->>'source' AS source, (r.config->>'start_ms')::bigint AS start_ms
            FROM shadow_runs r JOIN discovery_drafts d ON r.config->'draft'->>'id'=d.id::text
            WHERE r.config->>'mode'='shadow' AND r.config->>'source' IN ('public','replay')
            ORDER BY start_ms DESC, r.id
        """))
        if "discovery_layout" in prefs:
            prefs["discovery_layout"] = stored_layout(prefs["discovery_layout"])
        return dict(period=period, revision=settings_revision, preferences=prefs, selections=saved_selections(db),
                    drafts=drafts, linked_runs=linked_runs)


# Export these exclusions to the browser. New fields participate in identity by default.
OBSERVATION_TEXT = {
    "observation": ["source", "reason", "primary_reason"],
    "sample": ["source", "reason"],
    "metric": ["meaning"],
}


def observation_identity(evidence, kind):
    def immutable(record, scope):
        return {key: value for key, value in record.items() if key not in OBSERVATION_TEXT[scope]}

    facts = immutable(evidence, "observation")
    facts.pop("observation_id", None)
    if "definitions" in facts:
        facts["definitions"] = {metric: immutable(value, "metric")
                                for metric, value in facts["definitions"].items()}
    if "sample" in facts:
        facts["sample"] = immutable(facts["sample"], "sample")
    encoded = json.dumps([kind, facts], sort_keys=True, separators=(",", ":"), allow_nan=False)
    return hashlib.sha256(encoded.encode()).hexdigest()


def capture(evidence, kind):
    """Retain a bounded set of recent source observations. First-saved evidence lives with its selection."""
    digest = observation_identity(evidence, kind)
    with connect() as db:
        db.execute("SELECT pg_advisory_xact_lock(724321,5)")
        inserted = db.execute("INSERT INTO discovery_observations(id,family,address,kind,period,observed_at,evidence) "
                              "VALUES (%s,%s,%s,%s,%s,%s,%s) ON CONFLICT (id) DO NOTHING RETURNING id",
                              (digest,evidence["family"],evidence["address"],kind,evidence.get("period",""),
                               evidence["observed_at"],Jsonb(evidence))).fetchone()
        if inserted:
            db.execute("DELETE FROM discovery_observations WHERE id IN (SELECT id FROM discovery_observations "
                       "ORDER BY observed_at DESC,id DESC OFFSET 512)")
        retained = db.execute("SELECT 1 FROM discovery_observations WHERE id=%s", (digest,)).fetchone()
    return digest if retained else None


def insert_selection(db, evidence):
    family = evidence.get("family", "predictions")
    db.execute("INSERT INTO discovery_selections(family,address,name,evidence) VALUES (%s,%s,%s,%s) "
               "ON CONFLICT (family,address) DO NOTHING",
               (family,evidence["address"],evidence["name"],Jsonb(evidence)))
    row = projected(db, SelectionReceipt, "SELECT address,family,name,revision,visible FROM discovery_selections "
                     "WHERE family=%s AND address=%s", (family,evidence["address"])).fetchone()
    return row


def save_observation(body):
    address = address_value(body.get("address"))
    family = body.get("family")
    period = period_value(body.get("period"))
    digest = body.get("observation_id")
    if set(body) - {"address","family","period","observation_id","category"} or family not in FAMILIES or not (
            isinstance(digest,str) and re.fullmatch(r"[a-f0-9]{64}",digest)):
        raise WorkspaceError(Failure.INVALID, "Select a verified standing from this research workspace.")
    default_category = {"predictions":"overall","combos":"combos","perps":None}[family]
    category = body.get("category", default_category)
    if category is not None and (not isinstance(category,str) or len(category)>32):
        raise WorkspaceError(Failure.INVALID, "Invalid observation category.")
    with connect() as db:
        db.execute("SELECT pg_advisory_xact_lock(724321,5)")
        # An interrupted save can be retried after a newer standing or expiration.
        saved = projected(db, SelectionReceipt, "SELECT address,family,name,revision,visible FROM discovery_selections "
                           "WHERE family=%s AND address=%s AND evidence->>'observation_id'=%s "
                           "AND evidence->>'period'=%s AND coalesce(evidence->>'category',%s) IS NOT DISTINCT FROM %s",
                           (family,address,digest,period,default_category,category)).fetchone()
        if saved:
            return saved
        latest = db.execute("SELECT id,evidence FROM discovery_observations WHERE family=%s AND address=%s "
                            "AND kind='standing' AND period=%s AND coalesce(evidence->>'category',%s) IS NOT DISTINCT FROM %s "
                            "AND observed_at BETWEEN now()-interval '10 minutes' "
                            "AND now() ORDER BY observed_at DESC,id DESC LIMIT 1",(family,address,period,default_category,category)).fetchone()
        if not latest or latest[0] != digest:
            raise WorkspaceError(Failure.CONFLICT, "This standing changed or expired. Refresh and review it before saving.")
        return insert_selection(db, dict(latest[1],observation_id=digest))


def save_budget_review(body):
    address = address_value(body.get("address"))
    revision = revision_value(body.get("revision"))
    token = body.get("observation_id")
    if set(body) != {"address","revision","observation_id"} or not (
            isinstance(token,str) and re.fullmatch(r"[a-f0-9]{64}",token)):
        raise WorkspaceError(Failure.INVALID,"Choose one recorded budget decision for this saved Predictions wallet.")
    with connect() as db:
        row = projected(db, RetainedSelection, "SELECT address,family,name,revision,visible,evidence FROM discovery_selections "
                         "WHERE family='predictions' AND address=%s FOR UPDATE",(address,)).fetchone()
        if not row:
            raise WorkspaceError(Failure.ABSENT,"Save this Predictions trader before attaching a budget decision.")
        evidence = row.pop("evidence")
        if evidence.get("budget_review",{}).get("observation_id") == token:
            return row
        if row["revision"] != revision:
            raise WorkspaceError(Failure.CONFLICT,"The saved selection changed. Read the current decision before updating.")
        recorded = db.execute("SELECT evidence FROM discovery_observations WHERE id=%s AND kind='budget' "
                              "AND family='predictions' AND address=%s",(token,address)).fetchone()
        if not recorded:
            raise WorkspaceError(Failure.CONFLICT,"The budget receipt expired or belongs to another wallet. Run the check again.")
        decision = dict(recorded[0], observation_id=token)
        evidence.setdefault("first_budget_review",decision)
        evidence["budget_review"] = decision
        updated = projected(db, SelectionReceipt, "UPDATE discovery_selections SET evidence=%s, revision=revision+1 "
                             "WHERE family='predictions' AND address=%s RETURNING address,family,name,revision,visible",
                             (Jsonb(evidence),address)).fetchone()
        return updated


def edit_selection(body):
    if set(body) != {"family","address","revision","label","note","visible"} or body["family"] not in FAMILIES:
        raise WorkspaceError(Failure.INVALID, "Supply the saved selection and its current revision.")
    address = address_value(body["address"])
    revision = revision_value(body["revision"])
    for field, maximum in (("label",80), ("note",1000)):
        value = body[field]
        if not isinstance(value,str) or len(value) > maximum or any(not c.isprintable() and c != "\n" for c in value):
            raise WorkspaceError(Failure.INVALID, f"Use up to {maximum} printable characters for {field}.")
    if type(body["visible"]) is not bool:
        raise WorkspaceError(Failure.INVALID, "Choose whether to show the bookmark.")
    with connect() as db:
        row = projected(db, SelectionReceipt, "UPDATE discovery_selections SET label=%s,note=%s,visible=%s,revision=revision+1 "
                         "WHERE family=%s AND address=%s AND revision=%s RETURNING address,family,name,revision,visible",
                         (body["label"],body["note"],body["visible"],body["family"],address,revision)).fetchone()
        if not row:
            raise WorkspaceError(Failure.CONFLICT, "This saved selection changed. Reload the workspace.")
        return row


def save_draft(draft, *, review):
    model = DraftEdit if draft["revision"] else DraftCreate
    draft = model.model_validate(draft).model_dump(exclude_unset=True)
    params = dict(draft, **{k:Jsonb(draft[k]) if k in draft else None for k in ("sizing","rules")})
    with connect() as db:
        instance = database_instance(db)
        rendered = with_preview(draft)
        if review != review_stamp(instance, "save", draft, rendered["terms_id"]):
            raise WorkspaceError(Failure.INVALID, "Review the current preview before saving.", "preview_changed")
        check_edit(db, instance, draft, lock=True)
        if not db.execute("SELECT 1 FROM discovery_selections WHERE family='predictions' AND address=%s", (draft["address"],)).fetchone():
            raise WorkspaceError(Failure.INVALID, "Save this trader to your workspace before saving the draft.")
        if draft["revision"] == 0:
            result = db.execute("""
                INSERT INTO discovery_drafts(id,revision,address,name,budget_usd,entry_usd,policy,sizing,rules)
                VALUES (%(id)s,1,%(address)s,%(name)s,%(budget_usd)s,%(entry_usd)s,%(policy)s,%(sizing)s,%(rules)s)
                ON CONFLICT (id) DO NOTHING RETURNING revision
            """, params)
        else:
            result = db.execute("""
                UPDATE discovery_drafts SET revision=revision+1, address=%(address)s,
                    name=%(name)s, budget_usd=%(budget_usd)s, entry_usd=%(entry_usd)s,
                    policy=%(policy)s, sizing=%(sizing)s, rules=%(rules)s, updated_at=now()
                WHERE id=%(id)s AND revision=%(revision)s
                RETURNING revision
            """, params)
        row = result.fetchone()
        if row is None:
            raise WorkspaceError(Failure.CONFLICT, "This draft has changed. Reload your workspace before saving again.")
        saved = persisted_draft(instance, dict(rendered, revision=row[0]))
        db.execute("""INSERT INTO draft_receipts(draft_id,revision,reference,terms_id)
                      VALUES (%s,%s,%s,%s)""",
                   (draft["id"], row[0], save_reference(review), saved["terms_id"]))
        return saved


def draft_receipt(draft, revision):
    with connect() as db:
        row = db.execute("""SELECT reference,terms_id,recorded_at
                            FROM draft_receipts WHERE draft_id=%s AND revision=%s""",
                         (draft, revision)).fetchone()
        if row is None:
            return None
        reference, digest, recorded = row
        current = control_stamp(db, "save", draft, [revision - 1, digest])
        return dict(draft_id=draft, revision=revision, reference=reference, terms_id=digest,
                    recorded_at=recorded.isoformat(), same_lifetime=reference == save_reference(current))


def update_settings(body):
    if set(body) - {"period","preferences","revision"} or not ("period" in body or "preferences" in body):
        raise WorkspaceError(Failure.INVALID, "Supply the changed preferences and current revision.")
    revision = revision_value(body.get("revision"))
    updates = body.get("preferences", {})
    if not isinstance(updates,dict) or set(updates) - (DEFAULT_PREFERENCES.keys() | {"discovery_layout"}):
        raise WorkspaceError(Failure.INVALID, "Unknown research preference.")
    if "discovery_layout" in updates:
        try:
            DiscoveryLayout.model_validate(updates["discovery_layout"])
        except ValueError:
            raise WorkspaceError(Failure.INVALID,"Check the research column layout.") from None
    with connect() as db:
        current = db.execute("SELECT period,preferences FROM discovery_settings WHERE singleton AND revision=%s "
                             "FOR UPDATE", (revision,)).fetchone()
        if not current:
            raise WorkspaceError(Failure.CONFLICT, "Settings revision changed. Read back the current settings before retrying.")
        period = period_value(body.get("period", current[0]))
        prefs = current[1] | updates
        if "discovery_layout" in prefs:
            views = stored_layout(current[1].get("discovery_layout"))
            prefs["discovery_layout"] = stored_layout(views | updates.get("discovery_layout", {}))
        if prefs["table_spacing"] not in ("auto", "standard", "compact"):
            raise WorkspaceError(Failure.INVALID, "Choose a supported table spacing.")
        for field in ("budget_usd","entry_usd"):
            prefs[field] = money(prefs[field],field)
        if not affordable(prefs["entry_usd"], prefs["budget_usd"]):
            raise WorkspaceError(Failure.INVALID, "Per-entry allowance exceeds the total budget.")
        if prefs["policy"] not in EXIT_POLICIES or prefs["appearance"] not in ("system","light","dark"):
            raise WorkspaceError(Failure.INVALID, "Choose a supported holding policy and appearance.")
        try:
            ZoneInfo(prefs["time_zone"])
        except (ValueError,TypeError,ZoneInfoNotFoundError):
            raise WorkspaceError(Failure.INVALID, "Choose a recognized IANA display time zone.")
        db.execute("UPDATE discovery_settings SET period=%s,preferences=%s,revision=revision+1 WHERE singleton",
                   (period,Jsonb(prefs)))
        return dict(period=period,revision=revision+1,preferences=prefs)
