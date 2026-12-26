"""An explicitly granted research recording uses the ordinary, independent Shadow engine."""

from copy import deepcopy
from time import monotonic, monotonic_ns
from uuid import uuid4
from psycopg.types.json import Jsonb

import psycopg

from polysia import discovery_copy as copies, discovery_peers as peers, discovery_recording as raw
from polysia import shadow_cycle, shadow_store, shadow_match_worker
from polysia.discovery_sample import digest
from polysia.errors import EngineUnavailable, MatchCapacity, MatchConflict, MatchDeadline, MatchInterrupted
from polysia.foundation import connect


class UnconfirmedHold(MatchInterrupted):
    """The input debit stays open until the disputed journal can be reconciled."""


def hold(db, key, state):
    if not state["paused"]:
        state["paused"] = True
        shadow_store.save(db, key, state)
        shadow_store.append(db, key, "pause", state["cursor_ms"],
                            dict(reason="reconciliation required", floor_ms=state["floor_ms"]))


def leg(key, permit, tape):
    shadow_match_worker.remaining()
    try:
        return _leg(key, permit, tape)
    except MatchConflict as conflict:
        try:
            # No more simulation. The cleanup allowance only permits a fenced hold.
            with (shadow_match_worker.recording_deadline(monotonic() + 0.5),
                  shadow_cycle.observation_transaction(permit) as db):
                _, state = shadow_store.read(db, key, locked=True, permit=permit)
                hold(db, key, state)
        except (MatchDeadline, psycopg.Error) as error:
            raise UnconfirmedHold(str(key)) from error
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
    if ordinary["interrupted"] or mirror["interrupted"]:
        return facts, None, "interrupted"
    result = copies.compare(ordinary, mirror)
    if result.reference_status != "paired":
        return facts, None, "coverage"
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
        if not facts["delay"]["valid"]:
            return facts, None, "interrupted" if later["interrupted"] else "coverage"
    facts["copy_result"] = result.model_dump()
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


def reconcile_inputs(db, search, pending, cycle):
    """Only a genuinely later authorized cycle can consume fresh input.
    Keep the charge and unknown time for an orphan. Quarantine uncertain arms first.
    """
    if any(item["cycle"] >= cycle for item in pending.values()):
        raise MatchInterrupted("This recording cycle already has an unresolved debit.")
    for item in pending.values():
        if item.get("reconciled"):
            continue
        disputed = item.get("hold")
        rows = db.execute("""SELECT id,state FROM shadow_runs WHERE config#>>'{research,search}'=%s
            AND (state->>'pending' IS NOT NULL OR id=%s) FOR UPDATE NOWAIT""",
            (str(search), disputed)).fetchall()
        if disputed and not any(str(key) == disputed for key, _ in rows):
            raise MatchInterrupted("Missing disputed recording.")
        for key, state in rows:
            hold(db, key, state)
        item["reconciled"] = True


def account(db, search, ticket, size, elapsed=None, *, permit=None, disputed=None):
    """Commit a debit before reading. An unresolved ticket bars another read."""
    for attempt in range(2):
        try:
            if elapsed is None:
                cycle = permit.check(db, final=True)
            db.execute("SET LOCAL statement_timeout = '200ms'")
            usage, pending = db.execute("""SELECT request->'usage', request->'open_inputs'
                FROM discovery_requests WHERE reference=%s FOR UPDATE NOWAIT""", (search,)).fetchone()
            pending = pending or {}
            usage = usage or dict(bytes=0, compute_ms=0, pending=0)
            if elapsed is None:
                if ticket in pending:
                    db.commit()
                    return
                if pending:
                    reconcile_inputs(db, search, pending, cycle)
                pending[ticket] = dict(bytes=size, cycle=cycle)
                usage["bytes"] += size
                usage["pending"] += 1
            else:
                if ticket not in pending or "hold" in pending[ticket]:
                    db.commit()
                    return
                usage["compute_ms"] += elapsed
                usage["bytes"] += size - pending[ticket]["bytes"]
                if disputed:
                    pending[ticket]["hold"] = disputed
                else:
                    pending.pop(ticket)
                    usage["pending"] -= 1
            db.execute("""UPDATE discovery_requests SET request=request || %s
                WHERE reference=%s""", (Jsonb(dict(usage=usage, open_inputs=pending)), search))
            if elapsed is None:
                permit.check(db)
            db.commit()
            return
        except psycopg.OperationalError:
            if attempt or db.closed:
                raise
            db.rollback()


def capture(search, trial, targets, page, previous, cutoff, *, reserve, permit, work=None, deadline=None):
    """Only a granted check consumes the file. Views read the dated publication."""
    with shadow_match_worker.recording_deadline(deadline):
        try:
            shadow_match_worker.remaining()
            _capture(search, trial, targets, page, previous, cutoff, reserve, work, permit)
        except (MatchDeadline, MatchInterrupted, psycopg.Error) as error:
            if work and work.public_base is not None:
                page.clear()
                page.update(deepcopy(work.public_base))
                work.timing = None
            reason = "deadline" if isinstance(error, MatchDeadline) else "interrupted"
            if isinstance(error, UnconfirmedHold):
                reason = "reconcile"
            page["recording"] = dict(status="incomplete", wallets={
                a: dict(status=reason) for a in page.get("automatic", {})})


def _capture(search, trial, targets, page, previous, cutoff, reserve, work, permit):
    started = monotonic_ns()
    ticket = str(uuid4())
    charged = False
    with connect() as db:
        def debit(size):
            nonlocal charged
            account(db, search, ticket, size, permit=permit)
            charged = True

        batch, status, size = raw.read_batch(cutoff, debit=debit)
        page["recording"] = dict(status=status, wallets={})
        if not charged:
            return
        disputed = None
        try:
            shadow_match_worker.remaining()
            if batch:
                process(trial, targets, page, previous, batch, reserve=reserve, search=str(search))
                if work and page["recording"]["status"] == "complete":
                    work.timing = batch.timing
        except UnconfirmedHold as error:
            disputed = str(error)
            raise
        finally:
            account(db, search, ticket, size, (monotonic_ns() - started + 999999) // 1_000_000, disputed=disputed)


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
        except UnconfirmedHold:
            raise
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
