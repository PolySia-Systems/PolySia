"""Persisted strategy projection. Each caller chooses its transaction, lock and proof."""

from polysia.projections import projected
from polysia.strategy_models import DraftInput
from polysia.value_types import ObservationId


DRAFT_COLUMNS = """
    d.id::text AS id, d.revision, d.address, d.name, d.budget_usd::text AS budget_usd,
    d.entry_usd::text AS entry_usd, d.policy, d.sizing, d.rules
"""
DRAFT_SELECT = f"SELECT {DRAFT_COLUMNS} FROM discovery_drafts d"


class ReceiptedDraft(DraftInput):
    terms_id: ObservationId


def locked_draft(db, key):
    row = projected(db, DraftInput, DRAFT_SELECT + " WHERE d.id=%s FOR SHARE", (key,)).fetchone()
    if row is not None:
        return {key: value for key, value in row.items() if value is not None}


def reviewed_draft(db, key):
    return projected(db, ReceiptedDraft, f"""
        SELECT {DRAFT_COLUMNS}, r.terms_id FROM discovery_drafts d
        JOIN draft_receipts r ON r.draft_id=d.id AND r.revision=d.revision
        WHERE d.id=%s FOR SHARE OF d
    """, (key,)).fetchone()
