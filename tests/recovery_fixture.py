"""Private in-container fixture for the host recovery drill. No standalone export command."""

from decimal import Decimal
import json
import os
from pathlib import Path
import re
from uuid import UUID, uuid4, uuid5

from tests import historical_orders as historical
from polysia import discovery_data, explore, joint_forward, joint_shadow
from tests.research_fixture import PublicObservations, review as stamp, reviewed, save_draft, save_selection
from polysia.discovery_models import observation_identity
from polysia.discovery_workspace import save_budget_review, update_settings, workspace
from polysia.foundation import connect, require_nontrading
from polysia.shadow_cycle import replay
from polysia.shadow_report import report
from polysia.shadow_cycle import control, observe
from polysia.operating import ObsoletePoll
from polysia.shadow_store import activate_draft, create, subscribe
from polysia.storage_schema import TABLES
from polysia.wallet_bookmarks import list_wallets, create_wallet
from polysia.wallet_models import CreateBookmark
from tests.qa_database import database_enabled, runtime_matches


def maintenance_matrix(host_query):
    """Run both admission decisions against the same temporary PostgreSQL rows."""
    from polysia.release_request import maintenance_holds

    if not database_enabled("POLYSIA_RECOVERY_TEST_DB"):
        raise ValueError("Wrong admission test target.")
    with connect() as db:
        db.execute("CREATE TEMP TABLE shadow_runs(state jsonb)")
        db.execute("CREATE TEMP TABLE shadow_shared_accounts(state jsonb)")
        db.execute("""CREATE TEMP TABLE execution_accounts(stopped boolean,paused boolean,policy jsonb,
            wallet text DEFAULT 'wallet',revision bigint DEFAULT 2)""")
        db.execute("""CREATE TEMP TABLE execution_events(wallet text,seq bigint,intent uuid,
            reference text,evidence jsonb)""")
        db.execute("CREATE TEMP TABLE execution_intents(status text,reserve numeric)")
        db.execute("CREATE TEMP TABLE account_access(archived boolean,evidence jsonb)")
        db.execute("INSERT INTO pg_temp.account_access VALUES (true)")
        for mask in range(128):
            db.execute("TRUNCATE pg_temp.shadow_runs, pg_temp.shadow_shared_accounts, "
                       "pg_temp.execution_accounts, pg_temp.execution_intents")
            db.execute("INSERT INTO pg_temp.shadow_runs VALUES (jsonb_build_object('supervised', %s))",
                       (bool(mask & 1),))
            db.execute("INSERT INTO pg_temp.shadow_shared_accounts VALUES "
                       "(jsonb_build_object('pending', %s::text))", ("review" if mask & 2 else None,))
            unknown_custody = bool(mask & 64)
            db.execute("UPDATE pg_temp.account_access SET archived=%s", (not unknown_custody,))
            db.execute("""INSERT INTO pg_temp.execution_accounts VALUES
                (%s,%s,jsonb_build_object('environment','isolated'))""",(not mask & 4,not mask & 16))
            db.execute("INSERT INTO pg_temp.execution_intents VALUES (%s, %s), ('withheld',0)",
                       ("open" if mask & 8 else "closed",int(bool(mask & 32))))
            expected = (["shadow"] if mask & 3 else []) + (["execution"] if mask & 124 else [])
            if maintenance_holds(db) != expected or db.execute(host_query).fetchone() != (mask == 0,):
                raise AssertionError(f"Maintenance decision differs for mask {mask}")
        db.execute("TRUNCATE pg_temp.shadow_runs, pg_temp.shadow_shared_accounts, pg_temp.execution_intents")
        db.execute("UPDATE pg_temp.account_access SET archived=true")
        db.execute("""UPDATE pg_temp.execution_accounts SET stopped=true,paused=true,
                      policy=jsonb_build_object('environment','provider')""")
        if maintenance_holds(db)!=["execution"] or db.execute(host_query).fetchone()!=(False,):
            raise AssertionError("A stopped mandate cannot establish external custody.")
        db.execute("""UPDATE pg_temp.execution_accounts SET policy=policy||'{"reference":"original"}'::jsonb""")
        db.execute("""UPDATE pg_temp.account_access SET archived=false,evidence='{"status":"revoked"}'""")
        db.execute("""INSERT INTO pg_temp.execution_events VALUES ('wallet',3,NULL,'flat:2',
            '{"kind":"flat","after":2,"revision":2,"mandate":"original"}')""")
        if maintenance_holds(db) or db.execute(host_query).fetchone()!=(True,):
            raise AssertionError("Revoked access and proven flat history must survive maintenance.")
        db.execute("""INSERT INTO pg_temp.execution_events VALUES ('wallet',4,NULL,'later','{}')""")
        if maintenance_holds(db)!=["execution"] or db.execute(host_query).fetchone()!=(False,):
            raise AssertionError("A later event must invalidate prior clearance.")
    return True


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
    # A simulated interrupted grant is already expired before any worker can
    # observe it. The restored catalog must also revoke its original owner.
    from psycopg.types.json import Jsonb
    reference = str(uuid5(account, "public-search"))
    with connect() as db:
        scope = dict(method="overall-buyers.v1", cycles=1, units=3, minutes=1, seed="576455e")
        db.execute("""INSERT INTO discovery_searches(id,lifetime,scope,phase,created_ms,expires_ms,due_ms,lease_ms,attempts,generation)
                      VALUES (%s,%s,%s,'running',1000,61000,1000,46000,1,2)""",
                   (reference,state.lifetime,Jsonb(scope)))
        request = dict(reference=reference,lifetime=str(state.lifetime),action="start",cycles=1,units=3,minutes=1)
        applied = dict(reference=reference,lifetime=str(state.lifetime),search=reference,generation=1,phase="ready",
                       used=0,completed=0,ceiling=3,units=3,minutes=1,cycles=1,expires_ms=61000)
        db.execute("INSERT INTO discovery_requests VALUES (%s,%s,%s)",
                   (reference,reference,Jsonb(dict(command=request,applied=applied))))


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
    require_nontrading()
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
        from polysia import discovery_search
        from unittest.mock import patch
        reference = str(uuid5(account, "public-search"))
        with patch.object(discovery_search.sample, "read_page", side_effect=AssertionError("Resurrected search")):
            discovery_search.execute(UUID(reference))
            receipt = discovery_search.inspect(reference)["history"][0]
            if (receipt["phase"], receipt["reason"], receipt["current"], receipt["used"]) != ("stopped","restored",False,1):
                raise AssertionError("Restore did not fence the interrupted search.")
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
    from polysia.strategy_models import DraftInput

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
    from datetime import UTC, datetime, timedelta
    from polysia import account_access as access, execution, read_limits as limits
    from tests.test_execution import Receiver, observation, prepare, ref

    if not database_enabled("POLYSIA_RECOVERY_TEST_DB"):
        raise ValueError("Wrong source.")
    peer = Receiver()
    draft = next(d for d in workspace()["drafts"] if d["name"] == "Recovery 1")
    subject = prepare(peer, [draft], rights=["increase", "cancel", "reconcile"])
    peer.venue = observation(peer, draft["address"])
    peer.venue.book.minimum = "1"
    unsent = historical.reserve(peer, subject, draft["id"], peer.venue)
    execution.cancel(peer, execution.Cancel(subject=subject, action="cancel", operation=ref(), control=1, intent=unsent))
    assert not peer.admissions and Decimal(historical.inspect(peer, subject)["committed"]) == 0

    # Capture an interrupted application, then its actual rejection on the original operation.
    other = peer.accounts[1]
    command = access.Decision(lifetime=subject.lifetime, revision=0, wallet=other.wallet,
                              session=other.session, action="connect", operation=ref())
    peer.interrupted = peer.reject = True
    try:
        access.decide(peer, command)
    except TimeoutError:
        pass
    else:
        raise AssertionError("Missing pending operation.")
    refused_seal()
    peer.interrupted = False
    rejected = access.decide(peer, command.model_copy(update={"action":"reconcile", "revision":1}))
    assert rejected.status == "rejected"

    # A separate original readable grant expires naturally before the source is sealed.
    expiry = datetime.now(UTC) - timedelta(seconds=1)
    original = other.model_copy(update={"session":ref(), "expires":expiry.isoformat()})
    expired = access.Access(**original.model_dump(), status="readable", revision=2, paused=False, operation=ref())
    with connect() as db:
        from psycopg.types.json import Jsonb
        db.execute("INSERT INTO account_access VALUES (%s,%s,%s,%s,%s)",
                   (expired.operation, subject.lifetime, expired.wallet, ref(), Jsonb(expired.model_dump())))
    assert not limits.inspect(lambda _: True).held
    return True


def refused_seal():
    from polysia import read_recovery, read_limits as limits
    try:
        read_recovery.seal()
    except ValueError as error:
        assert "revoke readable access" in str(error)
    else:
        raise AssertionError("An unresolved grant permanently held the source.")
    assert not limits.inspect(lambda _: True).held


def contradictions(ledger):
    """Change one authentic source fact at a time, retaining all other evidence."""
    from copy import deepcopy
    for field in ("status", "missing", "accepted", "flag", "events", "duplicate", "quantity",
                  "operation", "control", "permission", "reference", "reason"):
        changed = deepcopy(ledger)
        events = changed["events"]
        native = next(r["evidence"] for r in events if r["evidence"]["kind"] == "native")
        result = native["result"]
        cancel = next(r for r in events if r["evidence"]["kind"] == "withheld")
        evidence = cancel["evidence"]
        if field == "status":
            result["status"] = "FILLED"
        elif field == "missing":
            del result["status"]
        elif field == "accepted":
            result["status"] = "ACCEPTED"
        elif field == "flag":
            native["cancelled"] = False
        elif field == "events":
            result["events"].reverse()
        elif field == "duplicate":
            result["events"].append("OrderCanceled")
        elif field == "quantity":
            result["events"].remove("OrderCanceled")
            result["status"], native["cancelled"] = "FILLED", False
        elif field == "operation":
            evidence["operation"] = str(uuid4())
        elif field == "control":
            evidence["control"] = 88
        elif field == "permission":
            changed["accounts"][0]["policy"]["actions"].remove("cancel")
        elif field == "reference":
            cancel["reference"] = "dispatch:" + cancel["intent"]
        else:
            evidence["reason"] = ""
        yield field, changed


def checked_seal(late=None):
    from unittest.mock import patch
    from polysia import execution_recovery, read_recovery
    from tests.test_execution_recovery import authority_variants, receipt_variants
    before = held_snapshot()

    def rejected(field, changed, reason=None):
        with patch.object(execution_recovery, "ledger", return_value=changed):
            try:
                read_recovery.seal()
            except ValueError as exc:
                assert reason is None or reason in str(exc), (field, str(exc))
            else:
                raise AssertionError("Invalid source sealed: " + field)
        assert held_snapshot() == before

    for field, changed in contradictions(before[0]):
        rejected(field, changed)
    if late:
        _, settled, _ = next(receipt_variants(before[0], late))
        for field, changed, reason in (*receipt_variants(before[0], late), *authority_variants(settled, late)):
            if reason:
                rejected(field, changed, reason)
    record = read_recovery.seal()
    if not record["traffic"].get("lineage"):
        # Receiver refusal and the control's exact pending set need no cancel mandate.
        from copy import deepcopy
        grants = {value["operation"]: (actor, value) for actor, value in record["access"]}
        with connect() as db:
            for _, changed, reason in authority_variants(settled, late):
                if not reason:
                    execution_recovery.verify(db, changed, record["source"], 0, grants)
        for gate in (True, False):
            ledger = deepcopy(record["execution"])
            ledger["accounts"][0]["policy"]["actions"].remove("cancel")
            events = ledger["events"]
            row = next(r for r in events if r["evidence"]["kind"] == "withheld")
            if gate:
                row.update(reference="withheld:" + row["intent"],
                           evidence=dict(kind="withheld", reason="Approved route expired"))
            else:
                from polysia.execution import approval_stamp
                # Withhold the first entry before approving the next one.
                control = next(r for r in events if r["evidence"]["kind"] == "control")
                events.remove(control)
                control["evidence"]["withheld"] = [row["intent"]]
                events[events.index(row)] = dict(control, seq=row["seq"])
                approval = next(i["approved"] for i in ledger["intents"] if i["id"] == late["identity"])
                approval["control"] = 2
                next(r["evidence"] for r in events if r["intent"] == late["identity"]).update(
                    control=2, review=approval_stamp(record["source"], approval))
            with connect() as db:
                execution_recovery.verify(db, ledger, record["source"], 0, grants)
    return record


def restrict():
    from unittest.mock import patch
    from polysia import account_access as access, execution, execution_recovery, read_limits as limits, read_recovery
    from tests.test_execution import Receiver, observation, ref
    if not database_enabled("POLYSIA_RECOVERY_TEST_DB"):
        raise ValueError("Wrong source.")
    peer = Receiver()
    with connect() as db:
        peer.actor,value = db.execute("""SELECT actor,evidence FROM account_access a
            JOIN execution_accounts e ON a.actor=e.owner_ref AND a.wallet=e.wallet""").fetchone()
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
    identity = historical.reserve(peer,subject,key,peer.venue)
    peer.lost = True
    try:
        historical.dispatch(peer,subject,identity)
    except TimeoutError:
        pass
    assert peer.admissions==[identity] and historical.inspect(peer,subject)["committed"]=="2.020000"
    historical.control(peer,subject,ref(),1,"tighten",maximum="3.00")
    historical.control(peer,subject,ref(),2,"pause")
    historical.control(peer,subject,ref(),3,"handover")
    refused_seal()
    late = peer.orders_seen[identity]
    late["terminal"] = True
    late["fills"][0].update(state="confirmed",balance_verified=True)
    assert limits.admit("late", "data", False, cost=5) == 0
    limits.finish("late", 200)
    limits.change(limits.ReadChange(lifetime=directory.lifetime, revision=1, reference=str(uuid4()),
                  change=limits.ReadPatch(budget=6)), lambda _: "host", commit=True)
    for action in ("pause", "revoke"):
        row = access.decide(peer, access.Decision(lifetime=directory.lifetime, session=row.session,
                    wallet=row.wallet, revision=row.revision, operation=row.operation, action=action))
    assert row.paused and row.status == "revoked"
    with patch.object(execution_recovery, "capture", side_effect=RuntimeError("interrupted")):
        try:
            read_recovery.seal()
        except RuntimeError as error:
            assert str(error) == "interrupted"
        else:
            raise AssertionError("Interrupted seal succeeded.")
    assert not limits.inspect(lambda _: True).held
    with connect() as db:
        assert db.execute("SELECT count(*) FROM account_access WHERE evidence->>'status'='readable'").fetchone() == (1,)
    record = checked_seal(late)
    assert sorted(value["status"] for _, value in record["access"]) == ["expired", "rejected", "revoked"]
    assert limits.admit("stale-writer", "data", True) is limits.Refusal.RESTORE
    try:
        historical.control(peer,subject,ref(),4,"pause")
    except execution.Withheld:
        pass
    else:
        raise AssertionError("A sealed writer changed execution controls.")
    return dict(record=record, digest=read_recovery.fingerprint(record), late=late, io=measure_unchanged(record))


def measure_unchanged(record):
    """Repeat an authentic, cancelled approval on temporary canonical tables only."""
    from copy import deepcopy
    from time import perf_counter
    import tracemalloc
    from psycopg.types.json import Jsonb
    from polysia import execution, execution_recovery

    class Count:
        queries = writes = 0

        def execute(self, query, *args):
            self.queries += 1
            if not query.strip().startswith("SELECT"):
                self.writes += 1
            return db.execute(query, *args)

    actor = record["source"]
    grants = {value["operation"]: (owner, value) for owner, value in record["access"]}
    sample = next(row["approved"] for row in record["execution"]["intents"] if row["status"] == "withheld")
    cancelled = next(e["evidence"] for e in record["execution"]["events"] if e["evidence"]["kind"] == "withheld")
    copies = {}
    for _ in range(1000):
        approval = deepcopy(sample)
        key = approval["position_id"] = approval["order"]["id"] = str(uuid4())
        approval["source_action"] = approval["venue"]["signal"]["id"] = str(uuid4())
        receipt = dict(kind="approved", control=1, review=execution.approval_stamp(actor, approval))
        copies[key] = dict(approval=approval, receipt=receipt, cancel=dict(cancelled, operation=str(uuid4())))
    with connect() as db:
        for name in ("execution_accounts", "execution_intents", "execution_events"):
            db.execute(f"CREATE TEMP TABLE {name} (LIKE public.{name} INCLUDING ALL) ON COMMIT DROP")
        db.execute("INSERT INTO execution_accounts SELECT * FROM public.execution_accounts")
        db.execute("""INSERT INTO execution_intents SELECT key::uuid, value->'approval'->>'wallet',
            (value->'approval'->>'draft')::uuid, value->'approval'->>'source_action',
            'withheld',0,value->'approval' FROM jsonb_each(%s)""", (Jsonb(copies),))
        db.execute("""INSERT INTO execution_events(wallet,reference,evidence)
            SELECT wallet,reference,evidence FROM public.execution_events WHERE evidence->>'kind'='provision'""")
        db.execute("""INSERT INTO execution_events(wallet,intent,reference,evidence)
            SELECT value->'approval'->>'wallet',key::uuid,reference,evidence
            FROM jsonb_each(%s) CROSS JOIN LATERAL (VALUES
                (1, 'approved:'||key, value->'receipt'),
                (2, 'cancel:'||(value->'cancel'->>'operation'), value->'cancel')
            ) AS pair(step,reference,evidence) ORDER BY key,step""", (Jsonb(copies),))
        db.execute("""INSERT INTO execution_events(wallet,reference,evidence)
            SELECT wallet,reference,evidence FROM public.execution_events WHERE evidence->>'kind'='control' ORDER BY seq""")
        final = execution_recovery.ledger(db)
        db.execute("UPDATE execution_accounts SET generation=generation+1")
        counted = Count()
        tracemalloc.start()
        started = perf_counter()
        execution_recovery.restore(counted, actor, 0, grants, final)
        elapsed = perf_counter() - started
        peak = tracemalloc.get_traced_memory()[1]
        tracemalloc.stop()
        assert len(final["intents"]) == 1000 and counted.queries <= 4 and counted.writes == 0
    return dict(unchanged=len(final["intents"]), queries=counted.queries, writes=counted.writes,
                elapsed_seconds=round(elapsed, 4), python_peak_bytes=peak)


def clone_target():
    from polysia import read_limits as limits
    project = os.environ["POLYSIA_ENVIRONMENT_NAME"]
    if (not re.fullmatch(r"polysia-r-[a-f0-9]{30}", project) or not runtime_matches(project)
            or project != os.environ["POLYSIA_RECOVERY_CLONE"] or os.environ["POLYSIA_RECOVERY_TEST_DB"] != "1"):
        raise ValueError("Wrong restore target.")
    return limits.inspect(lambda _: True)


def held_snapshot(connection=None):
    from contextlib import nullcontext
    from psycopg import sql
    from polysia import execution_recovery
    with nullcontext(connection) if connection is not None else connect() as db:
        schema = "pg_temp" if connection is not None else "public"
        sequence, = db.execute("""SELECT relname FROM pg_class
            WHERE oid=pg_get_serial_sequence(%s,'seq')::regclass""", (schema+".execution_events",)).fetchone()
        return (execution_recovery.ledger(db),
                [row for row, in db.execute("SELECT to_jsonb(a) FROM account_access a ORDER BY operation")],
                db.execute("SELECT * FROM read_changes ORDER BY reference").fetchall(),
                db.execute("SELECT * FROM read_policy").fetchall(),
                db.execute(sql.SQL("SELECT last_value, is_called FROM {}").format(
                    sql.Identifier(schema, sequence))).fetchone())


def recover_account_snapshot(db, actor, source, expected_hold):
    """Compare an earlier account archive with independent stopped-source receipts in a private schema."""
    from contextlib import nullcontext
    from unittest.mock import patch
    from psycopg.types.json import Jsonb
    from polysia import read_limits, read_recovery

    if not database_enabled("POLYSIA_TEST_DATABASE"):
        raise ValueError("A disposable account fixture is required")
    with patch.object(read_limits,"connect",return_value=nullcontext(db)):
        for name in ("execution_accounts","execution_intents","execution_events","account_access",
                     "read_policy","read_changes","schema_metadata"):
            db.execute(f"CREATE TEMP TABLE {name} (LIKE public.{name} INCLUDING ALL) ON COMMIT DROP")
        db.execute("INSERT INTO schema_metadata SELECT * FROM public.schema_metadata")
        db.execute("INSERT INTO read_policy SELECT singleton,0,caps,'{}',false FROM public.read_policy")
        db.execute("""INSERT INTO account_access OVERRIDING SYSTEM VALUE SELECT * FROM public.account_access
                      WHERE actor=%s""",(actor,))
        record = read_recovery.seal()
        db.execute("TRUNCATE pg_temp.account_access")
        db.execute("INSERT INTO account_access OVERRIDING SYSTEM VALUE SELECT * FROM pg_temp.saved_account")
        target = str(uuid4())
        db.execute("UPDATE schema_metadata SET instance_id=%s",(target,))
        db.execute("UPDATE read_policy SET traffic=%s",(Jsonb(dict(restored_from=source)),))
        digest = read_recovery.fingerprint(record)
        def replay():
            with db.transaction():
                read_recovery.recover(record,target,digest,lambda t,d:(t,d)==(target,digest))
        def snapshot():
            return (db.execute("SELECT held,traffic ? 'private_held' FROM read_policy").fetchone(),
                    db.execute("SELECT evidence FROM account_access ORDER BY operation").fetchall(),
                    db.execute("SELECT count(*) FROM execution_events").fetchone())
        before = snapshot()
        try:
            replay()
        except ValueError as error:
            assert expected_hold and expected_hold in str(error) and "Keep held" in str(error)
            assert snapshot()==before and before[0]==(True,False)
        else:
            assert not expected_hold and snapshot()[0]==(False,True)
            assert snapshot()[1][0][0]["status"]=="revoked"
        after = snapshot()
        try:
            replay()
        except ValueError:
            assert snapshot()==after and after[2]==(0,)
        else:
            raise AssertionError("Recovery repeated an already applied or unverified handoff")
        from polysia import account_access
        from polysia.errors import WorkspaceError
        from tests.account_peer import Peer
        try:
            account_access.directory(Peer(),db)
        except WorkspaceError:
            return
        raise AssertionError("Restored private authority")


def split_recovery(envelope):
    """Finish an unsettled child on the independent clone, then replay in reverse order."""
    from polysia import execution_recovery, read_recovery
    from tests.test_execution_recovery import receipt_variants
    record, reply = envelope["record"], envelope["late"]
    target = clone_target().lifetime
    ledger = next(data for field, data, _ in receipt_variants(record["execution"], reply)
                  if field == "pending split")
    record = dict(record, execution=ledger)
    digest = read_recovery.fingerprint(record)

    def owner(lifetime, checksum):
        return (lifetime, checksum) == (target, digest)

    def authorized(lifetime, checksum, wallet, key):
        return owner(lifetime, checksum) and (wallet, key) == (reply["wallet"], reply["identity"])

    read_recovery.recover(record, target, digest, owner)
    first = dict(reply["fills"][0], size="1", fee="0.005")
    parts = [first, dict(first, trade="part:2")]
    for pair in (parts, parts[::-1]):
        value = execution_recovery.late(target, digest, dict(reply, fills=pair), authorized)
        assert value["status"] == "closed" and Decimal(value["committed"]) == Decimal("1.01")
        assert Decimal(value["remaining"]) == Decimal("1.99")
    rows = read_recovery.seal()["execution"]["events"]
    kinds = [row["evidence"]["kind"] for row in rows]
    return kinds.count("dispatch") == 1 and kinds.count("fill") == kinds.count("settled") == 2


def restrictions(envelope):
    from copy import deepcopy
    from polysia import read_limits as limits, read_recovery
    record, digest = envelope["record"], envelope["digest"]
    state = clone_target()
    target = state.lifetime
    assert target != record["source"] and state.held
    before = held_snapshot()
    second = bool(record["traffic"].get("lineage"))
    assert [a["generation"] for a in before[0]["accounts"]] == ([4] if second else [2])

    def owner(lifetime, checksum):
        return lifetime == target and checksum == digest

    def rejected(evidence, actor=lambda *_: True, checksum=None, reason=None, prefix=None):
        from contextlib import nullcontext
        from unittest.mock import patch
        try:
            with patch("polysia.execution_recovery.ledger", return_value=prefix) if prefix else nullcontext():
                read_recovery.recover(evidence, target, checksum or read_recovery.fingerprint(evidence), actor)
        except ValueError as exc:
            assert reason is None or reason in str(exc), str(exc)
        else:
            raise AssertionError("Inconsistent history survived handoff.")
        assert limits.admit("stale", "data", False) is limits.Refusal.RESTORE
        assert held_snapshot() == before

    rejected(None, owner, digest)
    rejected(dict(record, caps={"budget":8}), owner, digest)
    rejected(record, lambda *_:False)
    permissions = iter((True, False))
    rejected(record, lambda *_: next(permissions))
    rejected(dict(record, sealed=record["traffic"]["last"] - 1))
    rejected(dict(record, source=str(uuid4())))
    rejected(dict(record, traffic=dict(record["traffic"], lineage=[str(uuid4())])))
    forged = deepcopy(record)
    expired = next(row for _, row in forged["access"] if row["status"] == "expired")
    expired["expires"] = "2099-01-01T00:00:00+00:00"
    rejected(forged)
    forged = deepcopy(record)
    forged["execution"]["accounts"][0]["policy"]["maximum"] = "4.00"
    rejected(forged)
    if not second:
        rejected(dict(record, changes=[]))
        assert sorted(row["evidence"]["status"] for row in before[1]) == ["readable", "readable", "rejected"]
    for field in ("control", "dispatch", "native", "receipt", "approval", "closed", "withheld", "uncertain"):
        changed = deepcopy(record)
        ledger = changed["execution"]
        claim = next(row for row in ledger["intents"] if row["id"] == envelope["late"]["identity"])
        if field in ("control", "dispatch", "native"):
            ledger["events"].remove(next(row for row in ledger["events"] if row["evidence"]["kind"] == field))
        elif field == "receipt":
            next(row for row in ledger["events"] if row["evidence"]["kind"] == "native")["evidence"]["result"]["fills"][0]["price"] = "0.91"
        elif field == "approval":
            claim["approved"]["terms"]["name"] = "Unreviewed"
        else:
            claim.update(status=field, reserve="0")
        rejected(changed)
    for _, changed in contradictions(record["execution"]):
        rejected(dict(record, execution=changed))
    if not second:
        from tests.test_execution_recovery import authority_variants, receipt_variants
        reply = envelope["late"]
        _, settled, _ = next(receipt_variants(record["execution"], reply))
        for field, changed, reason in (*receipt_variants(record["execution"], reply),
                                       *authority_variants(settled, reply)):
            # The original backup precedes dispatch. Valid neighbors reach the last
            # ownership check, then roll back so all cases use the identical prefix.
            permissions = iter((True, False))
            # For a changed provision, supply the matching earlier policy and
            # journal prefix to isolate admission from the separate prefix gate.
            prefix = None
            if changed["events"][0] != before[0]["events"][0]:
                prefix = deepcopy(before[0])
                prefix["events"][0] = changed["events"][0]
                prefix["accounts"][0]["policy"] = dict(changed["accounts"][0]["policy"],
                    maximum=prefix["accounts"][0]["policy"]["maximum"])
            rejected(dict(record, execution=changed), lambda *_: next(permissions),
                     reason=reason or "ownership changed", prefix=prefix)
    read_recovery.recover(record, target, digest, owner)
    for _ in range(2):
        limits.finish("late", 200)
    restored = clone_target()
    assert not restored.held and restored.requested.budget == 6 and restored.revision == 2
    if second:
        assert restored.protected_spent == 1 and limits.admit("cooldown", "book", True) > 0
        assert next(row for row in restored.routes if row.route=="data").total_outcomes == 2
    else:
        assert restored.spent == 5 and restored.routes[0].successes == 1
        assert limits.admit("remaining", "data", False) == 0
        limits.finish("remaining", 200)
        assert limits.admit("too-much", "data", False) > 0
    verify_held(record, target, 4 if second else 3)
    if second:
        verify_late(envelope, target, terminal=True)
        sealed = checked_seal()
        assert next(row for row in sealed["execution"]["intents"] if row["status"] == "closed")["reserve"] == "0.000000"
    return True


def verify_held(record, target, generation):
    from polysia import account_access as access, execution, execution_recovery
    from polysia.errors import WorkspaceError
    from tests.account_peer import Peer

    with connect() as db:
        ledger = execution_recovery.ledger(db)
        assert ledger["events"] == record["execution"]["events"]
        assert ledger["intents"] == record["execution"]["intents"]
        entries, fills = execution.usage(db, ledger["accounts"][0]["wallet"])
        assert len(entries) == 1 and execution.commitment(entries[0][0], entries[0][3], fills) == Decimal("2.020000")
        assert entries[0][2:4] == (("uncertain", Decimal("2.02")) if generation == 3 else ("partial", Decimal("1.01")))
        assert [i["reserve"] for i in ledger["intents"] if i["status"] == "withheld"] == ["0.000000"]
        assert db.execute("""SELECT revision,paused,stopped,generation,policy->>'maximum'
                             FROM execution_accounts""").fetchall() == [(4,True,True,generation,"3.00")]
        current = [value for value, in db.execute("SELECT evidence FROM account_access")]
        assert sorted(value["status"] for value in current) == ["expired", "rejected", "revoked"]
        assert next(value for value in current if value["status"] == "revoked")["paused"]
        assert ledger["accounts"][0]["lifetime"] != target
        try:
            access.directory(Peer(), db)
        except WorkspaceError:
            return
    raise AssertionError("Public recovery restored private access.")


def verify_late(envelope, target, *, terminal):
    from polysia import execution_recovery, execution
    digest, late = envelope["digest"], envelope["late"]
    if not terminal:
        late = dict(late, terminal=False, fills=[dict(f, state="matched", balance_verified=False) for f in late["fills"]])

    def reconcile(lifetime,checksum,wallet,identity):
        return (lifetime,checksum,wallet,identity)==(target,digest,late["wallet"],late["identity"])

    try:
        execution_recovery.late(target,digest,late,lambda *_:False)
    except execution.Withheld:
        pass
    else:
        raise AssertionError("No reconciliation grant.")
    if not terminal:
        # A lost first reply cannot release a cent against contradictory venue evidence.
        complete = envelope["late"]
        fill, = complete["fills"]
        empty = dict(complete, fills=[], cumulative="0")
        for bad in (empty, dict(complete, cumulative="1", fills=[dict(fill, size="1")]),
                    dict(complete, fills=[dict(fill, price="0.49")]),
                    dict(complete, fills=[dict(fill, trade="other")]),
                    dict(complete, fills=[dict(fill, fee="0.001000")])):
            try:
                execution_recovery.late(target, digest, bad, reconcile)
            except execution.Withheld as error:
                assert "native" in str(error)
            else:
                raise AssertionError("A contradictory report released capacity.")
            with connect() as db:
                status, reserve = db.execute("SELECT status,reserve FROM execution_intents WHERE id=%s",
                                             (late["identity"],)).fetchone()
                assert status == "disputed" and reserve == Decimal("2.020000")
                assert not execution.postings(db, late["wallet"], late["identity"])
                hold = execution.conflict(db, late["identity"])
                assert hold["requires_resolution"] and hold["reported"] == execution.Readback.model_validate(bad).model_dump()
            pending = dict(empty, terminal=False)
            try:
                execution_recovery.late(target, digest, pending, reconcile)
            except execution.Withheld as error:
                assert "resolution" in str(error)
            else:
                raise AssertionError("Missing original dispute reference.")
            waiting = execution_recovery.late(target, digest, dict(pending, resolves=hold["reference"]), reconcile)
            assert waiting["status"] == "uncertain" and Decimal(waiting["matched"]) == 0
            assert Decimal(waiting["reserved"]) == Decimal(waiting["committed"]) == Decimal("2.020000")
            assert Decimal(waiting["remaining"]) == Decimal("0.980000")
        try:
            execution_recovery.late(target, digest, dict(late, complete=False), reconcile)
        except execution.Withheld as error:
            assert "incomplete" in str(error)
        else:
            raise AssertionError("Incomplete coverage released capacity.")
    for _ in range(2):
        result = execution_recovery.late(target,digest,late,reconcile)
        if terminal:
            assert result["status"]=="closed" and Decimal(result["reserved"])==0
            assert Decimal(result["committed"])==Decimal("1.01") and Decimal(result["remaining"])==Decimal("1.99")
        else:
            assert result["status"]=="partial" and Decimal(result["reserved"])==Decimal("1.01")
            assert Decimal(result["committed"])==Decimal("2.02") and Decimal(result["remaining"])==Decimal("0.98")
    with connect() as db:
        kinds = [r[0] for r in db.execute("SELECT evidence->>'kind' FROM execution_events")]
        assert kinds.count("dispatch") == kinds.count("fill") == 1
        assert kinds.count("settled") == int(terminal) and kinds.count("order") == 2 + int(terminal)
        assert kinds.count("conflict") == kinds.count("resolution") == 6


def reseal(envelope):
    from polysia import read_limits as limits, read_recovery
    state = clone_target()
    assert not state.held
    verify_held(envelope["record"], state.lifetime, 3)
    verify_late(envelope, state.lifetime, terminal=False)
    assert limits.admit("cool", "book", True) == 0
    limits.finish("cool", 429, 300_000)
    record = read_recovery.seal()
    return dict(record=record, digest=read_recovery.fingerprint(record), late=envelope["late"])
