"""Private in-container fixture for the host recovery drill. No standalone export command."""
from tests.research_fixture import save_draft, reviewed, review as stamp

from decimal import Decimal
import json
import os
from pathlib import Path
import re
from uuid import UUID, uuid4, uuid5

from polysia import discovery_data, explore, joint_forward, joint_shadow
from polysia.discovery_schema import observation_identity, save_budget_review, update_settings, workspace
from polysia.foundation import connect, validate_mode
from polysia.shadow import replay, report
from polysia.shadow_cycle import control, observe
from polysia.shadow_store import ObsoletePoll, activate_draft, create, subscribe
from polysia.storage_schema import TABLES
from polysia.watch_accounts import list_wallets, create_wallet
from polysia.research import CreateBookmark
from tests.qa_database import database_enabled, runtime_matches
from tests.research_fixture import save_selection
from tests.installed_research import PublicObservations


def _seed(account, events):
    with connect() as db:
        if (db.execute("SELECT revision FROM discovery_settings").fetchall() != [(0,)]
                or any(db.execute(f"SELECT EXISTS (SELECT FROM {name})").fetchone()[0]
                       for name in TABLES if name not in ("schema_metadata", "discovery_settings", "read_policy"))
                or db.execute("SELECT revision,held,caps,traffic FROM read_policy").fetchall() != [
                    (0,False,dict(concurrency=None,budget=None),{})]):
            raise ValueError("A fresh fixture database is required.")
    from polysia import read_limits as limits
    state = limits.inspect(lambda _: True)
    limits.change(limits.ReadChange(lifetime=state.lifetime, reference=str(uuid4()), revision=0,
                  change=limits.ReadPatch(budget=8)), lambda _: "host", commit=True)
    leader = events[0]["leader"]
    create_wallet(CreateBookmark(id=str(uuid4()), address=leader, label="Recovery watch"))
    update_settings(dict(period="month", revision=0))
    receipt = save_selection(dict(address=leader, name="Recovery fixture"))
    with discovery_data.sdk_factory.set(PublicObservations):
        for amount in ("50.00", "65.00"):
            review = explore.shortlist(dict(addresses=[leader], policy="hold_to_resolution",
                                            budget_usd=amount, entry_usd="5.00"))["results"][0]
            receipt = save_budget_review(dict(address=leader, revision=receipt["revision"],
                                              observation_id=review["observation_id"]))
    with connect() as db:
        db.execute("DELETE FROM discovery_observations WHERE kind='budget'")
    keys = sorted(str(uuid4()) for _ in range(3))
    for index, key in enumerate(keys):
        save_draft(dict(id=key, revision=0, address=leader, name=f"Recovery {index}",
                        budget_usd="50.00", entry_usd="2.02" if index else "10.00",
                        policy="hold_to_resolution"))
    first = next(d for d in workspace()["drafts"] if d["id"] == keys[0])
    activate_draft(keys[0], 1, review=stamp(first, "activate_supervised"), supervised=True)
    start = 1_800_000_000_000
    with connect() as db:
        run = create(db, leader=leader, budget=Decimal("50.00"), entry=Decimal("10.00"),
                     policy="hold_to_resolution", source="replay", start_ms=start)
    replay(run, [events[0], events[3], events[4]])
    pending = dict(events[0], id="pending", asset="NEW03", source_ms=start + 5900, received_ms=start + 6000,
                   book=dict(events[0]["book"], source_ms=start + 5950, received_ms=start + 6000))
    if observe(run, pending) != "recorded":
        raise RuntimeError("The fixture failed to establish a durable pending intent.")
    event = dict(events[0], price="0.50", book=dict(events[0]["book"], ask="0.50", ask_size="5"))
    reviewed(joint_shadow.create, account, [(key, 1) for key in keys[1:]], "4.04", start, [event])
    forward = []
    for index in range(2):
        key = str(uuid4())
        save_draft(dict(id=key, revision=0, address=leader, name=f"Forward {index}",
                        budget_usd="50.00", entry_usd="2.02", policy="exit_on_later_sale"))
        forward.append((key, 1))
    reviewed(joint_forward.create, uuid5(account, "forward"), forward, "4.04", "4.04")
    if joint_shadow.advance(account) != "approved":
        raise RuntimeError("The shared reservation was not created.")


HISTORY_LEADER = "0x" + "8" * 40
HISTORY_RUNS = 850
OBSERVATIONS = 480


def _grow(event):
    """Repeat an authentic bounded, paused history across independent replay IDs."""
    start = event["received_ms"] - 1000
    with connect() as db:
        template = create(db, leader=HISTORY_LEADER, budget=Decimal("50.00"), entry=Decimal("10.00"),
                          policy="hold_to_resolution", source="replay", start_ms=start)
    control(template, "pause")
    for index in range(OBSERVATIONS):
        when = start + 1000 * (index + 1)
        sample = dict(event, id=f"sample-{index}", leader=HISTORY_LEADER,
                      received_ms=when, source_ms=when - 100,
                      book=dict(event["book"], received_ms=when, source_ms=when - 50))
        if observe(template, sample) != "entry paused, data gap or superseding sale":
            raise ValueError("Unexpected recovery history decision.")
    with connect() as db:
        db.execute("CREATE TEMP TABLE copies (id uuid) ON COMMIT DROP")
        for first in range(1, HISTORY_RUNS, 25):
            db.execute("TRUNCATE copies")
            db.execute("INSERT INTO copies SELECT gen_random_uuid() FROM generate_series(1, %s)",
                       (min(25, HISTORY_RUNS - first),))
            db.execute("INSERT INTO shadow_runs SELECT c.id,r.config,r.state FROM copies c "
                       "CROSS JOIN shadow_runs r WHERE r.id=%s", (template,))
            db.execute("INSERT INTO shadow_observations SELECT c.id,o.source_id,o.event FROM copies c "
                       "CROSS JOIN shadow_observations o WHERE o.run_id=%s", (template,))
            db.execute("INSERT INTO shadow_journal(run_id,kind,occurred_ms,evidence) "
                       "SELECT c.id,j.kind,j.occurred_ms,j.evidence FROM copies c CROSS JOIN "
                       "shadow_journal j WHERE j.run_id=%s ORDER BY c.id,j.seq", (template,))


def history(restored):
    """Fingerprint each repeat without exporting private rows to the host."""
    import hashlib

    digest = hashlib.sha256()
    with connect() as db:
        rows = db.execute("SELECT id,config,state FROM shadow_runs WHERE config->>'leader'=%s ORDER BY id",
                          (HISTORY_LEADER,)).fetchall()
        if len(rows) != HISTORY_RUNS:
            raise ValueError("Missing recovery histories.")
        for run, config, state in rows:
            if (not state["paused"] or state["supervised"] or state["pending"]
                    or state["generation"] != int(restored) or state["gap"] != restored):
                raise ValueError("Recovery history fence differs.")
            stable = {k: v for k, v in state.items() if k not in ("gap", "generation", "poll_token")}
            digest.update(json.dumps([str(run), config, stable], sort_keys=True).encode())
        for first in range(0, HISTORY_RUNS, 25):
            ids = [row[0] for row in rows[first:first + 25]]
            for table, order, count in (("shadow_observations", "source_id", OBSERVATIONS),
                                        ("shadow_journal", "seq", 2 * OBSERVATIONS + 2)):
                skip = "AND kind <> 'restored_paused'" if table == "shadow_journal" else ""
                checks = db.execute(f"""
                    SELECT run_id, count(*), encode(sha256(string_agg(sha256(convert_to(t::text, 'UTF8')), ''::bytea ORDER BY {order})), 'hex')
                    FROM {table} t WHERE run_id=ANY(%s) {skip}
                    GROUP BY run_id ORDER BY run_id
                """, (ids,)).fetchall()
                if [(key, n) for key, n, _ in checks] != [(key, count) for key in ids]:
                    raise ValueError("Recovery history is incomplete.")
                for _, _, checksum in checks:
                    digest.update(checksum.encode())
    return dict(runs=HISTORY_RUNS, observations=HISTORY_RUNS * OBSERVATIONS, checksum=digest.hexdigest())


def capture(action, marker, *, measure=False):
    validate_mode()
    account = UUID(marker)
    project = os.environ["POLYSIA_ENVIRONMENT_NAME"]
    events = json.loads(Path(__file__).with_name("fixtures").joinpath("shadow-cycle.json").read_text())
    if action == "restored":
        # The host must also have matched the original acquisition fingerprint.
        if (not re.fullmatch(r"polysia-r-[a-f0-9]{30}", project)
                or project != os.environ["POLYSIA_RECOVERY_CLONE"]
                or os.environ["POLYSIA_RECOVERY_TEST_DB"] != "1"
                or not runtime_matches(project)):
            raise ValueError("Wrong restore drill target.")
    else:
        if (action not in ("seed", "source") or not re.fullmatch(r"polysia-recovery-qa-[a-f0-9]{12}", project)
                or not database_enabled("POLYSIA_RECOVERY_TEST_DB")):
            raise ValueError("Wrong source drill target.")
        if action == "seed":
            _seed(account, events)
            _grow(events[0])
    joint = joint_shadow.report(account)
    with connect() as db:
        receipts = db.execute("SELECT draft_id::text,revision,reference,terms_id,recorded_at::text "
                              "FROM draft_receipts ORDER BY draft_id,revision").fetchall()
        ids = [row[0] for row in db.execute(
            "SELECT id FROM shadow_runs WHERE config->>'leader' <> %s ORDER BY id", (HISTORY_LEADER,))]
    runs = [report(run, export=True) for run in ids]
    if action == "restored":
        from polysia import read_limits as limits
        from polysia.errors import WorkspaceError
        from polysia import account_access as access
        from tests.account_peer import Peer
        state = limits.inspect(lambda _: True)
        if not state.held or state.requested.budget != 8 or state.recent:
            raise AssertionError("Restored read authority or stale receipt.")
        if limits.admit("stale", "data", False) is not limits.Refusal.RESTORE:
            raise AssertionError("Missing later restrictions did not block public work.")
        with connect() as db:
            try:
                access.directory(Peer(), db)
            except WorkspaceError:
                pass
            else:
                raise AssertionError("Restored database admitted a fresh identity.")
        public = next(r for r in runs if r["config"]["source"] == "public")
        try:
            observe(public["run"], events[0], source="public", generation=public["state"]["generation"] - 1)
        except ObsoletePoll:
            pass
        else:
            raise AssertionError("A pre-restore poll retained its subscription.")
    saved = workspace()
    evidence = saved["selections"][0]
    for field, amount in (("first_budget_review", "50.00"), ("budget_review", "65.00")):
        decision = evidence[field]
        if (decision["budget_usd"] != amount or decision["status"] != "observed_fit"
                or decision["observation_id"] != observation_identity(decision, "budget")):
            raise AssertionError("Lost retained budget facts")
    result = dict(receipts=receipts, workspace=saved, watched=list_wallets(), runs=runs, joint=joint)
    if measure:
        result["history"] = history(action == "restored")
    return result


def web_refusal():
    from polysia import backup_web
    from polysia.errors import Failure, WorkspaceError

    if not database_enabled("POLYSIA_RECOVERY_TEST_DB"):
        raise ValueError("Wrong recovery target.")
    try:
        transfer = backup_web.download()
    except WorkspaceError as error:
        if error.kind != Failure.UNAVAILABLE or "python3 tools/maintenance.py backup" not in str(error):
            raise
        return True
    transfer.resources.close()
    raise AssertionError("Oversized history became available to the browser.")


def restored_controls(marker, other):
    """Exercise only isolated, stopped restores without starting any poller."""
    snapshot = capture("restored", marker)
    account = UUID(marker)
    forward = uuid5(account, "forward")
    public = next(r for r in snapshot["runs"] if r["config"]["source"] == "public")
    run = UUID(public["run"])
    shared = joint_shadow.report(forward)
    member = next(iter(shared["state"]["members"]))
    issued = dict(run=public["control_version"], replay=snapshot["joint"]["version"], forward=shared["version"])

    def stale(command, *args, version):
        try:
            command(*args, expected=version)
        except ValueError:
            return
        raise AssertionError("Another restoration's command was accepted.")

    if other:
        stale(joint_shadow.control, account, "release", version=other["replay"])
        stale(joint_shadow.control, forward, "release", version=other["forward"])
        stale(subscribe, run, True, version=other["run"])
        stale(control, run, "resume", version=other["run"])
        if capture("restored", marker) != snapshot or joint_shadow.report(forward) != shared:
            raise AssertionError("Stale commands changed held evidence.")

    released = joint_shadow.control(forward, "release", expected=issued["forward"])
    issued["released"] = released["version"]
    if other:
        before = joint_shadow.report(forward)
        stale(joint_forward.subscribe, forward, True, version=other["released"])
        if joint_shadow.report(forward) != before:
            raise AssertionError("Stale subscription changed forward evidence.")
    joint_forward.subscribe(forward, True, expected=issued["released"])
    subscribed = joint_shadow.report(forward)
    issued["subscribed"] = subscribed["version"]
    if other:
        stale(joint_shadow.control, forward, "resume", member, version=other["subscribed"])
        if joint_shadow.report(forward) != subscribed:
            raise AssertionError("Stale resume changed a forward member.")
    joint_shadow.control(forward, "resume", member, expected=issued["subscribed"])
    subscribe(run, True, expected=issued["run"])
    control(run, "resume", expected=report(run)["control_version"])
    if (joint_shadow.report(forward)["state"]["members"][member]["paused"]
            or report(run)["state"]["paused"] or not report(run)["state"]["supervised"]):
        raise AssertionError("Current controls did not apply.")
    issued.update(restored_reviews(snapshot, other))
    return issued


def restored_reviews(snapshot, other):
    """Reuse revision two across independent supported restores of the same revision one."""
    from unittest.mock import patch
    from fastapi.testclient import TestClient
    from polysia import diagnostics, web
    from polysia.research import DraftInput

    issued = {}
    drafts = sorted(snapshot["workspace"]["drafts"], key=lambda d: d["id"])
    members = [d for d in drafts if d["policy"] == "exit_on_later_sale"]
    assert len(members) == 2

    def evidence():
        with connect() as db:
            return [db.execute("SELECT * FROM draft_receipts ORDER BY draft_id,revision").fetchall()] + [
                    db.execute(f"SELECT * FROM {name} ORDER BY id").fetchall()
                    for name in ("discovery_drafts", "shadow_runs", "shadow_shared_accounts", "shadow_intents")]

    with patch.object(diagnostics, "_enqueue"), TestClient(web.application(), base_url="http://localhost",
                                                 headers={"origin": "http://localhost"}) as client:
        for index, row in enumerate(members):
            assert row["revision"] == 1
            fields = {k: row[k] for k in DraftInput.model_fields if k in row}
            edit = dict(fields, edit_base=row["edit_base"], budget_usd="80.00" if other and index else "50.00")
            saved = save_draft(edit)
            assert saved["revision"] == 2
            base_key = f"edit_{index}"
            issued[base_key] = saved["edit_base"]
            if other:
                before = evidence()
                form = dict(fields, revision=2, name="Renamed", budget_usd="50.00", edit_base=other[base_key])
                assert client.post("/api/preview", json=form).status_code == 409
                fresh = client.post("/api/preview", json=dict(form, edit_base=saved["edit_base"]))
                assert fresh.status_code == 200
                assert client.post("/api/draft", json=dict(form, review=fresh.json()["review"])).status_code == 409
                assert before == evidence()
            tag = f"activate_{index}"
            issued[tag] = stamp(saved, "activate")
            command = dict(draft=row["id"], revision=2)

            def refuse():
                before = evidence()
                reply = client.post("/api/activate", json=dict(command, review=other[tag]))
                assert reply.status_code == 409 and reply.json()["outcome"] == "refused"
                assert evidence() == before

            if other:
                refuse()
            valid = dict(command, review=issued[tag])
            response = client.post("/api/activate", json=valid)
            assert response.status_code == 200
            assert report(UUID(response.json()["run"]))["config"]["budget"] == edit["budget_usd"]
            if other:
                refuse()
            committed = evidence()
            assert client.post("/api/activate", json=valid).json() == response.json()
            assert evidence() == committed
    return issued

def grant():
    from tests.test_execution import Receiver,prepare
    if not database_enabled("POLYSIA_RECOVERY_TEST_DB"):
        raise ValueError("Wrong source.")
    draft = next(d for d in workspace()["drafts"] if d["name"]=="Recovery 1")
    return prepare(Receiver(),[draft]).revision>0


def restrict():
    from polysia import account_access as access, execution, read_limits as limits, read_recovery
    from tests.test_execution import Receiver,observation,ref
    if not database_enabled("POLYSIA_RECOVERY_TEST_DB"):
        raise ValueError("Wrong source.")
    peer = Receiver()
    with connect() as db:
        peer.actor,value = db.execute("SELECT actor,evidence FROM account_access").fetchone()
        peer.accounts[0] = access.Identity(**{k:value[k] for k in access.Identity.model_fields})
        peer.results[value["operation"]] = value
        directory = access.directory(peer, db)
        policy, = db.execute("SELECT policy FROM execution_accounts").fetchone()
        peer.grant = execution.Mandate.model_validate(policy)
        key, = peer.grant.strategies
        draft,_ = execution.draft_terms(db,key)
    row = directory.accounts[0]
    subject = access.Subject(wallet=row.wallet,revision=row.revision,session=row.session,lifetime=directory.lifetime)
    peer.venue = observation(peer,draft["address"])
    peer.venue.book.minimum = "1"
    identity = execution.reserve(peer,subject,key,peer.venue)
    peer.lost = True
    try:
        execution.dispatch(peer,subject,identity)
    except TimeoutError:
        pass
    assert peer.admissions==[identity] and execution.inspect(peer,subject)["committed"]=="2.020000"
    execution.control(peer,subject,ref(),1,"tighten",maximum="3.00")
    execution.control(peer,subject,ref(),2,"pause")
    execution.control(peer,subject,ref(),3,"handover")
    late = peer.orders_seen[identity]
    late["terminal"] = True
    late["fills"][0].update(state="confirmed",balance_verified=True)
    assert limits.admit("late", "data", False, cost=5) == 0
    limits.finish("late", 200)
    limits.change(limits.ReadChange(lifetime=directory.lifetime, revision=1, reference=str(uuid4()),
                  change=limits.ReadPatch(budget=6)), lambda _: "host", commit=True)
    row = directory.accounts[0]
    for action in ("pause", "revoke"):
        row = access.decide(peer, access.Decision(lifetime=directory.lifetime, session=row.session,
                    wallet=row.wallet, revision=row.revision, operation=row.operation, action=action))
    assert row.paused and row.status == "revoked"
    record = read_recovery.seal()
    assert limits.admit("stale-writer", "data", True) is limits.Refusal.RESTORE
    try:
        execution.control(peer,subject,ref(),4,"pause")
    except execution.Withheld:
        pass
    else:
        raise AssertionError("A sealed writer changed execution controls.")
    return dict(record=record, digest=read_recovery.fingerprint(record),late=late)


def restrictions(envelope):
    from polysia import account_access as access, read_limits as limits, read_recovery
    from polysia.errors import WorkspaceError
    from tests.account_peer import Peer

    project = os.environ["POLYSIA_ENVIRONMENT_NAME"]
    if (not re.fullmatch(r"polysia-r-[a-f0-9]{30}", project) or not runtime_matches(project)
            or project != os.environ["POLYSIA_RECOVERY_CLONE"] or os.environ["POLYSIA_RECOVERY_TEST_DB"] != "1"):
        raise ValueError("Wrong restore target.")
    record, digest = envelope["record"], envelope["digest"]
    state = limits.inspect(lambda _: True)
    target = state.lifetime
    assert target != record["source"] and state.held
    with connect() as db:
        prior, = db.execute("SELECT evidence FROM account_access").fetchone()
        assert prior["status"] == "readable" and not prior["paused"]

    def owner(lifetime, checksum):
        return lifetime == target and checksum == digest

    for evidence, actor in ((None, owner), (dict(record, changes=[]), owner),
                            (dict(record, caps={"budget":8}), owner), (record, lambda *_:False)):
        try:
            read_recovery.recover(evidence, target, digest, actor)
        except ValueError:
            pass
        else:
            raise AssertionError("Missing or inconsistent records restored authority.")
        assert limits.admit("stale", "data", False) is limits.Refusal.RESTORE
    from copy import deepcopy
    for field in ("control","amount"):
        changed = deepcopy(record)
        if field=="control":
            del changed["execution"]["events"][-2]
        else:
            changed["execution"]["intents"][0]["reserve"]="0"
        try:
            read_recovery.recover(changed,target,read_recovery.fingerprint(changed),lambda *_:True)
        except ValueError:
            pass
        else:
            raise AssertionError("Inconsistent history survived handoff.")
    read_recovery.recover(record, target, digest, owner)
    for _ in range(2):
        limits.finish("late", 200)
    restored = limits.inspect(lambda _: True)
    assert restored.spent == 5 and restored.requested.budget == 6 and restored.revision == 2
    assert restored.routes[0].successes == 1
    assert limits.admit("remaining", "data", False) == 0
    limits.finish("remaining", 200)
    assert limits.admit("too-much", "data", False) > 0
    verify_late(envelope,target)
    with connect() as db:
        current, = db.execute("SELECT evidence FROM account_access").fetchone()
        assert current["paused"] and current["status"] == "revoked"
        try:
            access.directory(Peer(), db)
        except WorkspaceError:
            return True
    raise AssertionError("Public recovery restored private access.")


def verify_late(envelope,target):
    from polysia import execution_recovery,execution
    digest,late = envelope["digest"],envelope["late"]

    def reconcile(lifetime,checksum,wallet,identity):
        return (lifetime,checksum,wallet,identity)==(target,digest,late["wallet"],late["identity"])

    try:
        execution_recovery.late(target,digest,late,lambda *_:False)
    except execution.Withheld:
        pass
    else:
        raise AssertionError("No reconciliation grant.")
    for _ in range(2):
        result = execution_recovery.late(target,digest,late,reconcile)
        assert result["status"]=="closed" and Decimal(result["reserved"])==0
        assert Decimal(result["committed"])==Decimal("1.01") and Decimal(result["remaining"])==Decimal("1.99")
    with connect() as db:
        assert db.execute("""SELECT revision,paused,stopped,generation,policy->>'maximum'
                             FROM execution_accounts""").fetchall()==[(4,True,True,3,"3.00")]
        kinds = [r[0] for r in db.execute("SELECT evidence->>'kind' FROM execution_events")]
        assert kinds.count("dispatch")==kinds.count("fill")==kinds.count("settled")==1
