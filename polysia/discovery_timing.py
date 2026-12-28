"""An inactive draft's source-time question over retained independent receipts."""
from collections import defaultdict

from polysia import discovery_copy, discovery_models, strategy_policy as policy
from polysia.public_identity import outcome_key, token_id


def counts(rules, leaders, observations, *, arrivals=None):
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
            source = event.get("source_ms")
            if arrivals is not None and type(source) is int and type(arrival) is int and arrival >= source:
                arrivals.append(arrival - source)
            _, failure = policy.entry_window(rules, event, arrival, arrival)
            if failure in ("signal expired before dispatch", policy.OUTSIDE_WINDOW):
                tally["expired_on_arrival"] += 1
    return dict(tally, total=tally["inside"] + tally["outside"] + tally["unknown"])


def retained(db, draft, terms_id, *, selection=None):
    """Use one unambiguous supplied tape, atomically bound to a journal cutoff.

    Public activity cannot attest complete economic buys. Never substitute it for
    a supplied tape, merge overlapping runs, or replay to answer a preview.
    """
    rules = draft.get("rules") or {}
    if not policy.has_entry_window(rules):
        return
    address = draft["address"]
    pin = None
    if selection:
        evidence = selection[0]
        origin = evidence.get("discovery")
        if origin:
            accuracy = discovery_models.observation_identity(
                {k:v for k,v in evidence.items() if k not in ("budget_review","first_budget_review")}, "standing")
            if evidence.get("observation_id") != accuracy:
                return
            pin = (origin["buyer"].get("automatic") or {}).get("copy_result")
    # Only a dated choice may disambiguate several independent recordings.
    # An explicitly linked mirror never competes with its own follower.
    records = db.execute("""
        SELECT id::text,config,state,(SELECT max(seq) FROM shadow_journal WHERE run_id=r.id),
               EXISTS (SELECT FROM shadow_journal WHERE run_id=r.id
                       AND kind IN ('gap','pause','restored_paused','observation_capacity','conflicting_identity'))
        FROM shadow_runs r WHERE config->>'mode'='shadow' AND config->>'source'='replay'
            AND (NOT config ? 'research' OR config#>>'{research,role}'='follower' AND %s::text IS NOT NULL)
            AND config->>'leader'=%s AND (%s::text IS NULL OR id::text=%s)
        LIMIT 3
    """, (pin and pin["run"], address, pin and pin["run"], pin and pin["run"])).fetchall()
    followers = [row for row in records if row[1].get("sizing",{}).get("mode") != "mirror"]
    if len(followers) != 1 or len(records)>2:
        return
    run, cfg, state, cutoff, interrupted = followers[0]
    # Resume clears the current flag. A full-window count still needs uninterrupted coverage.
    if interrupted or state.get("paused"):
        return
    if len(records)==2:
        other = next(r for r in records if r[0] != run)
        if cfg.get("reference_run") != other[0] or other[1]["start_ms"] != cfg["start_ms"]:
            return
    start, end = cfg["start_ms"], state["cursor_ms"]
    if not cutoff or end < start or any(state.get(k) for k in ("disputes","truncated","gap","interrupted_ms")):
        return
    rows = db.execute("SELECT source_id,event FROM shadow_observations WHERE run_id=%s LIMIT 513", (run,)).fetchall()
    if not rows or len(rows)>512 or any(key != event.get("id") or event.get("leader") != address
                                       or not start <= event["received_ms"] <= end for key,event in rows):
        return
    if pin and (pin["leader"] != address or pin["sequence"] != cutoff or pin["interrupted"]
                or (pin["start_ms"],pin["through_ms"]) != (start,end)
                or not pin.get("proof") or pin["proof"]["observations"] != discovery_copy.source_stamp(dict(rows))):
        return
    ages = []
    summary = counts(rules, {address}, dict(rows).values(), arrivals=ages)
    return dict(summary, arrivals=discovery_copy.arrival_sample(ages), address=address, terms_id=terms_id,
                run=run, cutoff=str(cutoff), start_ms=start, through_ms=end, clock=rules["clock"])
