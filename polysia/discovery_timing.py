"""An inactive draft's source-time question over retained independent receipts."""
from collections import defaultdict

from polysia import strategy_policy as policy
from polysia.public_identity import outcome_key, token_id


def counts(rules, leaders, observations):
    # Reject both actions on a fragment collision, independent of delivery order.
    candidates, owners, disputed = {}, defaultdict(set), set()
    tally = dict(inside=0, outside=0, unknown=0, unlinked=0, expired_on_arrival=0)
    for event in observations:
        if event.get("side") != "BUY":
            continue
        if not event.get("id") or event.get("leader") not in leaders:
            tally["unlinked"] += 1
            continue
        key = event["leader"], event["id"]
        if candidates.setdefault(key, event) != event:
            disputed.add(key)
        for part in policy.action_keys(event):
            owners[part].add(key)
    for group in owners.values():
        if len(group) > 1:
            disputed.update(group)
    for key, event in candidates.items():
        if (key in disputed or not outcome_key(event) or not token_id(event.get("asset"))
                or not event.get("complete") or event.get("unsupported")):
            tally["unlinked"] += 1
            continue
        issue = policy.scope_issue(rules, event)
        if issue:
            if not issue.startswith(("excluded ", "outside selected ")):
                tally["unlinked"] += 1
            continue
        if event.get("fragments"):
            try:
                # A book failure affects following, not the leader's purchase.
                policy.source_terms(dict(event, book_issue=None))
            except (ValueError, KeyError, TypeError):
                tally["unlinked"] += 1
                continue
        match, issue = policy.source_window(rules, event)
        if not match:
            tally["outside" if issue == policy.OUTSIDE_WINDOW else "unknown"] += 1
            continue
        tally["inside"] += 1
        arrival = event.get("received_ms")
        if arrival is not None:
            _, failure = policy.entry_window(rules, event, arrival, arrival)
            if failure in ("signal expired before dispatch", policy.OUTSIDE_WINDOW):
                tally["expired_on_arrival"] += 1
    return dict(tally, total=tally["inside"] + tally["outside"] + tally["unknown"])


def retained(db, draft, terms_id):
    """Use one unambiguous supplied tape, atomically bound to a journal cutoff.

    Public activity cannot attest complete economic buys. Never substitute it for
    a supplied tape, merge overlapping runs, or replay to answer a preview.
    """
    rules = draft.get("rules") or {}
    if not any(k in rules for k in ("windows", "first_seconds", "last_seconds")):
        return
    address = draft["address"]
    rows = db.execute("""
        WITH runs AS (
            SELECT id, config, state FROM shadow_runs
            WHERE config->>'mode'='shadow' AND config->>'source'='replay'
              AND config->>'leader'=%s LIMIT 2
        )
        SELECT r.id, (r.config->>'start_ms')::bigint, (r.state->>'cursor_ms')::bigint,
               (SELECT max(seq) FROM shadow_journal WHERE run_id=r.id),
               o.source_id, o.event
        FROM runs r LEFT JOIN shadow_observations o ON o.run_id=r.id
        WHERE (SELECT count(*) FROM runs)=1 AND NOT (r.state ? 'disputes')
        LIMIT 513
    """, (address,)).fetchall()
    if not rows or len(rows) > 512:
        return
    run, start, end, cutoff = rows[0][:4]
    events = [event for *_, key, event in rows if key is not None and key == event.get("id")
              and event.get("leader") == address and start <= event["received_ms"] <= end]
    if not events or len(events) != len(rows) or not cutoff or end < start:
        return
    return dict(counts(rules, {address}, events), address=address, terms_id=terms_id,
                run=str(run), cutoff=str(cutoff), start_ms=start, through_ms=end, clock=rules["clock"])
