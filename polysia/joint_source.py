"""Project recorded Shadow observations into finite, attributable replay windows."""

import hashlib
import json

from polysia.foundation import connect
from polysia.shadow_evidence import MAX_EVENTS
from polysia.shadow_store import read


def material(value):
    return json.dumps(value, separators=(",", ":"), sort_keys=True, allow_nan=False).encode()


def windows(db, run):
    cfg, _ = read(db, run)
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
    groups, batch = [], []
    floor = cfg["start_ms"]
    byte_count, excluded, gaps = 2, 0, 0
    suspended = exhausted = False

    def close():
        nonlocal batch, byte_count
        if batch:
            groups.append((floor, batch))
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
        if (exhausted or suspended or not event or event.get("id") in conflicts or
                event.get("side") not in ("BUY", "SELL", "RESOLVE", "TICK") or event.get("leader") != cfg["leader"]):
            excluded += 1
            close()
            continue
        size = len(material(event)) + 1
        if size + 2 > 262144:
            excluded += 1
            close()
            continue
        if len(batch) == MAX_EVENTS or byte_count + size > 262144:
            close()
        batch.append((seq, event))
        byte_count += size
    close()
    recorded_count = excluded + sum(len(group) for _, group in groups)
    ceiling = db.execute("SELECT max(seq) FROM shadow_journal WHERE run_id=%s", (run,)).fetchone()[0]
    coverage = dict(observations=recorded_count, exclusions=excluded, gaps_or_conflicts=gaps,
                    eligible_windows=len(groups), through_journal_seq=ceiling,
                    clock="Recorded observations only. Poll-only settlement clocks are excluded.",
                    scope="Recorded sample. Missing activity between windows is unknown.")
    blocks = []
    for entry_floor, group in groups:
        events = [event for _, event in group]
        times = [event["received_ms"] for event in events]
        origin = dict(run=str(run), source=cfg["source"], leader=cfg["leader"],
                      first_seq=group[0][0], last_seq=group[-1][0], first_ms=min(times), entry_floor_ms=entry_floor,
                      last_ms=max(times), count=len(events))
        origin["digest"] = hashlib.sha256(material([origin, events])).hexdigest()
        # Coverage belongs to the reviewed choice as well as the events. Later bookkeeping
        # can advance the journal ceiling without changing the usable evidence.
        origin["coverage"] = coverage
        origin["digest"] = hashlib.sha256(material([origin["digest"], recorded_count, excluded, gaps, len(groups)])).hexdigest()
        blocks.append((origin, events))
    return dict(run=str(run), source=cfg["source"], leader=cfg["leader"],
                excluded=excluded, gaps=gaps), blocks


def preview(run):
    with connect() as db:
        db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        summary, blocks = windows(db, run)
    return dict(summary, windows=[origin for origin, _ in blocks])
