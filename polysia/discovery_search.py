"""Durable, finite grants for the bounded overall Predictions search."""

from contextlib import contextmanager
from datetime import datetime
from functools import partial
from uuid import UUID

from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from polysia import discovery_data as data, discovery_sample as sample, read_limits
from polysia.backup_capacity import capacity_warning, MIB
from polysia.errors import Failure, WorkspaceError
from polysia.foundation import connect, MaintenanceActive
from polysia.storage_schema import INVALID_SEARCH
import psycopg


LEASE_MS = 45_000
INTERVAL_MS = 90_000
MAX_SEARCHES = 16
MAX_ACTIONS = 128
PAGE_BYTES = MIB
NOW = "floor(extract(epoch FROM clock_timestamp())*1000)::bigint"


def conflict():
    return WorkspaceError(Failure.CONFLICT, "The search changed. Check its current state before continuing.")


@contextmanager
def locked():
    with connect() as db, db.cursor(row_factory=dict_row) as cur:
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
    cur.execute("""UPDATE public.discovery_searches SET phase='stopped', reason='expired',
        generation=generation+1,lease_ms=0,checkpoint='[]',published='[]'
        WHERE (phase!='stopped' OR published!='[]' OR checkpoint!='[]')
        AND expires_ms+86400000<=%s""", (now,))
    if cur.rowcount:
        prune(cur)


def load(cur, search):
    row = cur.execute("SELECT * FROM public.discovery_searches WHERE id=%s FOR UPDATE", (search,)).fetchone()
    if not row:
        raise WorkspaceError(Failure.ABSENT, "Search unavailable. Check saved research.")
    return row


def pages(cur, keys):
    rows = cur.execute("SELECT id,facts FROM public.discovery_pages WHERE id=ANY(%s)", (keys,)).fetchall()
    values = {row["id"]: row["facts"] for row in rows if sample.digest(row["facts"]) == row["id"]}
    if any(key not in values for key in keys):
        raise WorkspaceError(Failure.INCOMPATIBLE, "Stored search evidence is incomplete.")
    return [values[key] for key in keys]


def prune(cur):
    cur.execute("""DELETE FROM public.discovery_pages p WHERE NOT EXISTS (
        SELECT FROM public.discovery_searches s WHERE s.checkpoint ? p.id OR s.published ? p.id)""")


def ceiling(scope):
    return min(scope["units"],scope.get("ceiling",scope["units"]))


def authorized(row, state):
    return (not state["held"] and str(row["lifetime"]) == state["lifetime"]
            and row["created_ms"] <= state["now"] < row["expires_ms"]
            and row["attempts"] < ceiling(row["scope"])
            and row["cycles"] < row["scope"]["cycles"])


def receipt(row, reference):
    """Freeze the applied effect in the same transaction, before worker dispatch."""
    scope = row["scope"]
    return dict(reference=str(reference), lifetime=str(row["lifetime"]), search=str(row["id"]),
                generation=row["generation"], phase=row["phase"], used=row["attempts"],
                completed=row["cycles"], ceiling=ceiling(scope), units=scope["units"],
                minutes=scope["minutes"], cycles=scope["cycles"], expires_ms=row["expires_ms"])


# A viewer may join a shared start but cannot transfer its authority.
# Both the read model and the locked write use the same decision.
CONTROL = """SELECT reference FROM public.discovery_requests r
    WHERE r.search_id=s.id AND (r.reference=s.id OR request->'command'->>'action'<>'start')
    ORDER BY (request->'applied'->>'generation')::int DESC LIMIT 1"""
GRANTS = f"""SELECT s.*, ({CONTROL}) AS control, ({INVALID_SEARCH}) AS invalid
    FROM public.discovery_searches s"""


def actions(row, state):
    if row["invalid"]:
        return None
    if row["phase"] == "stopped" or str(row["lifetime"]) != state["lifetime"] or state["held"]:
        return []
    allowed = ["stop"]
    if (row["phase"] != "complete" and row["generation"] < MAX_ACTIONS
            and row["created_ms"] <= state["now"] < row["expires_ms"]):
        allowed.append("limit")
        if row["phase"] == "paused" and authorized(row, state):
            allowed.append("resume")
    return allowed


def submit(command):
    """Resolve the action first. Replays and concurrent viewers cannot extend a grant."""
    request = command.model_dump(exclude_none=True)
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
            scope = dict(method=sample.METHOD, units=command.units, cycles=command.cycles,
                         minutes=command.minutes, seed=sample.SEED)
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
                cur.execute("""UPDATE public.discovery_searches SET phase='ready',reason='',generation=generation+1,
                    due_ms=%s WHERE id=%s""", (now, search))
            else:
                cur.execute("""UPDATE public.discovery_searches SET phase='stopped',reason='retired',
                    generation=generation+1,lease_ms=0,checkpoint='[]',published='[]' WHERE id=%s""", (search,))
                prune(cur)
        applied = receipt(load(cur,search), command.reference)
        cur.execute("INSERT INTO public.discovery_requests VALUES (%s,%s,%s)",
                    (command.reference, search, Jsonb(dict(command=request, applied=applied))))
        return search, dispatch


def debit(search, generation, db, lifetime, now, cost):
    # Called only by the installation's shared physical admission transaction.
    return db.execute("""UPDATE public.discovery_searches SET attempts=attempts+%s
        WHERE id=%s AND lifetime=%s AND generation=%s AND phase='running' AND created_ms<=%s
          AND expires_ms>%s AND lease_ms>%s
          AND attempts+%s<=least((scope->>'units')::int,(scope->>'ceiling')::int)
          AND cycles<(scope->>'cycles')::int RETURNING attempts""",
        (cost, search, lifetime, generation, now, now, now, cost)).fetchone() is not None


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
        row = cur.execute(GRANTS + " WHERE s.id=%s FOR UPDATE OF s", (search,)).fetchone()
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
        cur.execute("""UPDATE public.discovery_searches SET phase='running', generation=%s,
            lease_ms=%s,checkpoint=%s WHERE id=%s""", (generation, now + LEASE_MS, Jsonb(checkpoint), search))
        if row["checkpoint"] and not checkpoint:
            prune(cur)
        return generation, len(checkpoint)


def current_pages(receipts, now):
    return all(-1 < now - datetime.fromisoformat(p["observed_at"]).timestamp()*1000 < data.FRESH_SECONDS*1000
               for p in receipts)


def checkpoint(search, generation, index, page):
    with locked() as (cur, state):
        row = load(cur, search)
        now = state["now"]
        if (row["phase"] != "running" or row["generation"] != generation or state["held"]
                or str(row["lifetime"]) != state["lifetime"] or len(row["checkpoint"]) != index
                or not row["created_ms"] <= now < min(row["expires_ms"], row["lease_ms"])):
            raise conflict()
        if page["stale"] or not current_pages([page], now):
            pause(cur, search, "stale")
            return False
        if not has_capacity(cur, PAGE_BYTES):
            pause(cur, search, "storage")
            return False
        key = sample.digest(page)
        cur.execute("INSERT INTO public.discovery_pages VALUES (%s,%s) ON CONFLICT (id) DO NOTHING",
                    (key, Jsonb(page)))
        keys = [*row["checkpoint"], key]
        if index < 2:
            cur.execute("UPDATE public.discovery_searches SET checkpoint=%s WHERE id=%s", (Jsonb(keys), search))
            return True
        all_time, weekly, events = pages(cur, keys)
        if not current_pages([all_time, weekly, events], now):
            raise WorkspaceError(Failure.CONFLICT, "The search opened on an expired page.")
        sample.cohort([all_time, weekly], events)
        repeat = row["cycles"] + 1 < row["scope"]["cycles"] and row["attempts"] < ceiling(row["scope"])
        cur.execute("""UPDATE public.discovery_searches SET phase=%s,lease_ms=0,due_ms=%s,
            checkpoint='[]',published=%s,cycles=cycles+1 WHERE id=%s""",
            ("ready" if repeat else "complete", now + INTERVAL_MS, Jsonb(keys), search))
        prune(cur)
        return False


def execute(search):
    acquired = claim(search)
    if not acquired:
        return
    generation, first = acquired
    try:
        with read_limits.research_debit.set(partial(debit, search, generation)):
            for index in range(first, 3):
                if not checkpoint(search, generation, index, sample.read_page(index)):
                    break
    except WorkspaceError as error:
        with locked() as (cur, _):
            row = load(cur, search)
            if row["generation"] == generation and row["phase"] == "running":
                pause(cur, search, error.reason or "source")


def next_due():
    with connect() as db:
        expired = db.execute(f"""SELECT EXISTS (SELECT FROM public.discovery_searches
            WHERE (phase!='stopped' OR published!='[]' OR checkpoint!='[]')
              AND expires_ms+86400000<={NOW})""").fetchone()[0]
        row = db.execute(f"""SELECT id FROM public.discovery_searches s
            WHERE phase IN ('ready','running') AND due_ms<={NOW} AND lease_ms<={NOW}
              AND NOT ({INVALID_SEARCH})
            ORDER BY due_ms,id LIMIT 1""").fetchone()
    if expired:
        with locked() as (cur,state):
            retire_expired(cur,state["now"])
    return row[0] if row else None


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
    """Validate a worker-published result without depending on the worker's process cache."""
    with locked() as (cur, state):
        rows = cur.execute("""SELECT published FROM public.discovery_searches WHERE phase!='stopped'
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


def inspect(reference=None, *, cursor=None):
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
        rows = cur.execute(GRANTS + """ WHERE phase!='stopped' OR id=%s
            ORDER BY created_ms DESC,id""", (target["search_id"] if reference else None,)).fetchall()
        result = None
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
            if selected and row["published"]:
                all_time, weekly, events = pages(cur, row["published"])
                result = sample_projection(all_time, sample.cohort([all_time, weekly], events), cursor)
            history.append(dict(search=str(row["id"]), generation=row["generation"], phase=phase, reason=reason,
                                control=str(row["control"]) if row["control"] else None,
                                settled=row["phase"] in ("paused", "stopped", "complete"),
                                closed=not active or row["expires_ms"] <= state["now"] or phase=="stopped",
                                units=scope["units"], ceiling=ceiling(scope), minutes=scope["minutes"],
                                cycles=scope["cycles"], completed=row["cycles"],
                                used=row["attempts"], due_ms=row["due_ms"], expires_ms=row["expires_ms"],
                                pages=len(row["checkpoint"]), available=bool(row["published"]),
                                actions=actions(row, state), current=active))
        if cursor and not result:
            raise conflict()
        return dict(lifetime=state["lifetime"], now_ms=state["now"], history=history, can_start=not state["held"],
                    request=target["request"]["command"] if reference else None,
                    applied=target["request"]["applied"] if reference else None,
                    selected=str(target["search_id"]) if reference else None, sample=result)
