"""An explicitly granted research recording uses the ordinary, independent Shadow engine."""

from collections import Counter
from dataclasses import dataclass
from decimal import Decimal
from time import monotonic_ns

from polysia import discovery_copy as copies, discovery_peers as peers, discovery_recording as raw
from polysia import shadow, shadow_cycle, shadow_store
from polysia.discovery_sample import digest
from polysia.errors import Failure, WorkspaceError
from polysia.foundation import connect, required_package_version
from polysia.research import ResearchTrial
from polysia.storage_schema import INVALID_SEARCH


@dataclass(frozen=True)
class Permit:
    identity: dict
    generation: int
    trial: ResearchTrial

    def check(self, db, *, final=False):
        """Do not hold admission or control locks during matching. Fence the commit after any wait."""
        from polysia.discovery_search import NOW, conflict

        if final:
            db.execute("SELECT singleton FROM read_policy WHERE singleton FOR SHARE")
            db.execute("SELECT id FROM discovery_searches WHERE id=%s FOR SHARE", (self.identity["search"],))
        row = db.execute(
            f"""SELECT s.scope->'trial'
            FROM discovery_searches s CROSS JOIN schema_metadata m CROSS JOIN read_policy p
            WHERE s.id=%s AND s.lifetime=m.instance_id AND p.singleton AND NOT p.held
              AND s.generation=%s AND s.phase='running' AND s.created_ms<={NOW}
              AND {NOW}<least(s.expires_ms,s.lease_ms)
              AND NOT ({INVALID_SEARCH})""",
            (self.identity["search"], self.generation),
        ).fetchone()
        if not row or row[0] != self.trial.model_dump():
            raise conflict()


def reserve(search, generation, trial, address, start, tapes):
    """The committed run itself is the debit. Allocate all arms or none, even on a lost reply."""
    from polysia.discovery_search import conflict, has_capacity, locked, PAGE_BYTES

    identity = dict(search=str(search), input=digest(tapes))
    grant = Permit(identity, generation, trial)
    with locked() as (cur, _):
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
            permit = Permit(dict(identity, role=role), generation, trial)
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


def leg(key, permit, tape):
    with connect() as db:
        cfg, state = shadow_store.read(db, key)
        if (
            cfg.get("research") != permit.identity
            or cfg["leader"] != tape[0]["leader"]
            or cfg["engine_version"] != required_package_version("nautilus-trader")
            or cfg["sdk_version"] != required_package_version("polymarket-client")
            or cfg["budget"] != permit.trial.budget_usd
            or cfg["entry"] != permit.trial.entry_usd
            or cfg["policy"] != permit.trial.policy
        ):
            raise ValueError("Incompatible recording")
        prior = dict(db.execute("SELECT source_id,event FROM shadow_observations WHERE run_id=%s", (key,)))
        if prior != {row["id"]: row for row in tape[: len(prior)]}:
            raise ValueError("Recording interruption")
    if state["pending"]:
        shadow_cycle.recover(key, permit=permit)
    if len(prior) < len(tape):
        shadow.replay(key, tape[len(prior) :], permit=permit)
    with connect() as db:
        result = copies.read_leg(db, key, *shadow_store.read(db, key))
    if {r["id"]: r for r in result["events"]} != {r["id"]: r for r in tape}:
        raise ValueError("Incomplete recording")
    return result


def execute(search, generation, trial, address, batch, source, page, conflicts):
    facts, tapes = raw.recording(batch, source, page, conflicts=conflicts)
    if not tapes:
        return facts, None, "coverage"
    runs = reserve(search, generation, trial, address, batch.start_ms, tapes)
    if not runs:
        return facts, None, "capacity"
    ordinary = leg(*runs["follower"], tapes["follower"])
    mirror = leg(*runs["mirror"], tapes["mirror"])
    result = copies.compare(ordinary, mirror)
    facts["copy_result"] = result.model_dump()
    if "delayed" in runs:
        later = leg(*runs["delayed"], tapes["delayed"])
        delayed = copies.compare(later, None)
        facts["delay"] = dict(
            run=delayed.run,
            net=delayed.full.outcomes.net,
            after_best=delayed.proof.without_best,
            worst=delayed.proof.adverse,
            filled=delayed.proof.participation.complete + delayed.proof.participation.partial,
            valid=(
                not delayed.interrupted
                and not delayed.proof.participation.unknown
                and delayed.proof.settings == result.proof.settings
                and delayed.terms == result.terms
                and delayed.start_ms == result.start_ms
                and delayed.through_ms == result.through_ms
            ),
        )
    return facts, ordinary, "tested"


def publish_panels(page, inputs, replaced, family):
    """Keep independent journals separate. Re-form only panels that lost a member."""
    manual = page.get("peer_inputs", {})
    if replaced.intersection(manual):
        manual = {a: item for a, item in manual.items() if a not in replaced}
        mapping, panels = peers.matched(manual)
        page["panels"] = panels
        for address, entry in page["automatic"].items():
            entry["panel"] = mapping.get(address)
    mapping, panels = peers.matched(inputs, family=family)
    page["peer_inputs"] = manual | inputs
    page.setdefault("panels", {}).update(panels)
    for address in replaced:
        page["automatic"][address]["panel"] = mapping.get(address)


def account(search, size, elapsed=None):
    # Resource usage is independent of permission and of publication. A killed
    # process leaves a counted input and an explicitly incomplete duration.
    with connect() as db:
        db.execute("""UPDATE discovery_requests SET request=jsonb_set(request,'{usage}',
            jsonb_build_object(
                'bytes', coalesce((request#>>'{usage,bytes}')::bigint,0)+%s,
                'compute_ms', coalesce((request#>>'{usage,compute_ms}')::bigint,0)+%s,
                'pending', coalesce((request#>>'{usage,pending}')::bigint,0)+%s))
            WHERE reference=%s""", (size, elapsed or 0, 1 if elapsed is None else -1, search))


def capture(search, generation, trial, targets, page, previous, cutoff, work=None):
    """Only a granted check consumes the file. Views read the dated publication."""
    started = monotonic_ns()
    batch, status, size = raw.read_batch(cutoff)
    page["recording"] = dict(status=status, wallets={})
    if not size:
        return
    account(search, size)
    try:
        if batch:
            process(search, generation, trial, targets, page, previous, batch)
            if work and page["recording"]["status"] == "complete":
                work.timing = batch.timing
    finally:
        account(search, 0, (monotonic_ns() - started + 999999) // 1_000_000)


def process(search, generation, trial, targets, page, previous, batch):
    prior = (previous or {}).get("recording", {})
    meter = page["recording"]
    addresses = Counter(
        w.get("address", "").lower() for w in batch.wallets if isinstance(w.get("address"), str)
    )
    records = {w["address"].lower(): w for w in batch.wallets if isinstance(w.get("address"), str)}
    selected = [a for a in dict.fromkeys(targets) if a in addresses and a in page.get("automatic", {})]
    if not selected:
        meter["status"] = "outside"
        return
    meter.update(start_ms=batch.start_ms, end_ms=batch.end_ms)
    stamp = digest([batch.model_dump(exclude={"timing"}), selected, trial.model_dump(), page["rows"],
                    page.get("settlements"), page.get("replay_stamp")])
    if stamp == prior.get("stamp") and prior.get("status") == "complete":
        for key in ("peer_inputs", "panels"):
            page[key] = previous.get(key, {})
        for a in page["automatic"].keys() & previous["automatic"].keys():
            prior_entry = previous["automatic"][a]
            entry = page["automatic"][a]
            entry["panel"] = prior_entry.get("panel")
            state = prior["wallets"].get(a, {}).get("status")
            if state == "tested":
                entry.update(copy_status=prior_entry["copy_status"], copy_result=prior_entry["copy_result"])
            if state in ("tested", "capacity", "coverage"):
                entry["wallet_inventory"] = prior_entry["wallet_inventory"]
        page["recording"] = dict(prior)
        return
    sources = {}
    for address in selected:
        try:
            if addresses[address] != 1:
                raise ValueError("Duplicate recording")
            sources[address] = raw.Recording.model_validate(records[address])
        except ValueError:
            meter["wallets"][address] = dict(status="invalid")
    conflicts = raw.conflicting_orders(sources.values())
    candidates, replaced = {}, set()
    for address, source in sources.items():
        try:
            facts, follower, state = execute(search, generation, trial, address, batch, source, page, conflicts)
            entry = page["automatic"][address]
            entry["wallet_inventory"] = facts.pop("wallet_inventory")
            if follower:
                replaced.add(address)
                entry.update(copy_status="recorded_replay", copy_result=facts.pop("copy_result"))
                if not follower["interrupted"]:
                    candidates[address] = follower
            meter["wallets"][address] = dict(facts, status=state)
        except ValueError, TypeError, ArithmeticError, KeyError, IndexError, OverflowError:
            meter["wallets"][address] = dict(status="invalid")
        except RuntimeError as error:
            raise WorkspaceError(Failure.UNAVAILABLE, "Local recording interrupted.", "capacity") from error
    inputs = peers.inputs(candidates)
    for address, item in inputs.items():
        item["links"].extend(meter["wallets"][address]["links"])
    publish_panels(page, inputs, replaced, trial.max_runs)
    meter.update(status="complete", stamp=stamp)
