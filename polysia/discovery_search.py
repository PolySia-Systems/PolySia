"""Durable, finite grants for the bounded overall Predictions search."""

from contextlib import contextmanager
from copy import deepcopy
from time import monotonic
from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal
from functools import partial
from itertools import batched
from uuid import UUID

from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from polysia import (discovery_data as data, discovery_sample as sample, discovery_capture, discovery_cost,
                     discovery_history, discovery_review, read_limits)
from polysia.backup_capacity import capacity_warning, MIB
from polysia.errors import Failure, WorkspaceError
from polysia.foundation import connect, MaintenanceActive
from polysia.pricing import milliseconds
from polysia.discovery_models import ResearchTrial, conflict
from polysia.search_contract import ATTEMPTS_PER_CHECK, METHOD, SCHEDULED_CYCLES, SEED, check_grant
from polysia.storage_schema import INVALID_SEARCH, HISTORY_REFS
import psycopg


LEASE_MS = 45_000
PUBLICATION_MS = 5_000
# Separate from publication. Allow a final connection, hold and ticket settlement.
TRIAL_CLEANUP_MS = 5_000
INTERVAL_MS = 90_000
MAX_SEARCHES = 16
MAX_ACTIONS = 128
PAGE_BYTES = MIB
# A retained result can be inspected without extending the grant.
RETIRE_AT = f"""expires_ms + CASE WHEN (scope->>'cycles')::int >= {SCHEDULED_CYCLES}
             THEN 7776000000 ELSE 86400000 END"""
NOW = "floor(extract(epoch FROM clock_timestamp())*1000)::bigint"


def bound_trial_wait(db):
    from polysia.shadow_match_worker import remaining
    from polysia.foundation import STATEMENT_TIMEOUT_MS
    timeout = min(STATEMENT_TIMEOUT_MS, max(1, int(remaining() * 1000)))
    db.execute("SELECT set_config('statement_timeout', %s, true)", (str(timeout),))


@contextmanager
def locked(*, trial=False):
    with connect() as db, db.cursor(row_factory=dict_row) as cur:
        if trial:
            bound_trial_wait(db)
        # Serialize grant changes only. Public I/O never holds this lock.
        cur.execute("SELECT pg_advisory_xact_lock(81074006)")
        state = cur.execute(f"""SELECT instance_id::text AS lifetime, {NOW} AS now, held
            FROM public.schema_metadata CROSS JOIN public.read_policy WHERE singleton""").fetchone()
        if not state:
            raise conflict()
        yield cur, state


def has_capacity(cur, reserve):
    size = cur.execute("SELECT pg_database_size(current_database()) AS bytes").fetchone()["bytes"]
    return not capacity_warning(size + reserve)


def retire_expired(cur, now):
    # Keep operation identities and spent units as tombstones. An acknowledgement
    # lost before retirement can never reauthorize a new grant under the same ID.
    cur.execute(f"""UPDATE public.discovery_searches SET phase='stopped', reason='expired',
        generation=generation+1,lease_ms=0,checkpoint='[]',published='[]'
        WHERE (phase!='stopped' OR published!='[]' OR checkpoint!='[]')
        AND {RETIRE_AT}<=%s""", (now,))
    if cur.rowcount:
        cur.execute("""DELETE FROM discovery_flows f USING discovery_searches s
                       WHERE s.id=f.search_id AND s.phase='stopped' AND s.published='[]'""")
        cur.execute("""DELETE FROM discovery_history h USING discovery_searches s
                       WHERE s.id=h.search_id AND s.phase='stopped' AND s.published='[]'""")
        prune(cur)


def load(cur, search):
    row = cur.execute("SELECT * FROM public.discovery_searches WHERE id=%s FOR UPDATE", (search,)).fetchone()
    if not row:
        raise WorkspaceError(Failure.ABSENT, "Search unavailable. Check saved research.")
    return row


def pages(cur, keys):
    if not keys:
        return []
    rows = cur.execute("SELECT id,facts FROM public.discovery_pages WHERE id=ANY(%s)", (keys,)).fetchall()
    values = {row["id"]: row["facts"] for row in rows if sample.digest(row["facts"]) == row["id"]}
    if any(key not in values for key in keys):
        raise WorkspaceError(Failure.INCOMPATIBLE, "Stored search evidence is incomplete.")
    return [values[key] for key in keys]


def prune(cur, displaced=None):
    candidates = "p.id = ANY(%s) AND " if displaced is not None else ""
    cur.execute(f"""DELETE FROM public.discovery_pages p WHERE {candidates}p.id NOT IN (
        SELECT jsonb_array_elements_text(published || checkpoint) FROM public.discovery_searches
        UNION ALL {HISTORY_REFS})""", (displaced,) if displaced is not None else ())


def retained_bytes(cur, search, parts):
    # A null part makes absence uncertain, just as in NOT IN over the flattened history.
    return cur.execute("""SELECT coalesce(sum(octet_length(p.facts::text)),0) AS n
        FROM discovery_pages p WHERE p.id=ANY(%s) AND NOT EXISTS (
            SELECT FROM discovery_history h WHERE h.search_id=%s AND (p.id=ANY(h.parts)) IS NOT FALSE
        )""", (parts, search)).fetchone()["n"]


def ceiling(scope):
    return min(scope["units"],scope.get("ceiling",scope["units"]))


def authorized(row, state):
    return (not state["held"] and str(row["lifetime"]) == state["lifetime"]
            and row["created_ms"] <= state["now"] < row["expires_ms"]
            and row["attempts"] < ceiling(row["scope"])
            and row["cycles"] < row["scope"]["cycles"])


def receipt(cur, row, reference):
    """Freeze the applied effect in the same transaction, before worker dispatch."""
    scope = row["scope"]
    return dict(reference=str(reference), lifetime=str(row["lifetime"]), search=str(row["id"]),
                **({"trial":scope["trial"], "runs":run_count(cur,row["id"])} if "trial" in scope else {}),
                **({"settlements":True} if scope.get("settlements") else {}),
                enrich=scope.get("enrich",False),
                generation=row["generation"], phase=row["phase"], used=row["attempts"],
                completed=row["cycles"], ceiling=ceiling(scope), units=scope["units"],
                minutes=scope["minutes"], cycles=scope["cycles"], expires_ms=row["expires_ms"])


# A viewer may join a shared start but cannot transfer its authority.
# Both the read model and the locked write use the same decision.
CONTROL = """SELECT reference FROM public.discovery_requests r
    WHERE r.search_id=s.id AND (r.reference=s.id OR request->'command'->>'action'<>'start')
    ORDER BY (request->'applied'->>'generation')::int DESC LIMIT 1"""
VALIDATED = f"SELECT s.*, ({INVALID_SEARCH}) AS invalid FROM public.discovery_searches s"
GRANTS = f"""SELECT s.*, ({RETIRE_AT}) AS retain_until_ms, ({CONTROL}) AS control, ({INVALID_SEARCH}) AS invalid,
    (SELECT count(*) FROM discovery_requests r WHERE r.search_id=s.id
     AND r.request->'command'->>'action'<>'start') AS edits
    FROM public.discovery_searches s"""


def actions(row, state):
    if row["invalid"]:
        return None
    if row["phase"] == "stopped" or str(row["lifetime"]) != state["lifetime"] or state["held"]:
        return []
    allowed = ["stop"]
    if (row["phase"] != "complete" and row["edits"] < MAX_ACTIONS
            and row["created_ms"] <= state["now"] < row["expires_ms"]):
        allowed.append("limit")
        if row["phase"] == "paused" and authorized(row, state):
            allowed.append("resume")
    return allowed


def submit(command):
    """Resolve the action first. Replays and concurrent viewers cannot extend a grant."""
    if command.action == "start":
        check_grant(command)
    request = command.model_dump(exclude_none=True)
    if not request.get("settlements"):
        request.pop("settlements",None)
    with locked() as (cur, state):
        if command.lifetime != state["lifetime"]:
            raise conflict()
        known = cur.execute("SELECT * FROM public.discovery_requests WHERE reference=%s",
                            (command.reference,)).fetchone()
        if known:
            if known["request"]["command"] != request:
                raise conflict()
            return known["search_id"], False
        now = state["now"]
        if command.action == "start":
            scope = dict(method=METHOD, units=command.units, cycles=command.cycles,
                         minutes=command.minutes, seed=SEED, enrich=command.enrich)
            if command.settlements:
                scope["settlements"]=True
            if command.trial:
                scope["trial"]=request["trial"]
            if state["held"]:
                raise conflict()
            retire_expired(cur, now)
            counts = cur.execute("""SELECT count(*) AS jobs,
                (SELECT count(*) FROM public.discovery_requests WHERE request->'command'->>'action'='start'
                  AND search_id IN (SELECT id FROM public.discovery_searches WHERE phase!='stopped'))
                AS actions FROM public.discovery_searches WHERE phase!='stopped'""").fetchone()
            if counts["actions"] >= MAX_ACTIONS or not has_capacity(cur, 3 * PAGE_BYTES):
                raise WorkspaceError(Failure.UNAVAILABLE, "Search capacity reached. Check backup headroom and retained searches.")
            shared = cur.execute(GRANTS + """ WHERE lifetime=%s AND scope=%s
                AND phase IN ('ready','running') AND expires_ms>%s ORDER BY created_ms LIMIT 1""",
                (command.lifetime, Jsonb(scope), now)).fetchone()
            if shared:
                if shared["invalid"]:
                    raise conflict()
                search = shared["id"]
            else:
                if counts["jobs"] >= MAX_SEARCHES:
                    raise WorkspaceError(Failure.UNAVAILABLE, "Search history is full. Review retained searches.")
                search = UUID(command.reference)
                cur.execute("""INSERT INTO public.discovery_searches(id,lifetime,scope,phase,created_ms,expires_ms,due_ms)
                    VALUES (%s,%s,%s,'ready',%s,%s,%s)""",
                    (search, command.lifetime, Jsonb(scope), now, now + command.minutes * 60_000, now))
            dispatch = not shared
        else:
            row = cur.execute(GRANTS + " WHERE s.id=%s FOR UPDATE OF s", (command.search,)).fetchone()
            if (not row or row["generation"] != command.generation
                    or command.action not in (actions(row, state) or ())):
                raise conflict()
            search = row["id"]
            dispatch = command.action == "resume"
            if command.action == "limit":
                if command.ceiling > row["scope"]["units"]:
                    raise conflict()
                # The original grant remains the absolute maximum. An edit
                # revokes every outstanding lease, including an increase.
                cur.execute("""UPDATE public.discovery_searches SET scope=%s,
                    phase='paused', reason='adjusted',generation=generation+1,lease_ms=0 WHERE id=%s""",
                    (Jsonb(row["scope"] | dict(ceiling=command.ceiling)),search))
            elif dispatch:
                # Restoring permission never shortens a scheduled wait or retry delay.
                cur.execute("""UPDATE public.discovery_searches SET phase='ready',reason='',generation=generation+1,
                    due_ms=greatest(due_ms,%s) WHERE id=%s""", (now, search))
            else:
                cur.execute("""UPDATE public.discovery_searches SET phase='stopped',reason='retired',
                    generation=generation+1,lease_ms=0,checkpoint='[]',published='[]' WHERE id=%s""", (search,))
                cur.execute("DELETE FROM discovery_history WHERE search_id=%s",(search,))
                cur.execute("DELETE FROM discovery_flows WHERE search_id=%s",(search,))
                prune(cur)
        applied = receipt(cur,load(cur,search), command.reference)
        cur.execute("INSERT INTO public.discovery_requests VALUES (%s,%s,%s)",
                    (command.reference, search, Jsonb(dict(command=request, applied=applied))))
        return search, dispatch


def debit(search, generation, db, lifetime, now, cost, *, reserve=0, work=None):
    # Called only by the installation's shared physical admission transaction.
    charged = db.execute("""UPDATE public.discovery_searches SET attempts=attempts+%s
        WHERE id=%s AND lifetime=%s AND generation=%s AND phase='running' AND created_ms<=%s
          AND expires_ms>%s AND lease_ms>%s
          AND attempts+%s<=least((scope->>'units')::int,(scope->>'ceiling')::int)
          AND cycles<(scope->>'cycles')::int RETURNING attempts""",
        (cost, search, lifetime, generation, now, now, now, cost+reserve)).fetchone() is not None
    if charged and work is not None:
        work.charged += cost
    return charged


def pause(cur, search, reason):
    # Pin the terminal worker result on its issuing command in this transaction.
    # A second pause needs a new resume. Never rewrite the applied receipt.
    row = cur.execute(f"""UPDATE public.discovery_searches s SET phase='paused', reason=%s,
        generation=generation+1,lease_ms=0 WHERE id=%s AND phase IN ('ready','running')
        RETURNING ({CONTROL}) AS control,generation,attempts,cycles""", (reason, search)).fetchone()
    if not row:
        raise conflict()
    mark = [row["generation"], row["attempts"], row["cycles"]]
    cur.execute("""UPDATE public.discovery_requests SET request=jsonb_set(request,'{pause}',%s)
        WHERE reference=%s AND NOT request ? 'pause'""", (Jsonb(mark), row["control"]))
    if cur.rowcount != 1:
        raise conflict()


def claim(search):
    with locked() as (cur, state):
        row = cur.execute(VALIDATED + " WHERE s.id=%s FOR UPDATE OF s", (search,)).fetchone()
        if not row or row["invalid"]:
            raise conflict()
        now = state["now"]
        if row["phase"] not in ("ready", "running") or row["due_ms"] > now or row["lease_ms"] > now:
            return
        if not authorized(row, state):
            pause(cur, search, "limit")
            return
        if not has_capacity(cur, 3 * PAGE_BYTES):
            pause(cur, search, "storage")
            return
        checkpoint = row["checkpoint"]
        if not current_pages(pages(cur, checkpoint), now):
            checkpoint = []
        generation = row["generation"] + 1
        cur.execute("""UPDATE public.discovery_searches SET phase='running', reason='', generation=%s,
            lease_ms=%s,checkpoint=%s WHERE id=%s""", (generation, now + LEASE_MS, Jsonb(checkpoint), search))
        if row["checkpoint"] and not checkpoint:
            prune(cur)
        return generation, len(checkpoint)


def datetime_ms(page):
    return milliseconds(datetime.fromisoformat(page["observed_at"]))


def current_pages(receipts, now):
    return all(0 <= now - datetime_ms(p) < data.FRESH_SECONDS*1000
               for p in receipts)


def cadence(scope):
    if scope["cycles"] < SCHEDULED_CYCLES:
        return INTERVAL_MS
    return max(INTERVAL_MS, scope["minutes"] * 60_000 // scope["cycles"])


@dataclass(frozen=True)
class TrialPermit:
    identity: dict
    generation: int
    trial: ResearchTrial
    bound_wait = staticmethod(bound_trial_wait)

    def check(self, db, *, final=False):
        """Do not hold admission or control locks during matching. Fence the commit after any wait."""
        from polysia.shadow_match_worker import remaining
        remaining()
        if final:
            self.bound_wait(db)
            db.execute("SELECT singleton FROM read_policy WHERE singleton FOR SHARE")
            db.execute("SELECT id FROM discovery_searches WHERE id=%s FOR SHARE", (self.identity["search"],))
        row = db.execute(
            f"""SELECT s.scope->'trial',s.cycles
            FROM discovery_searches s CROSS JOIN schema_metadata m CROSS JOIN read_policy p
            WHERE s.id=%s AND s.lifetime=m.instance_id AND p.singleton AND NOT p.held
              AND s.generation=%s AND s.phase='running' AND s.created_ms<={NOW}
              AND {NOW}<least(s.expires_ms,s.lease_ms)
              AND NOT ({INVALID_SEARCH})""",
            (self.identity["search"], self.generation),
        ).fetchone()
        remaining()
        if not row or row[0] != self.trial.model_dump():
            raise conflict()
        return row[1] + 1


def reserve_trial(search, generation, trial, address, start, tapes):
    """The committed run itself is the debit. Allocate all arms or none, even on a lost reply."""
    from polysia import shadow_match_worker, shadow_store

    identity = dict(search=str(search), input=sample.digest(tapes))
    grant = TrialPermit(identity, generation, trial)
    with shadow_match_worker.poll_slot(research=True), locked(trial=True) as (cur, _):
        db = cur.connection
        grant.check(db)
        runs = db.execute(
            "SELECT id,config FROM shadow_runs WHERE config#>>'{research,search}'=%s", (str(search),)
        ).fetchall()
        group = [(k, c) for k, c in runs if c["research"]["input"] == identity["input"]]
        old = {c["research"]["role"]: k for k, c in group}
        if group and (len(group) != len(old) or set(old) != set(tapes)):
            raise conflict()
        if not group and (
            len(runs) + len(tapes) > trial.max_runs or not has_capacity(cur, len(tapes) * PAGE_BYTES)
        ):
            return {}
        batch = {}
        for role in tapes:
            permit = TrialPermit(dict(identity, role=role), generation, trial)
            key = old.get(role)
            if not key:
                key = shadow_store.create(
                    db,
                    leader=address,
                    budget=Decimal(trial.budget_usd),
                    entry=Decimal(trial.entry_usd),
                    policy=trial.policy,
                    source="replay",
                    start_ms=start,
                    sizing={"mode": "mirror"} if role == "mirror" else None,
                    reference_run=batch["mirror"][0] if role == "follower" else None,
                    permit=permit,
                )
            batch[role] = key, permit
        grant.check(db, final=True)
        return batch


def run_counts(cur, searches):
    """Count every committed role, including interrupted batches, once per search."""
    totals = dict.fromkeys(map(str, searches), 0)
    if len(totals) == 1:
        key, = totals
        totals[key] = run_count(cur, key)
    elif totals:
        rows = cur.execute("""SELECT config#>>'{research,search}' AS search, count(*) AS n
            FROM shadow_runs WHERE config#>>'{research,search}' = ANY(%s)
            GROUP BY 1""", (list(totals),)).fetchall()
        totals.update((row["search"], row["n"]) for row in rows)
    return totals


def run_count(cur, search):
    return cur.execute("SELECT count(*) AS n FROM shadow_runs WHERE config#>>'{research,search}'=%s",
                       (str(search),)).fetchone()["n"]


def resources(cur, search):
    usage = cur.execute("SELECT request->'usage' AS usage FROM discovery_requests WHERE reference=%s",
                        (search,)).fetchone()["usage"]
    return dict(runs=run_count(cur, search), usage=usage or {})


def prior_cycle(cur, row):
    if not row["cycles"]:
        return None
    old = cur.execute("""SELECT parts,record,revision FROM discovery_history
                         WHERE search_id=%s AND cycle=%s""", (row["id"], row["cycles"])).fetchone()
    if not old:
        raise conflict()
    return old


def archive(cur, row, keys, receipts, frame, due, work, old, previous_trade):
    """Reuse unchanged content while preserving each original observation clock."""
    cycle = row["cycles"] + 1
    signatures = [sample.digest({k:v for k,v in p.items() if k!="observed_at"}) for p in receipts]
    parts = list(keys)
    overlap = "initial"
    changed = len(frame["findings"])
    if old:
        for i, key in enumerate(signatures):
            if key == old["record"]["signatures"][i]:
                parts[i] = old["parts"][i]
        # Only the trade page already verified for this locked publication can be reused.
        before = (pages(cur, row["published"][:-1]) + [previous_trade]
                  if previous_trade is not None else pages(cur, row["published"]))
        prior = sample.cohort(before[:2],before[2])["findings"]
        current = frame["findings"]
        def facts(entry):
            if not entry or "automatic" not in entry:
                return entry
            return dict(entry,automatic={k:v for k,v in entry["automatic"].items() if k!="revision"})
        changed = sum(facts(prior.get(a)) != facts(current.get(a)) for a in prior.keys() | current.keys())
        earlier, later = ({sample.digest(r) for r in page["rows"]} for page in (before[2],receipts[2]))
        overlap = "empty" if not earlier or not later else "shared" if earlier & later else "disjoint"
    # First sightings are append-only for this grant. Re-entry and a change of
    # page order never count a wallet twice. A sample is not a continuous tape.
    discovered = sorted(frame["findings"])
    new = cur.execute("""SELECT address FROM unnest(%s::text[]) w(address)
                         EXCEPT SELECT jsonb_array_elements_text(record->'first')
                         FROM discovery_history WHERE search_id=%s ORDER BY 1""",
                      (discovered,row["id"])).fetchall()
    first = [r["address"] for r in new]
    total = (old["record"]["summary"]["total_buyers"] if old else 0)+len(first)
    summary = dict(cycle=cycle,observed_at=receipts[2]["observed_at"],new_buyers=len(first),
                   total_buyers=total,changed=changed,overlap=overlap,
                   interval_ms=cadence(row["scope"]),next_due_ms=due,used=row["attempts"],
                   late_ms=max(0,datetime_ms(receipts[2])-row["due_ms"]))
    plan = discovery_review.freeze((receipts, frame, row["attempts"], None), row["id"], cycle,
                                    row["created_ms"], cadence(row["scope"]))
    tracked = old["record"]["review"].get("tracked",[]) if old and old["record"].get("review") else []
    plan["tracked"] = list(dict.fromkeys([*tracked, *plan["slots"]["research"], *plan["audit"],
                                         *(a for group in plan["slots"].values() for a in group)]))[:24]
    # Bind the trade page and each batch of up to twenty corrected payouts.
    plan["trades"] = parts[2]
    settlements = receipts[2].get("settlements", {})
    plan["resolutions"] = dict.fromkeys(settlements.get("withheld", [])) | settlements.get("outcomes", {})
    # The source timestamps and the replay cursor are not knowledge timestamps.
    plan["sealed_ms"] = cur.execute(f"SELECT {NOW} AS ms").fetchone()["ms"]
    if plan["sealed_ms"]>=min(row["expires_ms"],row["lease_ms"]):
        raise conflict()
    plan["planned"] = row["scope"]["cycles"]
    if "trial" in row["scope"]:
        plan.update(resources(cur,row["id"]))
        meter = receipts[2]["recording"]
        counts = [v["status"] for v in meter["wallets"].values()]
        summary["recording"] = dict(status=meter["status"], tested=counts.count("tested"),
                                    invalid=counts.count("invalid"), limited=counts.count("capacity"),
                                    incomplete=sum(s not in ("tested", "capacity", "invalid") for s in counts))
    plan["retained_bytes"] = retained_bytes(cur, row["id"], parts)
    started = row["lease_ms"]-LEASE_MS
    # Allow one normal execution lease from each fixed due time. A late
    # publication remains inspectable but never backdates a confirmation.
    deadline = started - (started-row["created_ms"]) % plan["interval_ms"] + LEASE_MS
    plan["review_ms"] = min(row["expires_ms"], deadline)
    plan["costs"] = discovery_cost.costs(work,plan["slots"],plan["audit"],LEASE_MS,
        ceiling(row["scope"])-row["attempts"]+(work.charged if work else 0), cycle=cycle,
        duration_ms=row["expires_ms"] - row["created_ms"])
    record = dict(summary=summary,first=first,signatures=signatures,
                  review=plan, decision=sample.digest(plan), times=[r["observed_at"] for r in receipts])
    cur.execute("""INSERT INTO discovery_history(search_id,cycle,revision,parts,record)
                   VALUES (%s,%s,%s,%s,%s)""", (row["id"],cycle,frame["revision"],parts,Jsonb(record)))


def dated(cur, row, cycle):
    item = cur.execute("""SELECT parts,revision,record FROM discovery_history
                          WHERE search_id=%s AND cycle=%s""", (row["id"],cycle)).fetchone()
    if not item:
        raise WorkspaceError(Failure.ABSENT, "This search does not have that completed check.")
    receipts = [dict(p,observed_at=when) for p,when in
                zip(pages(cur,item["parts"]), item["record"]["times"],strict=True)]
    frame = sample.cohort(receipts[:2],receipts[2])
    if frame["revision"] != item["revision"]:
        raise conflict()
    return receipts, frame, item["record"]


def previous(cur, row, cycle):
    receipts, frame, record = dated(cur, row, cycle)
    return receipts[0], frame, record["summary"]


def recorded_plan(row, cycle, revision, record):
    plan = record.get("review")
    if plan is None:
        return
    if (sample.digest(plan) != record.get("decision") or plan["revision"] != revision
            or plan["search"] != str(row["id"]) or plan["cycle"] != cycle
            or plan["method"] != discovery_review.METHOD or plan["attempts"] != record["summary"]["used"]
            or plan["created_ms"] != row["created_ms"] or plan["attempts"] > row["attempts"]
            or plan["interval_ms"] != cadence(row["scope"])
            or not row["created_ms"] <= plan["sealed_ms"] < row["expires_ms"]):
        raise conflict()
    return plan


def comparison_history(cur, row, start, end, facts):
    """Read compact receipts and each distinct intervening trade page once."""
    records = []
    updates = {}
    middle = set()
    last = row["created_ms"]-1
    used = 0
    cur.execute("""SELECT cycle,revision,record,parts[3] AS trades FROM discovery_history
                   WHERE search_id=%s AND cycle<=%s ORDER BY cycle""", (row["id"],end))
    for item in cur:
        cycle = item["cycle"]
        record = recorded_plan(row,cycle,item["revision"],item["record"])
        if (not record or record.get("trades") != item["trades"] or cycle!=len(records)+1
                or record["sealed_ms"]<=last or record["attempts"]<used):
            raise conflict()
        last, used = record["sealed_ms"], record["attempts"]
        if start < cycle < end:
            updates.update(record["resolutions"])
            middle.add(item["trades"])
        records.append(record)
    if len(records)!=end:
        raise conflict()
    middle.difference_update((records[start-1]["trades"], records[end-1]["trades"]))
    for batch in batched(middle, 8):
        for page in pages(cur, list(batch)):
            facts.observe(page["rows"])
    latest = end==row["cycles"]
    if latest and "trial" in row["scope"]:
        records[-1] = dict(records[-1], **resources(cur,row["id"]))
    now = cur.execute(f"SELECT {NOW} AS ms").fetchone()["ms"] if latest else None
    return discovery_review.schedule(records,as_of=now,spent=row["attempts"] if latest else None), updates


def review(request, *, for_assessment=False):
    first, later = publication(request.source, request.later, for_assessment=for_assessment)
    frame = discovery_review.Frame(first)
    return discovery_review.report(request, frame, later), frame


def publication(point, follow_up=None, *, for_assessment=False):
    """Read only the chosen versions from one grant. Never substitute the newest check."""
    if follow_up:
        follow_up.require_after(point)
    with connect() as db, db.cursor(row_factory=dict_row) as cur:
        cur.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        row = cur.execute(VALIDATED + f""" WHERE s.id=(
            SELECT search_id FROM discovery_requests WHERE reference=%s)
            AND {RETIRE_AT}>{NOW}
            AND ((s.phase!='stopped' AND s.lifetime=(SELECT instance_id FROM schema_metadata)
                  AND NOT (SELECT held FROM read_policy WHERE singleton))
                 OR (%s AND (s.scope->>'cycles')::int >= {SCHEDULED_CYCLES} AND
                     (s.phase!='stopped' OR s.reason='restored')))""",
                          (point.reference, not for_assessment)).fetchone()
        if not row or row["invalid"] or not row["published"]:
            raise conflict()
        def snapshot(cycle, revision):
            if row["scope"]["cycles"] >= SCHEDULED_CYCLES and cycle:
                receipts, frame, record = dated(cur, row, cycle)
                used, sealed = record["summary"]["used"], None
                plan = recorded_plan(row,cycle,revision,record)
                if plan:
                    sealed = plan["sealed_ms"]
                    frame["review"] = plan
            elif row["scope"]["cycles"] < SCHEDULED_CYCLES and not cycle:
                receipts = pages(cur,row["published"])
                frame = sample.cohort(receipts[:2],receipts[2])
                used, sealed = row["attempts"], None
            else:
                raise conflict()
            if frame["revision"]!=revision:
                raise conflict()
            return receipts,frame,used,sealed
        initial = snapshot(point.cycle,point.revision)
        if follow_up is None:
            if initial[3] and "trial" in row["scope"] and not for_assessment:
                initial[1]["schedule"], _ = comparison_history(cur,row,point.cycle,point.cycle,None)
            return initial, None
        later = snapshot(follow_up.cycle,follow_up.revision)
        if (not initial[3] or not later[3] or initial[3]>=later[3] or later[2]<initial[2]
                or datetime_ms(later[0][2])<=initial[3]):
            raise conflict()
        facts = discovery_history.PurchaseFacts(initial[0][2]["rows"], later[0][2]["rows"])
        later[1]["purchase_facts"] = facts
        later[1]["schedule"], later[1]["updates"] = comparison_history(cur,row,point.cycle,follow_up.cycle,facts)
        return initial, later


def checkpoint(search, generation, index, page, work=None):
    with locked() as (cur, state):
        row = load(cur, search)
        now = state["now"]
        if (row["phase"] != "running" or row["generation"] != generation or state["held"]
                or str(row["lifetime"]) != state["lifetime"] or len(row["checkpoint"]) != index
                or not row["created_ms"] <= now < min(row["expires_ms"], row["lease_ms"])):
            raise conflict()
        if page["stale"] or not current_pages([page], now):
            raise WorkspaceError(Failure.UNAVAILABLE, "Fresh evidence is unavailable.", "stale")
        if not has_capacity(cur, PAGE_BYTES):
            pause(cur, search, "storage")
            return False
        old = previous_page = None
        if index==2 and row["scope"]["cycles"] >= SCHEDULED_CYCLES:
            discovery_history.retain(cur,search,page)
            if "recording" in page:
                previous_page = pages(cur,row["published"][-1:])[0] if row["published"] else None
                seal = None
                if previous_page:
                    old = prior_cycle(cur, row)
                    if old is None:
                        raise conflict()
                    seal = recorded_plan(row,row["cycles"],old["revision"],old["record"])["sealed_ms"]
                discovery_review.qualify(page,previous_page,seal,now,row["cycles"]+1)
        # Independent re-matching is optional. Its compact inputs may not
        # displace the main observation or increase the per-page ceiling.
        def retain(facts):
            key = sample.digest(facts)
            stored = cur.execute("""WITH input AS (SELECT %s::jsonb AS facts),
                inserted AS (INSERT INTO discovery_pages SELECT %s,facts FROM input
                             WHERE octet_length(facts::text)<=%s ON CONFLICT (id) DO NOTHING RETURNING id)
                SELECT EXISTS (SELECT FROM inserted) OR EXISTS (SELECT FROM discovery_pages WHERE id=%s) AS ok""",
                (Jsonb(facts), key, PAGE_BYTES, key)).fetchone()
            return key if stored["ok"] else None
        key = retain(page)
        if not key and work and work.public_base is not None:
            wallets = {a: dict(status="storage") for a in page["recording"]["wallets"]}
            base = work.public_base
            for address, item in base.get("automatic", {}).items():
                if "window" in page["automatic"][address]:
                    item["window"] = page["automatic"][address]["window"]
            page = dict(base, recording=dict(status="incomplete", wallets=wallets))
            work.timing = None
            discovery_review.qualify(page, previous_page, seal, now, row["cycles"] + 1)
            key = retain(page)
        if not key and "peer_inputs" in page:
            key = retain({k: v for k,v in page.items() if k != "peer_inputs"})
        if not key:
            raise WorkspaceError(Failure.UNAVAILABLE, "The evidence exceeds the storage limit.", "storage")
        keys = [*row["checkpoint"], key]
        if index < 2:
            cur.execute("UPDATE public.discovery_searches SET checkpoint=%s WHERE id=%s", (Jsonb(keys), search))
            return True
        all_time, weekly, events = pages(cur, keys)
        if not current_pages([all_time, weekly, events], now):
            raise WorkspaceError(Failure.CONFLICT, "The search opened on an expired page.", "stale")
        frame = sample.cohort([all_time, weekly], events)
        repeat = row["cycles"] + 1 < row["scope"]["cycles"] and row["attempts"] < ceiling(row["scope"])
        interval = cadence(row["scope"])
        due = now + interval
        if row["scope"]["cycles"] >= SCHEDULED_CYCLES:
            # Keep the original rhythm despite I/O time. Skip missed slots
            # after an outage instead of issuing a burst of catch-up reads.
            slot = (now - row["created_ms"]) // interval + 1
            due = min(row["expires_ms"], max(now + INTERVAL_MS, row["created_ms"] + slot * interval))
            archive(cur, row, keys, (all_time, weekly, events), frame,
                    due if repeat and due < row["expires_ms"] else None, work,
                    old if old is not None else prior_cycle(cur, row), previous_page)
        finished = cur.execute(f"SELECT {NOW} AS ms").fetchone()["ms"]
        if (not row["created_ms"] <= finished < min(row["expires_ms"], row["lease_ms"])
                or not current_pages([all_time, weekly, events], finished)):
            raise conflict()
        cur.execute("""UPDATE public.discovery_searches SET phase=%s,reason='',lease_ms=0,due_ms=%s,
            checkpoint='[]',published=%s,cycles=cycles+1 WHERE id=%s""",
            ("ready" if repeat else "complete", due, Jsonb(keys), search))
        # Checkpoint pages just became published. Only the previous publication
        # can lose its last reference here. First publication still sweeps orphans.
        prune(cur, row["published"] or None)
        return False


def complete_sample(search,generation,page,work=None):
    """Do the expensive reads outside the grant lock. Check the lease again at commit."""
    started = monotonic()
    with locked() as (cur,state):
        row = cur.execute(VALIDATED + " WHERE s.id=%s FOR UPDATE OF s", (search,)).fetchone()
        if not row or row["invalid"]:
            raise conflict()
        if page["stale"]:
            return page
        if (row["generation"]!=generation or row["phase"]!="running" or state["held"]
                or str(row["lifetime"])!=state["lifetime"] or state["now"]>=min(row["expires_ms"],row["lease_ms"])):
            raise conflict()
        checkpoint = row["checkpoint"]
        evidence = pages(cur, checkpoint + row["published"][-1:])
        boards = evidence[:len(checkpoint)]
        prior = evidence[-1] if row["published"] else None
        remaining=row["scope"]["cycles"]-row["cycles"]
        reserve = ATTEMPTS_PER_CHECK * (remaining - 1)
        spare=max(0,ceiling(row["scope"])-row["attempts"]-reserve)
        allowance=(spare+remaining-1)//remaining
        settlements=row["scope"].get("settlements",False)
        enrich=row["scope"].get("enrich",False)
        trial = row["scope"].get("trial")
        if trial:
            expires = min(row["expires_ms"], row["lease_ms"],
                          *(datetime_ms(p) + data.FRESH_SECONDS * 1000 for p in [*boards, page]))
            deadline = started + (expires - state["now"] - PUBLICATION_MS - TRIAL_CLEANUP_MS) / 1000
        tracked = []
        if enrich and row["cycles"] and row["scope"]["cycles"] >= SCHEDULED_CYCLES:
            item = cur.execute("SELECT record,revision FROM discovery_history WHERE search_id=%s AND cycle=%s",
                               (search,row["cycles"])).fetchone()
            plan = recorded_plan(row,row["cycles"],item["revision"],item["record"])
            if plan:
                tracked = [a for a in plan.get("tracked",[]) if a in prior.get("automatic",{})]
    with read_limits.research_debit.set(partial(debit,search,generation,reserve=reserve,work=work)):
        if settlements:
            check = allowance and (not enrich or allowance>1 or row["cycles"]%2==0)
            result = work.read("settle",sample.settle,page,prior,check) if work and check else sample.settle(page,prior,check)
            page = dict(page,settlements=result)
            allowance -= int(bool(result["asked"]))
        if trial:
            from polysia import discovery_trials
            population = discovery_review.Frame(([*boards,page],sample.cohort(boards,page),0,None))
            _,slots,audit = population.decisions()
            tracked = list(dict.fromkeys([*tracked, *slots["research"], *audit,
                                          *(a for group in slots.values() for a in group)]))
        page = discovery_capture.capture(boards,page,prior,min(2,allowance) if enrich else 0,
                                         row["cycles"],tracked=tracked,work=work)
        if trial:
            if work:
                work.processing()
                work.public_base = page
            page = deepcopy(page)
            terms = ResearchTrial.model_validate(trial)
            discovery_trials.capture(
                search, terms, [*tracked, *page.get("automatic", {})], page, prior, datetime_ms(page),
                reserve=partial(reserve_trial, search, generation, terms), work=work, deadline=deadline,
                permit=TrialPermit(dict(search=str(search)), generation, terms),
            )
        return page


def execute(search):
    acquired = claim(search)
    if not acquired:
        return
    generation, first = acquired
    try:
        work = discovery_cost.Work()
        with read_limits.research_debit.set(partial(debit, search, generation,work=work)):
            for index in range(first, 3):
                page=work.read(discovery_cost.CORE[index],sample.read_page,index)
                if index==2:
                    page=complete_sample(search,generation,page,work)
                if not checkpoint(search, generation, index, page,work):
                    break
    except WorkspaceError as error:
        with locked() as (cur, state):
            row = load(cur, search)
            if row["generation"] == generation and row["phase"] == "running":
                # The next supervisor scan can reclaim an expired lease. A stale
                # matcher has no authority to pause a still-valid schedule.
                if (error.kind == Failure.CONFLICT and "trial" in row["scope"]
                        and row["lease_ms"] <= state["now"] and authorized(row,state)):
                    return
                transient=error.reason in {"capacity","rate_limited","timeout","provider_unavailable","read_wait_expired","stale"}
                if transient and row["scope"]["cycles"] >= SCHEDULED_CYCLES and authorized(row,state):
                    # Keep the existing grant and spent attempts. The supervisor
                    # reclaims this generation through the normal admission gate.
                    cur.execute("""UPDATE discovery_searches SET lease_ms=0,due_ms=%s,reason=%s
                                   WHERE id=%s""",(min(row["expires_ms"],state["now"]+INTERVAL_MS),error.reason,search))
                else:
                    pause(cur, search, error.reason or "source")


def next_due():
    with connect() as db:
        expired, due = db.execute(f"""SELECT EXISTS (SELECT FROM public.discovery_searches
            WHERE (phase!='stopped' OR published!='[]' OR checkpoint!='[]')
              AND {RETIRE_AT}<={NOW}),
            (SELECT id FROM public.discovery_searches s
            WHERE phase IN ('ready','running') AND due_ms<={NOW} AND lease_ms<={NOW}
              AND NOT ({INVALID_SEARCH})
            ORDER BY due_ms,id LIMIT 1)""").fetchone()
    if expired:
        with locked() as (cur,state):
            retire_expired(cur,state["now"])
    return due


def supervised_cycle():
    """Run on a separate discretionary slot of the existing supervisor."""
    try:
        search = next_due()
        if search:
            execute(search)
    except (MaintenanceActive, psycopg.Error, WorkspaceError, OSError):
        # A lost transaction cannot grant a retry. The next scan reads durable
        # state, including the lease and every possibly spent physical unit.
        return "deferred"
    return "checked"


def origin(revision):
    """Resolve the exact publication in this workspace, including retained schedules."""
    with locked() as (cur, state):
        # A dated discovery can accompany a separate current standing lookup.
        # It never substitutes for the new standing or authorizes another scan.
        item = cur.execute(f"""SELECT h.search_id,h.cycle FROM discovery_history h
            JOIN discovery_searches s ON h.search_id=s.id WHERE h.revision=%s
            AND s.lifetime=%s AND s.phase!='stopped' AND {RETIRE_AT}>%s
            AND NOT ({INVALID_SEARCH}) LIMIT 1""",(revision,state["lifetime"],state["now"])).fetchone()
        if item:
            return previous(cur, {"id":item["search_id"]}, item["cycle"])[1]
        rows = cur.execute(f"""SELECT published FROM public.discovery_searches WHERE phase!='stopped'
            AND (scope->>'cycles')::int < {SCHEDULED_CYCLES}
            AND lifetime=%s AND jsonb_array_length(published)=3 AND expires_ms>%s""",
            (state["lifetime"],state["now"])).fetchall()
        # Multiple grants may publish the same ordered pages within one freshness window.
        seen = set()
        for row in rows:
            keys = tuple(row["published"])
            if keys in seen:
                continue
            receipts = pages(cur, row["published"])
            seen.add(keys)
            if not current_pages(receipts, state["now"]):
                continue
            frame = sample.cohort(receipts[:2], receipts[2])
            if frame["revision"] == revision:
                return frame
    raise WorkspaceError(Failure.CONFLICT,"This sample expired or changed. Check the original search.")


def inspect(reference=None, *, cursor=None, cycle=None):
    """Only materialize the requested result. Reopening never renews authority."""
    from polysia.explore import sample_projection
    with locked() as (cur, state):
        if reference:
            target = cur.execute("SELECT search_id,request FROM public.discovery_requests WHERE reference=%s",
                                 (reference,)).fetchone()
            if not target:
                raise WorkspaceError(Failure.ABSENT, "No receipt found. Check the same request before resending.")
        # The client receives the decision and original receipt, never the
        # operation log. An invalid search must not hide a different grant.
        # A restore revokes the worker but keeps the dated archive discoverable.
        # Explicit retirement removes those publications and remains receipt-only.
        rows = cur.execute(GRANTS + f""" WHERE phase!='stopped' OR id=%s
            OR (reason='restored' AND (scope->>'cycles')::int >= {SCHEDULED_CYCLES} AND published!='[]'
                AND {RETIRE_AT}>%s)
            ORDER BY created_ms DESC,id""", (target["search_id"] if reference else None, state["now"])).fetchall()
        counts = run_counts(cur, (r["id"] for r in rows if not r["invalid"] and "trial" in r["scope"]))
        result = record = None
        history = []
        for row in rows:
            scope = row["scope"]
            active = str(row["lifetime"]) == state["lifetime"] and not state["held"]
            phase, reason = row["phase"], row["reason"]
            if phase in ("ready", "running", "paused") and (not active or row["expires_ms"] <= state["now"]):
                phase, reason = "paused", "expired" if active else "restored"
            selected = reference and target["search_id"] == row["id"]
            if selected and row["invalid"]:
                raise conflict()
            if selected and row["published"] and state["now"]<row["retain_until_ms"]:
                if scope["cycles"] >= SCHEDULED_CYCLES:
                    all_time, frame, record = previous(cur,row,cycle or row["cycles"])
                else:
                    all_time, weekly, events = pages(cur,row["published"])
                    frame = sample.cohort([all_time,weekly],events)
                result = sample_projection(all_time,frame,cursor)
            trial = {}
            if "trial" in scope and not row["invalid"]:
                trial = dict(trial=scope["trial"], runs=counts[str(row["id"])])
            history.append(dict(search=str(row["id"]), enrich=scope.get("enrich",False), **trial,
                                **({"settlements":True} if scope.get("settlements") else {}),
                                generation=row["generation"], phase=phase, reason=reason,
                                control=str(row["control"]) if row["control"] else None,
                                settled=row["phase"] in ("paused", "stopped", "complete"),
                                closed=not active or row["expires_ms"] <= state["now"] or phase=="stopped",
                                units=scope["units"], ceiling=ceiling(scope), minutes=scope["minutes"],
                                cycles=scope["cycles"], completed=row["cycles"],
                                used=row["attempts"], due_ms=row["due_ms"], expires_ms=row["expires_ms"],
                                retain_until_ms=row["retain_until_ms"],
                                pages=len(row["checkpoint"]), available=bool(row["published"]) and state["now"]<row["retain_until_ms"],
                                actions=actions(row, state), current=active))
        if cycle is not None and record is None:
            raise WorkspaceError(Failure.ABSENT,"Choose a scheduled search and a completed check.")
        if cursor and not result:
            raise conflict()
        return dict(lifetime=state["lifetime"], now_ms=state["now"], history=history, can_start=not state["held"],
                    **({"record":record} if record else {}),
                    request=target["request"]["command"] if reference else None,
                    applied=target["request"]["applied"] if reference else None,
                    selected=str(target["search_id"]) if reference else None, sample=result)
