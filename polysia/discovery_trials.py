"""An explicitly granted research recording uses the ordinary, independent Shadow engine."""

from copy import deepcopy
from time import monotonic_ns

import psycopg

from polysia import discovery_copy as copies, discovery_peers as peers, discovery_recording as raw
from polysia import shadow_cycle, shadow_store, shadow_match_worker
from polysia.discovery_sample import digest
from polysia.errors import EngineUnavailable, MatchCapacity, MatchConflict, MatchDeadline, MatchInterrupted
from polysia.foundation import connect


def leg(key, permit, tape):
    shadow_match_worker.remaining()
    try:
        return _leg(key, permit, tape)
    except MatchConflict:
        with shadow_cycle.observation_transaction(permit) as db:
            _, state = shadow_store.read(db, key, locked=True, permit=permit)
            if not state["paused"]:
                state["paused"] = True
                shadow_store.save(db, key, state)
                shadow_store.append(db, key, "pause", state["cursor_ms"],
                                    dict(reason="reconciliation required", floor_ms=state["floor_ms"]))
        raise


def _leg(key, permit, tape):
    with connect() as db:
        cfg, state = shadow_store.read(db, key)
        if state["paused"]:
            raise MatchConflict("Recording held for reconciliation")
        shadow_match_worker.compatible(cfg)
        if (
            cfg.get("research") != permit.identity
            or cfg["leader"] != tape[0]["leader"]
            or cfg["budget"] != permit.trial.budget_usd
            or cfg["entry"] != permit.trial.entry_usd
            or cfg["policy"] != permit.trial.policy
        ):
            raise ValueError("Incompatible recording")
        prior = dict(db.execute("SELECT source_id,event FROM shadow_observations WHERE run_id=%s", (key,)))
        if prior != {row["id"]: row.wire() for row in tape[: len(prior)]}:
            raise MatchConflict("Recording interruption")
    if state["pending"]:
        shadow_cycle.recover(key, permit=permit)
    if len(prior) < len(tape):
        shadow_cycle.replay(key, list(tape[len(prior) :]), permit=permit)
    with connect() as db:
        try:
            result = copies.read_leg(db, key, *shadow_store.read(db, key))
        except (ValueError, KeyError, ArithmeticError) as error:
            raise MatchConflict("Recording accounting does not reconcile") from error
    if {r["id"]: r for r in result["events"]} != {r["id"]: r.wire() for r in tape}:
        raise MatchConflict("Incomplete recording")
    return result


def execute(reserve, address, batch, page):
    facts, tapes = raw.recording(batch, address, page)
    if not tapes:
        return facts, None, "coverage"
    shadow_match_worker.remaining()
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


def capture(search, trial, targets, page, previous, cutoff, *, reserve, work=None, deadline=None):
    """Only a granted check consumes the file. Views read the dated publication."""
    with shadow_match_worker.recording_deadline(deadline):
        try:
            shadow_match_worker.remaining()
            _capture(search, trial, targets, page, previous, cutoff, reserve, work)
        except MatchCapacity:
            page["recording"] = dict(status="incomplete", wallets={
                a: dict(status="deadline") for a in page.get("automatic", {})})


def _capture(search, trial, targets, page, previous, cutoff, reserve, work):
    started = monotonic_ns()
    batch, status, size = raw.read_batch(cutoff)
    page["recording"] = dict(status=status, wallets={})
    if not size:
        return
    account(search, size)
    try:
        if batch:
            process(trial, targets, page, previous, batch, reserve=reserve, search=str(search))
            if work and page["recording"]["status"] == "complete":
                work.timing = batch.timing
    finally:
        account(search, 0, (monotonic_ns() - started + 999999) // 1_000_000)


def recording_proof(page):
    # Qualification, windows and anchors belong to the subsequent publication.
    meter = page["recording"]
    wallets = {a: {k: v for k, v in data.items() if k != "basis"} for a, data in meter["wallets"].items()}
    entries = {a: [entry.get(k) for k in ("panel", "copy_status", "copy_result", "wallet_inventory")]
               for a, entry in page["automatic"].items()}
    return digest([meter.get("start_ms"), meter.get("end_ms"), wallets, entries,
                   page.get("peer_inputs"), page.get("panels")])


def process(trial, targets, page, previous, batch, *, reserve, search=None):
    prior = (previous or {}).get("recording", {})
    meter = page["recording"]
    selected = [a for a in dict.fromkeys(targets) if a in batch.sources and a in page.get("automatic", {})]
    if not selected:
        meter["status"] = "outside"
        return
    meter.update(start_ms=batch.start_ms, end_ms=batch.end_ms)
    stamp = digest([search, shadow_match_worker.interpretation(), batch.model_dump(exclude={"timing"}),
                    selected, trial.model_dump(), page["rows"],
                    page.get("settlements"), page.get("replay_stamp"), page.get("peer_inputs"),
                    page.get("panels"), list(sorted(page["automatic"]))])
    if (stamp == prior.get("stamp") and prior.get("status") == "complete"
            and set(prior.get("wallets", {})) == set(selected)
            and all(prior["wallets"][a].get("status") == "tested" and
                    previous.get("automatic", {}).get(a, {}).get("copy_result") and
                    previous["automatic"][a].get("wallet_inventory") for a in selected)
            and prior.get("proof") == recording_proof(previous)):
        for key in ("peer_inputs", "panels"):
            page[key] = deepcopy(previous.get(key, {}))
        for a in page["automatic"].keys() & previous["automatic"].keys():
            prior_entry = previous["automatic"][a]
            entry = page["automatic"][a]
            entry["panel"] = prior_entry.get("panel")
            if a in selected:
                entry.update({k: deepcopy(prior_entry[k]) for k in ("copy_status", "copy_result", "wallet_inventory")})
        page["recording"] = deepcopy(prior)
        return
    candidates, replaced = {}, set()
    stopped = None
    for address in selected:
        if stopped:
            meter["wallets"][address] = dict(status=stopped)
            continue
        try:
            shadow_match_worker.remaining()
            facts, follower, state = execute(reserve, address, batch, page)
            entry = dict(page["automatic"][address])
            entry["wallet_inventory"] = facts.pop("wallet_inventory")
            if follower:
                entry.update(copy_status="recorded_replay", copy_result=facts.pop("copy_result"))
                interrupted = follower["interrupted"]
                replaced.add(address)
                if not interrupted:
                    candidates[address] = follower
            meter["wallets"][address] = dict(facts, status=state)
            page["automatic"][address] = entry
        except ValueError, TypeError, ArithmeticError, KeyError, IndexError, OverflowError:
            meter["wallets"][address] = dict(status="invalid")
        except MatchConflict:
            meter["wallets"][address] = dict(status="reconcile")
        except psycopg.errors.QueryCanceled:
            stopped = "deadline"
            meter["wallets"][address] = dict(status=stopped)
        except (MatchCapacity, EngineUnavailable, MatchInterrupted, psycopg.OperationalError) as error:
            if isinstance(error, MatchDeadline):
                stopped = "deadline"
            elif isinstance(error, MatchCapacity):
                stopped = "capacity"
            elif isinstance(error, EngineUnavailable):
                stopped = "engine"
            else:
                stopped = "interrupted"
            meter["wallets"][address] = dict(status=stopped)
    inputs = peers.inputs(candidates, recorded=True)
    for address, item in inputs.items():
        item["links"].extend(meter["wallets"][address]["links"])
    publish_panels(page, inputs, replaced, trial.max_runs)
    if all(item["status"] == "tested" for item in meter["wallets"].values()):
        meter.update(status="complete", stamp=stamp, proof=recording_proof(page))
    else:
        meter.update(status="incomplete")
