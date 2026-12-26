"""Read-only review and locked writes of inactive strategy revisions."""

from psycopg.types.json import Jsonb

from polysia import discovery_review, discovery_timing
from polysia.draft_records import DRAFT_SELECT
from polysia.errors import Failure, WorkspaceError
from polysia.foundation import connect, control_stamp, database_instance
from polysia.preview import describe
from polysia.projections import projected
from polysia.strategy_models import CreateReviewedDraft, DraftCreate, DraftEdit, DraftInput, EditReviewedDraft
from polysia.strategy_terms import review_stamp, rules as review_rules, save_reference, terms, terms_digest, terms_id


def with_preview(draft):
    facts = terms(draft)
    return dict(draft, terms_id=terms_digest(facts), preview=describe(facts))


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


def saved_drafts(db, instance):
    return [
        persisted_draft(instance, with_preview({k: v for k, v in row.items() if v is not None}))
        for row in projected(db, DraftInput, DRAFT_SELECT + " ORDER BY d.updated_at DESC,d.id")
    ]


def preview(body: DraftCreate | DraftEdit):
    draft = body.model_dump(exclude_unset=True)
    rendered = with_preview(draft)
    with connect() as db:
        db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        instance = database_instance(db)
        check_edit(db, instance, draft)
        review = review_stamp(instance, "save", draft, rendered["terms_id"])
        proposal = {}
        saved = db.execute("""SELECT evidence, floor(extract(epoch FROM clock_timestamp())*1000)::bigint
            FROM discovery_selections WHERE family='predictions' AND address=%s""", (draft["address"],)).fetchone()
        if saved:
            decision = discovery_review.decision_link(saved[0],draft,rendered["terms_id"],saved[1])
            if decision:
                proposal["decision"] = decision
        timing = discovery_timing.retained(db, draft, rendered["terms_id"], selection=saved)
        if timing is not None:
            proposal["timing"] = timing
        if body.revision:
            from polysia.foundation import validate_mode
            validate_mode()
            receipt = db.execute("SELECT terms_id FROM draft_receipts WHERE draft_id=%s AND revision=%s",
                                 (body.id, body.revision)).fetchone()
            if receipt and receipt[0] == rendered["terms_id"]:
                proposal["live"] = dict(draft=body.id, revision=body.revision, terms_id=receipt[0],
                                        mode="live", decision="disabled", authorized_debit="0", account=None)
        return dict(proposal, base=draft, rules=review_rules(body.policy), preview=rendered["preview"], terms_id=rendered["terms_id"],
                    review=review, save_reference=save_reference(review),
                    activation_review=review_stamp(instance, "activate", draft, rendered["terms_id"]) if body.revision else None)


def save_draft(body: CreateReviewedDraft | EditReviewedDraft):
    review = body.review
    draft = body.model_dump(exclude={"review"}, exclude_unset=True)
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
