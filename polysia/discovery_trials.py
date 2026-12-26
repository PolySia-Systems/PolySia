"""An explicitly granted research recording uses the ordinary, independent Shadow engine."""

from time import monotonic_ns

from polysia import discovery_copy as copies, discovery_peers as peers, discovery_recording as raw
from polysia import shadow_cycle, shadow_store
from polysia.discovery_sample import digest
from polysia.errors import Failure, WorkspaceError
from polysia.foundation import connect, required_package_version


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
        if prior != {row["id"]: row.wire() for row in tape[: len(prior)]}:
            raise ValueError("Recording interruption")
    if state["pending"]:
        shadow_cycle.recover(key, permit=permit)
    if len(prior) < len(tape):
        shadow_cycle.replay(key, list(tape[len(prior) :]), permit=permit)
    with connect() as db:
        result = copies.read_leg(db, key, *shadow_store.read(db, key))
    if {r["id"]: r for r in result["events"]} != {r["id"]: r.wire() for r in tape}:
        raise ValueError("Incomplete recording")
    return result


def execute(reserve, address, batch, page):
    facts, tapes = raw.recording(batch, address, page)
    if not tapes:
        return facts, None, "coverage"
    runs = reserve(address, batch.start_ms, tapes)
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


def capture(search, trial, targets, page, previous, cutoff, *, reserve, work=None):
    """Only a granted check consumes the file. Views read the dated publication."""
    started = monotonic_ns()
    batch, status, size = raw.read_batch(cutoff)
    page["recording"] = dict(status=status, wallets={})
    if not size:
        return
    account(search, size)
    try:
        if batch:
            process(trial, targets, page, previous, batch, reserve=reserve)
            if work and page["recording"]["status"] == "complete":
                work.timing = batch.timing
    finally:
        account(search, 0, (monotonic_ns() - started + 999999) // 1_000_000)


def process(trial, targets, page, previous, batch, *, reserve):
    prior = (previous or {}).get("recording", {})
    meter = page["recording"]
    selected = [a for a in dict.fromkeys(targets) if a in batch.sources and a in page.get("automatic", {})]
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
    candidates, replaced = {}, set()
    for address in selected:
        try:
            facts, follower, state = execute(reserve, address, batch, page)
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
    inputs = peers.inputs(candidates, recorded=True)
    for address, item in inputs.items():
        item["links"].extend(meter["wallets"][address]["links"])
    publish_panels(page, inputs, replaced, trial.max_runs)
    meter.update(status="complete", stamp=stamp)
