"""M1 private workspace for the single operator using the loopback SSH tunnel."""

from decimal import Decimal
import re
import hashlib
import json
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
from uuid import UUID

from psycopg.types.json import Jsonb

from polysia.strategy_policy import EXIT_ON_LATER_SALE, EXIT_POLICIES, HOLD_TO_RESOLUTION
from polysia.foundation import connect
from polysia.shadow_capacity import sale_capacity
from polysia.workspace_http import WorkspaceError


FAMILIES = ("predictions", "combos", "perps")
DEFAULT_PREFERENCES = dict(budget_usd="50.00", entry_usd="5.00", policy=HOLD_TO_RESOLUTION,
                           appearance="system", time_zone="UTC")
PERIODS = ("day", "week", "month", "all")
DRAFT_FIELDS = ("id", "revision", "address", "name", "budget_usd", "entry_usd", "policy")
EXIT_RULES = {
    HOLD_TO_RESOLUTION: "Hold eligible positions through resolution.",
    EXIT_ON_LATER_SALE: ("On a strictly later, fresh sale by this trader in the same outcome, request an exit "
        "of the remaining copied shares. Partial fills leave the rest exposed. "
        "Tied timestamps, missing evidence or an ineligible price cannot trigger a fill."),
}



def create_schema(db):
    from polysia import watch_accounts
    watch_accounts.create_schema(db)
    db.execute("""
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
            updated_at timestamptz NOT NULL DEFAULT now()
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
    db.execute("INSERT INTO discovery_settings VALUES (true, 'week', 0, %s)", (Jsonb(DEFAULT_PREFERENCES),))


def address_value(raw):
    if not isinstance(raw, str) or not re.fullmatch(r"0x[0-9a-fA-F]{40}", raw):
        raise WorkspaceError(400, "Enter a wallet address beginning with 0x and containing 40 hexadecimal digits.")
    return raw.lower()


def period_value(raw):
    if raw not in PERIODS:
        raise WorkspaceError(400, "Choose day, week, month or all.")
    return raw


def revision_value(raw):
    if type(raw) is not int or not 0 <= raw < 2147483647:
        raise WorkspaceError(400, "This revision is invalid. Reload your workspace.")
    return raw


def money(raw, label):
    if not isinstance(raw, str) or not re.fullmatch(r"[0-9]{1,7}(?:\.[0-9]{1,2})?", raw):
        raise WorkspaceError(400, f"Enter {label} as a positive dollar amount with up to two decimal places.")
    value = Decimal(raw)
    if not Decimal("0.01") <= value <= Decimal("1000000"):
        raise WorkspaceError(400, f"{label.capitalize()} must be between $0.01 and $1,000,000.")
    return f"{value:.2f}"


def draft_definition(body):
    if body.keys() != set(DRAFT_FIELDS):
        raise WorkspaceError(400, "The draft fields are incomplete or unsupported.")
    try:
        draft_id = str(UUID(str(body["id"])))
    except ValueError:
        raise WorkspaceError(400, "The draft ID is invalid. Open the builder again.")
    name = body["name"]
    if not isinstance(name, str) or not 1 <= len(name.strip()) <= 80 or not name.isprintable():
        raise WorkspaceError(400, "Give the draft a name between 1 and 80 printable characters.")
    budget = money(body["budget_usd"], "budget")
    entry = money(body["entry_usd"], "entry size")
    if Decimal(entry) > Decimal(budget):
        raise WorkspaceError(400, "The entry size exceeds the strategy budget. Reduce the entry or edit the budget.")
    policy = body["policy"]
    if policy not in EXIT_POLICIES:
        raise WorkspaceError(400, "Choose a supported Predictions exit policy.")
    return dict(id=draft_id, revision=revision_value(body["revision"]), address=address_value(body["address"]),
                name=name.strip(), budget_usd=budget, entry_usd=entry, policy=policy)


def with_preview(draft):
    policy = draft["policy"]
    capacity = ""
    if policy == EXIT_ON_LATER_SALE:
        limits = sale_capacity()
        minutes = limits["window_ms"] // 60_000
        capacity = (f"A new independent run supports {limits['entry_intents']} entry approvals and "
                    f"{limits['sales_per_outcome_per_window']} sale approvals per holding per {minutes} minutes. "
                    f"Ordinary capture allows {limits['observations_per_window']} receipts per {minutes} minutes "
                    f"and {limits['ordinary_receipt_bytes'] // 1048576} MiB in total. The first omitted ordinary "
                    "receipt closes entries for this run. Exits and settlement continue. ")
    return dict(draft, preview=(
        f"{draft['name']} follows {draft['address']} in Predictions. "
        f"Plan up to ${draft['entry_usd']} per first eligible buy in each outcome, "
        f"within a total simulated budget of ${draft['budget_usd']} including costs. "
        "Skip repeats and entries that cannot fit the remaining budget or market minimum. "
        f"{EXIT_RULES[policy]} {capacity}The entire allocated stake is at risk. "
        "Draft only. No account is attached and no run or redemption is active."
    ))


def saved_selections(db):
    fields = ("family","address","name","evidence","saved_at","revision","label","note","visible")
    rows = db.execute("SELECT family,address,name,evidence,saved_at,revision,label,note,visible "
                      "FROM discovery_selections ORDER BY saved_at DESC,address,family")
    result = []
    for row in rows:
        item = dict(zip(fields,row,strict=True))
        item["saved_at"] = item["saved_at"].isoformat()
        # Keep the original standing separate from the deliberate budget choices in this receipt.
        for key in ("first_budget_review","budget_review"):
            if key in item["evidence"]:
                item[key] = item["evidence"].pop(key)
        result.append(item)
    return result


def workspace():
    with connect() as db:
        db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        period, revision, prefs = db.execute("SELECT period,revision,preferences FROM discovery_settings "
                                             "WHERE singleton").fetchone()
        drafts = [with_preview(dict(zip(DRAFT_FIELDS, row, strict=True))) for row in db.execute(
            "SELECT id::text,revision,address,name,budget_usd::text,entry_usd::text,policy "
            "FROM discovery_drafts ORDER BY updated_at DESC,id"
        )]
        linked_runs = [dict(zip(("run_id","draft_id","draft_revision","address","name","source","start_ms"),r,strict=True))
                       for r in db.execute("""
            SELECT r.id::text, d.id::text, (r.config->'draft'->>'revision')::integer,
                   r.config->>'leader', r.config->'draft'->>'name', r.config->>'source',
                   (r.config->>'start_ms')::bigint
            FROM shadow_runs r JOIN discovery_drafts d ON r.config->'draft'->>'id'=d.id::text
            WHERE r.config->>'mode'='shadow' AND r.config->>'source' IN ('public','replay')
            ORDER BY (r.config->>'start_ms')::bigint DESC, r.id
        """)]
        return dict(period=period, revision=revision, preferences=prefs, selections=saved_selections(db),
                    drafts=drafts,linked_runs=linked_runs)


def capture(evidence, kind):
    """Retain a bounded set of recent source observations. First-saved evidence lives with its selection."""
    digest = hashlib.sha256(json.dumps(evidence, sort_keys=True, separators=(",",":")).encode()).hexdigest()
    with connect() as db:
        if db.execute("SELECT 1 FROM discovery_observations WHERE id=%s", (digest,)).fetchone():
            return digest
        db.execute("SELECT pg_advisory_xact_lock(724321,5)")
        inserted = db.execute("INSERT INTO discovery_observations(id,family,address,kind,period,observed_at,evidence) "
                              "VALUES (%s,%s,%s,%s,%s,%s,%s) ON CONFLICT (id) DO NOTHING RETURNING id",
                              (digest,evidence["family"],evidence["address"],kind,evidence.get("period",""),
                               evidence["observed_at"],Jsonb(evidence))).fetchone()
        if inserted:
            db.execute("DELETE FROM discovery_observations WHERE id IN (SELECT id FROM discovery_observations "
                       "ORDER BY observed_at DESC,id DESC OFFSET 512)")
    return digest


def selection_receipt(row):
    return dict(zip(("address","family","name","revision","visible"),row,strict=True))


def insert_selection(db, evidence):
    family = evidence.get("family", "predictions")
    db.execute("INSERT INTO discovery_selections(family,address,name,evidence) VALUES (%s,%s,%s,%s) "
               "ON CONFLICT (family,address) DO NOTHING",
               (family,evidence["address"],evidence["name"],Jsonb(evidence)))
    row = db.execute("SELECT address,family,name,revision,visible FROM discovery_selections "
                     "WHERE family=%s AND address=%s", (family,evidence["address"])).fetchone()
    return selection_receipt(row)


def save_observation(body):
    address = address_value(body.get("address"))
    family = body.get("family")
    period = period_value(body.get("period"))
    digest = body.get("observation_id")
    if set(body) - {"address","family","period","observation_id","category"} or family not in FAMILIES or not (
            isinstance(digest,str) and re.fullmatch(r"[a-f0-9]{64}",digest)):
        raise WorkspaceError(400, "Select a verified standing from this research workspace.")
    default_category = {"predictions":"overall","combos":"combos","perps":None}[family]
    category = body.get("category", default_category)
    if category is not None and (not isinstance(category,str) or len(category)>32):
        raise WorkspaceError(400, "Invalid observation category.")
    with connect() as db:
        db.execute("SELECT pg_advisory_xact_lock(724321,5)")
        # An interrupted save can be retried after a newer standing or expiration.
        saved = db.execute("SELECT address,family,name,revision,visible FROM discovery_selections "
                           "WHERE family=%s AND address=%s AND evidence->>'observation_id'=%s "
                           "AND evidence->>'period'=%s AND coalesce(evidence->>'category',%s) IS NOT DISTINCT FROM %s",
                           (family,address,digest,period,default_category,category)).fetchone()
        if saved:
            return selection_receipt(saved)
        latest = db.execute("SELECT id,evidence FROM discovery_observations WHERE family=%s AND address=%s "
                            "AND kind='standing' AND period=%s AND coalesce(evidence->>'category',%s) IS NOT DISTINCT FROM %s "
                            "AND observed_at BETWEEN now()-interval '10 minutes' "
                            "AND now() ORDER BY observed_at DESC,id DESC LIMIT 1",(family,address,period,default_category,category)).fetchone()
        if not latest or latest[0] != digest:
            raise WorkspaceError(409, "This standing changed or expired. Refresh and review it before saving.")
        return insert_selection(db, dict(latest[1],observation_id=digest))


def save_budget_review(body):
    address = address_value(body.get("address"))
    revision = revision_value(body.get("revision"))
    token = body.get("observation_id")
    if set(body) != {"address","revision","observation_id"} or not (
            isinstance(token,str) and re.fullmatch(r"[a-f0-9]{64}",token)):
        raise WorkspaceError(400,"Choose one recorded budget decision for this saved Predictions wallet.")
    with connect() as db:
        row = db.execute("SELECT address,family,name,revision,visible,evidence FROM discovery_selections "
                         "WHERE family='predictions' AND address=%s FOR UPDATE",(address,)).fetchone()
        if not row:
            raise WorkspaceError(404,"Save this Predictions trader before attaching a budget decision.")
        evidence = row[-1]
        if evidence.get("budget_review",{}).get("observation_id") == token:
            return selection_receipt(row[:-1])
        if row[3] != revision:
            raise WorkspaceError(409,"The saved selection changed. Read the current decision before updating.")
        recorded = db.execute("SELECT evidence FROM discovery_observations WHERE id=%s AND kind='budget' "
                              "AND family='predictions' AND address=%s",(token,address)).fetchone()
        if not recorded:
            raise WorkspaceError(409,"The budget receipt expired or belongs to another wallet. Run the check again.")
        original = recorded[0]
        decision = {key:original[key] for key in ("budget_usd","entry_usd","policy","status","reason","observed_at","source")}
        decision.update(observation_id=token,market=original.get("market"),
                        minimum_cost=(original.get("book") or {}).get("minimum_cost"))
        evidence.setdefault("first_budget_review",decision)
        evidence["budget_review"] = decision
        updated = db.execute("UPDATE discovery_selections SET evidence=%s, revision=revision+1 "
                             "WHERE family='predictions' AND address=%s RETURNING address,family,name,revision,visible",
                             (Jsonb(evidence),address)).fetchone()
        return selection_receipt(updated)


def edit_selection(body):
    if set(body) != {"family","address","revision","label","note","visible"} or body["family"] not in FAMILIES:
        raise WorkspaceError(400, "Supply the saved selection and its current revision.")
    address = address_value(body["address"])
    revision = revision_value(body["revision"])
    for field, maximum in (("label",80), ("note",1000)):
        value = body[field]
        if not isinstance(value,str) or len(value) > maximum or any(not c.isprintable() and c != "\n" for c in value):
            raise WorkspaceError(400, f"Use up to {maximum} printable characters for {field}.")
    if type(body["visible"]) is not bool:
        raise WorkspaceError(400, "Choose whether to show the bookmark.")
    with connect() as db:
        row = db.execute("UPDATE discovery_selections SET label=%s,note=%s,visible=%s,revision=revision+1 "
                         "WHERE family=%s AND address=%s AND revision=%s RETURNING address,family,name,revision,visible",
                         (body["label"],body["note"],body["visible"],body["family"],address,revision)).fetchone()
        if not row:
            raise WorkspaceError(409, "This saved selection changed. Reload the workspace.")
        return selection_receipt(row)


def save_draft(draft):
    with connect() as db:
        if not db.execute("SELECT 1 FROM discovery_selections WHERE family='predictions' AND address=%s", (draft["address"],)).fetchone():
            raise WorkspaceError(400, "Save this trader to your workspace before saving the draft.")
        if draft["revision"] == 0:
            result = db.execute("""
                INSERT INTO discovery_drafts(id,revision,address,name,budget_usd,entry_usd,policy)
                VALUES (%(id)s,1,%(address)s,%(name)s,%(budget_usd)s,%(entry_usd)s,%(policy)s)
                ON CONFLICT (id) DO NOTHING RETURNING revision
            """, draft)
        else:
            result = db.execute("""
                UPDATE discovery_drafts SET revision=revision+1, address=%(address)s,
                    name=%(name)s, budget_usd=%(budget_usd)s, entry_usd=%(entry_usd)s,
                    policy=%(policy)s, updated_at=now()
                WHERE id=%(id)s AND revision=%(revision)s
                RETURNING revision
            """, draft)
        row = result.fetchone()
        if row is None:
            raise WorkspaceError(409, "This draft has changed. Reload your workspace before saving again.")
        return with_preview(dict(draft, revision=row[0]))


def update_settings(body):
    if set(body) - {"period","preferences","revision"} or not ("period" in body or "preferences" in body):
        raise WorkspaceError(400, "Supply the changed preferences and current revision.")
    revision = revision_value(body.get("revision"))
    updates = body.get("preferences", {})
    if not isinstance(updates,dict) or set(updates) - DEFAULT_PREFERENCES.keys():
        raise WorkspaceError(400, "Unknown research preference.")
    with connect() as db:
        current = db.execute("SELECT period,preferences FROM discovery_settings WHERE singleton AND revision=%s "
                             "FOR UPDATE", (revision,)).fetchone()
        if not current:
            raise WorkspaceError(409, "Settings changed in another view. Reload your workspace.")
        period = period_value(body.get("period", current[0]))
        prefs = current[1] | updates
        for field in ("budget_usd","entry_usd"):
            prefs[field] = money(prefs[field],field)
        if Decimal(prefs["entry_usd"]) > Decimal(prefs["budget_usd"]):
            raise WorkspaceError(400, "Per-entry allowance exceeds the total budget.")
        if prefs["policy"] not in EXIT_POLICIES or prefs["appearance"] not in ("system","light","dark"):
            raise WorkspaceError(400, "Choose a supported holding policy and appearance.")
        try:
            ZoneInfo(prefs["time_zone"])
        except (ValueError,TypeError,ZoneInfoNotFoundError):
            raise WorkspaceError(400, "Choose a recognized IANA display time zone.")
        db.execute("UPDATE discovery_settings SET period=%s,preferences=%s,revision=revision+1 WHERE singleton",
                   (period,Jsonb(prefs)))
        return dict(period=period,revision=revision+1,preferences=prefs)
