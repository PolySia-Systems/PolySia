"""Only tests retain the previous disconnected data builder and queue workloads."""
import json
import os
import time
import subprocess
from threading import Event,Thread,Timer
import base64
import secrets
from types import SimpleNamespace
from uuid import UUID,uuid4
import psycopg
from polysia import execution, execution_host as host, execution_orders as orders
from polysia.errors import WorkspaceError
from polysia.foundation import connect, installed_release
from tests.native_receiver import isolated

def fixture(key,suffix):
    from tests.installed_orders import ROOT
    try:
        return json.loads((ROOT/(key+suffix)).read_text())
    except OSError as exc:
        raise ValueError("Missing test observation") from exc


def plug(case,root):
    from unittest.mock import patch
    from tests import installed_orders
    case.enterContext(patch.object(installed_orders,"ROOT",root))
    def read(key,section):
        result = fixture(key,"."+section)
        result.pop("transport",None)
        return result
    case.enterContext(patch.object(host,"read",read))
    for method,suffix in (("native_receipt",".native"),("readback",".report")):
        case.enterContext(patch.object(host.Receiver,method,
            lambda self,subject,identity,s=suffix:fixture(identity,s),create=True))


def supervise(root, launch, stopping, *, refresh=None):
    import fcntl
    isolated()
    with (root/"supervisor").open("a") as leader:
        fcntl.flock(leader,fcntl.LOCK_EX | fcntl.LOCK_NB)
        from nautilus_trader.adapters import polymarket
        from polysia.shadow_match import ImmediateOrders
        release = installed_release()
        execution.require(polymarket.PolymarketExecutionClientFactory and ImmediateOrders
                          and release["source_revision"] and all(release["packages"].values()),
                          "Native writer unavailable")
        with (root/"heartbeat").open("w") as clock:
            fcntl.flock(clock,fcntl.LOCK_EX | fcntl.LOCK_NB)
            writer = str(uuid4())
            clock.write(writer+"\n"+release["source_revision"])
            clock.flush()
            run_queue(clock,writer,launch,stopping,refresh)


def run_queue(clock,writer,launch,stopping,refresh):
    done = Event()
    ready = Event()
    def observe():
        # A slow native process must not suspend corrections or other wallets'
        # monitoring. Only the main loop below can launch an order.
        try:
            while not done.is_set() and not stopping.is_set():
                try:
                    refresh()
                    ready.set()
                except psycopg.Error:
                    ready.clear()
                done.wait(.5)
        finally:
            done.set()
    def beat():
        while not done.wait(1):
            if ready.is_set():
                os.utime(clock.fileno())
    observer = Thread(target=observe,daemon=True) if refresh else None
    if observer:
        observer.start()
    else:
        ready.set()
    pulse = Thread(target=beat,daemon=True)
    pulse.start()
    after = 0
    try:
        while not stopping.is_set() and not done.is_set():
            if not ready.wait(.5):
                continue
            try:
                page = orders.pending_window(writer=writer,after=after)
                for after,identity in page:
                    if stopping.is_set() or done.is_set():
                        return
                    if not ready.is_set():
                        break
                    try:
                        launch(identity)
                    except (subprocess.SubprocessError, OSError, ValueError, WorkspaceError):
                        # A lost reply leaves the prior dispatch uncertain and outside the queue.
                        continue
                if len(page) < 16:
                    after = 0
            except psycopg.Error:
                # A workspace hold or lost database never licenses work from a previous scan.
                after = 0
            stopping.wait(.5)
    finally:
        done.set()
        pulse.join()
        if observer:
            observer.join()


def readback(after=None):
    """Scan bounded pages, including corrections to earlier settlements. Never requeue a send."""
    with connect() as db:
        rows = db.execute("""SELECT i.id::text,i.approved,d.evidence->'native_client',n.evidence-'kind'
            FROM execution_intents i
            JOIN execution_accounts a USING(wallet)
            JOIN execution_events d ON d.wallet=i.wallet AND d.intent=i.id AND d.reference='dispatch:'||i.id::text
            LEFT JOIN execution_events n ON n.wallet=i.wallet AND n.intent=i.id AND n.reference='native:'||i.id::text
            JOIN account_access c ON (c.wallet,c.lifetime,c.actor)=(a.wallet,a.lifetime,a.owner_ref)
              AND NOT c.archived AND c.operation::text=i.approved->>'grant_revision'
              AND c.evidence->>'session'=i.approved#>>'{subject,session}'
              AND c.evidence->>'status'='readable' AND c.evidence->>'paused'='false'
            WHERE i.status IN ('uncertain','partial','settling','disputed','closed')
              AND a.owner_ref=%s AND i.approved->>'environment'='provider'
              AND (%s::uuid IS NULL OR i.id>%s::uuid)
            ORDER BY i.id LIMIT 16""",(host.Host.actor,after,after)).fetchall()
    # Inspect *both* independent observations, even after settlement. Check the
    # resulting references in one read before acquiring any wallet locks.
    pending = {}
    for identity,approval,native_client,captured in rows:
        try:
            recorded = execution.access.Subject.model_validate(approval["subject"])
            reply = execution.ProviderReadback.model_validate(fixture(identity,".report"))
            native = orders.NativeLink.model_validate(captured if native_client else fixture(identity,".native"))
            proof = execution.instance_stamp(recorded.lifetime,"readback",identity,
                                             [reply.model_dump(),native.model_dump()])
            operation = str(UUID(proof[:32],version=4))
            pending[identity] = recorded,approval["grant_revision"],operation,native,reply
        except (ValueError,WorkspaceError):
            continue
    if pending:
        with connect() as db:
            for identity,wallet,reference in db.execute("""SELECT intent::text,wallet,reference
                    FROM execution_events WHERE wallet=ANY(%s) AND reference=ANY(%s)""",
                    ([r.wallet for r,*_ in pending.values()],
                     ["reconcile:"+row[2] for row in pending.values()])):
                row = pending.get(identity)
                if row and row[0].wallet==wallet and reference=="reconcile:"+row[2]:
                    del pending[identity]
    for identity,(recorded,original,operation,native,reply) in pending.items():
        try:
            peer = host.Host().receiver(recorded,original_grant=original)
            subject = peer.subject
            orders.recover(peer, orders.ReconcileOrder(subject=subject,mandate=peer.grant.reference,
                           intent=identity,action="reconcile",operation=operation),evidence=(native,reply))
        except (ValueError,WorkspaceError):
            continue
    return rows[-1][0] if len(rows)==16 else None


def monitor(after=""):
    """Read only active grants for this writer. Never infer consent from a heartbeat."""
    writer = host.writer_session(host.WRITER)
    if not writer:
        return ""
    with connect() as db:
        targets = db.execute("""SELECT e.wallet,e.lifetime::text,a.evidence,e.policy,e.paused
            FROM execution_accounts e JOIN account_access a
              ON (a.wallet,a.lifetime,a.actor)=(e.wallet,e.lifetime,e.owner_ref)
            WHERE e.owner_ref=%s AND e.wallet>%s AND NOT e.stopped
              AND (NOT e.paused OR e.policy->'actions' ? 'reduce')
              AND e.policy->>'monitor'=%s AND e.policy->>'environment'='provider'
              AND e.policy->>'session'=a.evidence->>'session' AND NOT a.archived
              AND a.evidence->>'status'='readable' AND a.evidence->>'paused'='false'
            ORDER BY e.wallet LIMIT 16""",(host.Host.actor,after,writer)).fetchall()
    for wallet,lifetime,evidence,policy,paused in targets:
        try:
            row = execution.access.Access.model_validate(evidence)
            grant = execution.ImmediateMandate.model_validate(policy)
            if grant.expires_ms<=time.time_ns()//1_000_000:
                continue
            subject = execution.access.Subject(wallet=wallet,lifetime=lifetime,session=row.session,
                                               revision=row.revision)
            peer = host.Receiver(row,subject,grant)
            observed = peer.observe()
            from polysia.execution_session import decide
            decide(peer,observed,paused)
        except (ValueError,WorkspaceError,psycopg.Error):
            continue
    return targets[-1][0] if len(targets)==16 else ""


def local_node(approval, port, *, additional=(), lifecycle=False):
    """Use production node decisions. Only the test can replace transport constructors."""
    if lifecycle:
        from tests.owner_lifecycle import KEYS, WALLET, SYNTHETIC
        assert approval["wallet"]==WALLET and not approval.get("live")
        keys,secret = KEYS,SYNTHETIC
    else:
        keys = SimpleNamespace(key=str(uuid4()), secret=base64.urlsafe_b64encode(secrets.token_bytes(32)).decode(),
                               passphrase=secrets.token_hex(12))
        secret = secrets.token_hex(32)
    grant = SimpleNamespace(wallet=approval["wallet"], credentials=keys)
    quotes = [SimpleNamespace(**approval["order"]), *additional]
    node, instruments = routed_node(port, grant, secret, quotes)
    return node, instruments[quotes[0].asset]


def routed_node(port, grant, secret, quotes, *, future=False):
    from unittest.mock import patch
    from nautilus_trader.adapters import polymarket as p
    from polysia import execution_worker

    isolated()
    execution.require(type(port) is int and 1024 <= port <= 65535, "Invalid local receiver")
    url = "http://127.0.0.1:" + str(port)
    routes = dict(base_url_http=url, base_url_data_api=url, base_url_gamma=url,
                  base_url_ws=url.replace("http", "ws"))
    expected = [f"{q.condition}-{q.asset}.POLYMARKET" for q in quotes]
    observed = []
    provider = p.PolymarketInstrumentProviderConfig
    def scope(*, load_ids):
        assert [str(i) for i in load_ids] == expected
        return provider(load_ids=load_ids)

    def routed(constructor):
        def local(**options):
            config = constructor(**options, **routes)
            observed.append(options["instrument_config"])
            return config
        return local

    with (patch.object(p, "PolymarketInstrumentProviderConfig", scope),
          patch.object(p, "PolymarketDataClientConfig", routed(p.PolymarketDataClientConfig)),
          patch.object(p, "PolymarketExecutionClientConfig", routed(p.PolymarketExecutionClientConfig))):
        node, instruments = execution_worker.native_node(grant, secret, quotes, future=future)
    assert len(observed) == 2 and observed[0] is observed[1] and observed[0] is not None
    assert [str(i) for i in instruments.values()] == expected
    return node, instruments


def invoke(node, instrument, order, gate, *, strategy=None):
    from polysia.shadow_match import ImmediateOrders
    node.add_strategy((strategy or ImmediateOrders)(SimpleNamespace(id=instrument),[order],gate))
    stop = Timer(5,node.handle().stop)
    stop.start()
    try:
        node.run()
    except RuntimeError as error:
        if "Submission recovery incomplete" not in str(error):
            raise
        return True
    finally:
        stop.cancel()
    return False
