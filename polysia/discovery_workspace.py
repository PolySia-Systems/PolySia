"""Saved selections, preferences and consistent workspace readback."""

from contextlib import nullcontext
from datetime import UTC, datetime
import re
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import psycopg
from psycopg.types.json import Jsonb

from polysia.discovery_models import DiscoveryLayout, LinkedRun, SelectionReceipt, observation_identity, stored_layout
from polysia.drafts import saved_drafts
from polysia.errors import Failure, WorkspaceError
from polysia.foundation import connect, database_instance
from polysia.projections import projected
from polysia.storage_schema import DEFAULT_PREFERENCES
from polysia.strategy_policy import EXIT_POLICIES, affordable
from polysia.value_types import address_value, money, period_value, revision_value


FAMILIES = ("predictions", "combos", "perps")


class SelectionRow(SelectionReceipt):
    label: str
    note: str
    saved_at: datetime
    evidence: dict


class RetainedSelection(SelectionReceipt):
    evidence: dict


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


def settings(db):
    period, revision, prefs, change = db.execute("SELECT period,revision,preferences,change_record FROM discovery_settings "
                                         "WHERE singleton").fetchone()
    if "discovery_layout" in prefs:
        prefs["discovery_layout"] = stored_layout(prefs["discovery_layout"])
    # Both reads carry the same bounded checkpoint from the same row version.
    result = dict(period=period, revision=revision, preferences=prefs)
    if change:
        result["change"] = change
        if change.get("command"):
            result["command"] = change["command"]
    return result


def read_settings():
    with connect() as db:
        db.execute("SET TRANSACTION READ ONLY")
        return settings(db)


def workspace():
    with connect() as db:
        db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        defaults = settings(db)
        instance = database_instance(db)
        drafts = saved_drafts(db, instance)
        linked_runs = list(projected(db, LinkedRun, """
            SELECT r.id::text AS run_id, d.id::text AS draft_id,
                   (r.config->'draft'->>'revision')::integer AS draft_revision,
                   r.config->>'leader' AS address, r.config->'draft'->>'name' AS name,
                   r.config->>'source' AS source, (r.config->>'start_ms')::bigint AS start_ms
            FROM shadow_runs r JOIN discovery_drafts d ON r.config->'draft'->>'id'=d.id::text
            WHERE r.config->>'mode'='shadow' AND r.config->>'source' IN ('public','replay')
            ORDER BY start_ms DESC, r.id
        """))
        return dict(**defaults, selections=saved_selections(db),
                    drafts=drafts, linked_runs=linked_runs)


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


def update_settings(body, *, authorize=nullcontext):
    receipt = {"command":body["command"]} if "command" in body else {}
    if set(body) - {"period","preferences","revision","command"} or not ("period" in body or "preferences" in body):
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
        current = db.execute("SELECT period,preferences,change_record FROM discovery_settings WHERE singleton AND revision=%s "
                             "FOR UPDATE", (revision,)).fetchone()
        if not current:
            raise WorkspaceError(Failure.CONFLICT, "Settings revision changed. Read back the current settings before retrying.")
        period = period_value(body.get("period", current[0]))
        prefs = current[1] | updates
        if "discovery_layout" in prefs:
            views = stored_layout(current[1].get("discovery_layout"))
            prefs["discovery_layout"] = stored_layout(views | updates.get("discovery_layout", {}))
        if prefs["operations_refresh"] not in ("normal", "reduced"):
            raise WorkspaceError(Failure.INVALID, "Choose an Operations refresh interval.")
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
        keys = [key for key, value in prefs.items() if current[1].get(key) != value]
        if period != current[0]:
            keys.append("period")
        if not keys:
            return dict(period=period, revision=revision, preferences=prefs)
        previous = dict(period=current[0], revision=revision, preferences=current[1])
        last = current[2] or {}
        if last.get("command"):
            previous["command"] = last["command"]
        # Keep a bounded last-write stamp, never a chain of previous settings.
        # Missing evidence after an older upgrade or console restore stays unknown.
        earlier = {}
        for key in (current[1].keys() | {"period"}) - set(keys):
            if revision == 0:
                earlier[key] = dict(revision=0,changed_at=None)
            elif key in last.get("keys",()):
                earlier[key] = dict(revision=revision,changed_at=last["changed_at"])
            elif key in last.get("earlier",{}):
                earlier[key] = last["earlier"][key]
        with authorize():
            change = dict(previous=previous, keys=sorted(keys), earlier=earlier,
                          changed_at=datetime.now(UTC).isoformat(), **receipt)
            db.execute("""UPDATE discovery_settings SET period=%s,preferences=%s,revision=revision+1,
                       change_record=%s WHERE singleton""", (period,Jsonb(prefs),Jsonb(change)))
            db.commit()
        return dict(period=period,revision=revision+1,preferences=prefs,**receipt)
