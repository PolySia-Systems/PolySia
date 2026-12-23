"""Receipt-based public observation coverage inside the report's read-only snapshot."""

from typing import TypedDict


class PublicPolls(TypedDict):
    provider: str
    time_basis: str
    completed: int
    first_receipt_ms: int | None
    last_receipt_ms: int | None
    page_receipts: int
    incomplete_pages: int | None
    duplicate_receipts: int
    duplicate_deliveries: int | None
    deferred_attempts: None


class ObservationCoverage(TypedDict):
    source: str
    recorded_observations: int
    gap_declarations: int
    public_polls: PublicPolls | None


def observation_coverage(db, run_id, source, window=None) -> tuple[ObservationCoverage, ObservationCoverage | None]:
    """Read lifetime and optional half-open interval totals from the same receipts."""
    period = "occurred_ms >= %s AND occurred_ms < %s" if window else "FALSE"
    # GROUPING distinguishes the lifetime row from the requested interval.
    groups = ("GROUP BY GROUPING SETS ((), (selected)) HAVING GROUPING(selected)=1 OR selected"
              if window else "")
    key = "GROUPING(selected)" if window else "1"
    args = [*(window or ()), run_id]
    # A missing receipt field stays unknown. Count its supporting receipts separately.
    rows = db.execute(f"""
        WITH receipts AS (
            SELECT {period} AS selected, kind, occurred_ms, evidence->'clipped' AS clipped,
                   CASE WHEN kind='public_poll'
                          AND jsonb_typeof(evidence->'duplicates')='number'
                          AND jsonb_typeof(evidence->'count')='number'
                          AND evidence->>'duplicates' ~ '^[0-9]+$'
                          AND evidence->>'count' ~ '^[0-9]+$'
                          AND evidence->'duplicates' <= evidence->'count'
                        THEN (evidence->>'duplicates')::numeric END AS duplicates
            FROM shadow_journal WHERE run_id=%s AND kind IN ('public_poll','observed','gap')
        )
        SELECT {key}, count(*) FILTER (WHERE kind='observed'), count(*) FILTER (WHERE kind='gap'),
               count(*) FILTER (WHERE kind='public_poll'),
               min(occurred_ms) FILTER (WHERE kind='public_poll'),
               max(occurred_ms) FILTER (WHERE kind='public_poll'),
               count(*) FILTER (WHERE kind='public_poll' AND jsonb_typeof(clipped)='boolean'),
               count(*) FILTER (WHERE kind='public_poll' AND clipped='true'::jsonb),
               count(duplicates), sum(duplicates)
        FROM receipts {groups}
        """, args).fetchall()
    totals = {scope: counts for scope, *counts in rows}
    lifetime = coverage(source, totals[1])
    if not window:
        return lifetime, None
    empty = (0, 0, 0, None, None, 0, 0, 0, None)
    return lifetime, coverage(source, totals.get(0, empty))


def coverage(source, rows) -> ObservationCoverage:
    observations, gaps, completed, first, last, pages, clipped, tallied, duplicates = rows
    polls = None
    if source == "public":
        polls = PublicPolls(provider="Polymarket", time_basis="public_batch_received_utc", completed=completed,
                            first_receipt_ms=first, last_receipt_ms=last,
                            page_receipts=pages, incomplete_pages=clipped if pages else None,
                            duplicate_receipts=tallied, duplicate_deliveries=int(duplicates) if tallied else None,
                            deferred_attempts=None)
    return ObservationCoverage(source=source, recorded_observations=observations,
                               gap_declarations=gaps, public_polls=polls)
