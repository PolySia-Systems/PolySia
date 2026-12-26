"""Project recorded Shadow observations into finite, attributable replay windows."""

import hashlib
import json

from polysia.foundation import connect
from polysia.shadow_evidence import MAX_TAPE_BYTES, MAX_EVENTS
from polysia.shadow_store import RunMissing


def material(value):
    return json.dumps(value, separators=(",", ":"), sort_keys=True, allow_nan=False).encode()


def windows(db, run, *, include_events=True):
    row = db.execute("SELECT config FROM shadow_runs WHERE id=%s", (run,)).fetchone()
    if not row:
        raise RunMissing("Shadow run not found")
    cfg = row[0]
    # A conflict can invalidate the original event, even when discovered later.
    conflicts = {row[0] for row in db.execute(
        "SELECT DISTINCT evidence->>'source_id' FROM shadow_journal "
        "WHERE run_id=%s AND kind='conflicting_identity'", (run,))}
    rows = db.execute(
        "SELECT j.kind, j.seq, j.occurred_ms, o.event FROM shadow_journal j LEFT JOIN shadow_observations o "
        "ON j.kind='observed' AND o.run_id=j.run_id AND o.source_id=j.evidence->>'source_id' "
        "WHERE j.run_id=%s AND j.kind IN ('observed','gap','resume','conflicting_identity',"
        "'observation_capacity','copy_result_truncated','subscription_stopped','subscription_started') "
        "ORDER BY j.seq", (run,))
    blocks, batch = [], []
    recorded_count = 0
    floor = cfg["start_ms"]
    byte_count, excluded, gaps = 2, 0, 0
    suspended = exhausted = False

    def close():
        nonlocal batch, byte_count
        if batch:
            events = [event for _, event in batch]
            times = [event["received_ms"] for event in events]
            origin = dict(run=str(run), source=cfg["source"], leader=cfg["leader"],
                          first_seq=batch[0][0], last_seq=batch[-1][0], first_ms=min(times), entry_floor_ms=floor,
                          last_ms=max(times), count=len(events))
            origin["digest"] = hashlib.sha256(material([origin, events])).hexdigest()
            blocks.append((origin, events if include_events else None))
            batch = []
            byte_count = 2

    for kind, seq, when, event in rows:
        if kind != "observed":
            close()
            if kind in ("observation_capacity", "copy_result_truncated"):
                exhausted = True
            elif kind in ("gap", "conflicting_identity"):
                suspended = True
                gaps += 1
            elif kind == "resume":
                suspended = False
                floor = max(floor, when)
            elif kind in ("subscription_started", "subscription_stopped"):
                floor = max(floor, when)
            continue
        recorded_count += 1
        if (exhausted or suspended or not event or event.get("id") in conflicts or
                event.get("side") not in ("BUY", "SELL", "RESOLVE", "TICK") or event.get("leader") != cfg["leader"]):
            excluded += 1
            close()
            continue
        size = len(material(event)) + 1
        if size + 2 > MAX_TAPE_BYTES:
            excluded += 1
            close()
            continue
        if len(batch) == MAX_EVENTS or byte_count + size > MAX_TAPE_BYTES:
            close()
        batch.append((seq, event))
        byte_count += size
    close()
    ceiling = db.execute("SELECT max(seq) FROM shadow_journal WHERE run_id=%s", (run,)).fetchone()[0]
    coverage = dict(observations=recorded_count, exclusions=excluded, gaps_or_conflicts=gaps,
                    eligible_windows=len(blocks), through_journal_seq=ceiling,
                    clock="Recorded observations only. Poll-only settlement clocks are excluded.",
                    scope="Recorded sample. Missing activity between windows is unknown.")
    for origin, _ in blocks:
        # Coverage belongs to the reviewed choice as well as the events. Later bookkeeping
        # can advance the journal ceiling without changing the usable evidence.
        origin["coverage"] = coverage
        origin["digest"] = hashlib.sha256(material([origin["digest"], recorded_count, excluded, gaps, len(blocks)])).hexdigest()
    return dict(run=str(run), source=cfg["source"], leader=cfg["leader"],
                excluded=excluded, gaps=gaps), blocks


def preview(run):
    with connect() as db:
        db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        summary, blocks = windows(db, run, include_events=False)
    return dict(summary, windows=[origin for origin, _ in blocks])
