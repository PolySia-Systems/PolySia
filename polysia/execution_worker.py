"""One supervised immediate-order queue. This qualification transport cannot leave loopback."""
import base64
from contextlib import contextmanager
import os
import secrets
import socket
import subprocess
import sys
from threading import Event, Thread, Timer
import time
from types import SimpleNamespace
from uuid import UUID, uuid4

import psycopg

from polysia import execution, execution_orders as orders, execution_host as host
from polysia.errors import WorkspaceError
from polysia.foundation import connect, installed_release, validate_mode


def require_disconnected():
    validate_mode()
    execution.require({name for _,name in socket.if_nameindex()}=={"lo"},
                      "Native rehearsal requires a disconnected network namespace")


def local_node(approval, port):
    """Build the same native session for each instruction. Never load a provider credential."""
    require_disconnected()
    from nautilus_trader.adapters import polymarket as p
    from nautilus_trader.live import LiveNode
    from nautilus_trader.common import Environment
    from nautilus_trader.model import InstrumentId, TraderId

    execution.require(type(port) is int and 1024<=port<=65535, "Invalid local receiver")
    url = "http://127.0.0.1:"+str(port)
    intent = approval["order"]
    routes = dict(base_url_http=url, base_url_data_api=url, base_url_gamma=url,
                  base_url_ws=url.replace("http","ws"), http_timeout_secs=1)
    cfg = p.PolymarketExecutionClientConfig(
        private_key=secrets.token_hex(32), api_key=str(uuid4()),
        api_secret=base64.urlsafe_b64encode(secrets.token_bytes(32)).decode(), passphrase=secrets.token_hex(12),
        funder=approval["wallet"], signature_type=p.PolymarketSignatureType.Poly1271,
        signer_type=p.PolymarketSignerType.Owner, max_retries=0, heartbeat_enabled=False, **routes)
    instrument = InstrumentId.from_str(intent["condition"]+"-"+intent["asset"]+".POLYMARKET")
    data = p.PolymarketDataClientConfig(
        instrument_config=p.PolymarketInstrumentProviderConfig(load_ids=[instrument]),
        resolve_poll_enabled=False, subscribe_new_markets=False, update_instruments_interval_mins=None, **routes)
    builder = LiveNode.builder("PolySia",TraderId("POLYSIA-001"),Environment.LIVE)
    builder = builder.add_data_client("POLYMARKET",p.PolymarketDataClientFactory(),data)
    builder = builder.with_delay_post_stop_secs(0).with_timeout_connection_secs(4)
    builder = builder.with_timeout_disconnection_secs(1).with_reconciliation(False)
    node = builder.add_exec_client("POLYMARKET",p.PolymarketExecutionClientFactory(),cfg).build()
    return node, instrument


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


def supervise(root, launch, stopping, *, refresh=None):
    import fcntl
    require_disconnected()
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


def launch(identity):
    subprocess.run([sys.executable,"-m","polysia.execution_worker",identity],timeout=30,
                   stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,check=True)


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
            reply = execution.ProviderReadback.model_validate(host.read(identity,".report"))
            native = orders.NativeLink.model_validate(captured if native_client else host.read(identity,".native"))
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
            candidates = {execution.copy_identity(subject,grant,k,s):(k,s)
                for k,s in observed.signals.items() if k in grant.strategies and (s.side=="TICK" or s.complete)
                and (not paused or s.side!="BUY") and grant.activation_ms<s.source_ms<=s.received_ms}
            if not candidates:
                continue
            with connect() as db:
                keys = [prefix+i for i in candidates for prefix in ("approved:","skip:","refused:")]
                for reference, in db.execute("""SELECT reference FROM execution_events
                        WHERE wallet=%s AND reference=ANY(%s)""",(wallet,keys)):
                    candidates.pop(reference.partition(":")[2],None)
            for draft,signal in sorted(candidates.values(),key=lambda item:(item[1].source_ms,item[0])):
                try:
                    orders.follow(peer,draft,signal)
                except (ValueError,WorkspaceError,psycopg.Error):
                    continue
        except (ValueError,WorkspaceError,psycopg.Error):
            continue
    return targets[-1][0] if len(targets)==16 else ""


@contextmanager
def supervision():
    """Attach the disconnected queue to the existing supervisor without delaying public polling."""
    if not host.installed():
        yield
        return
    stopping = Event()

    def supervise_orders():
        cursor = None
        wallet = ""
        def refresh():
            nonlocal cursor,wallet
            cursor = readback(cursor)
            wallet = monitor(wallet)
        try:
            supervise(host.WRITER,launch,stopping,refresh=refresh)
        except (ImportError,RuntimeError,ValueError,OSError):
            print("Order worker unavailable. Check network isolation, ownership and the locked image.",flush=True)

    worker = Thread(target=supervise_orders,daemon=True)
    worker.start()
    try:
        yield
    finally:
        stopping.set()
        worker.join(timeout=2)


def dispatch(identity):
    require_disconnected()
    execution.require(host.installed() and execution.canonical_id(identity), "Unbound instruction")
    with connect() as db:
        row = db.execute("""SELECT approved FROM execution_intents WHERE id=%s AND status='reserved'
                            AND approved->>'writer'=%s""",(identity,host.writer_session(host.WRITER))).fetchone()
        execution.require(row, "No reservation in this writer lifetime")
    approval, = row
    subject = execution.access.Subject.model_validate(approval["subject"])
    peer = host.Host().receiver(subject,original_grant=approval["grant_revision"])
    if expire_unsent(peer,peer.subject,identity,approval):
        return
    execution.require(subject==peer.subject,"Connection changed before dispatch")
    node,instrument = local_node(approval,18434)
    return orders.deliver(peer,identity,lambda order,gate:invoke(node,instrument,order,gate))


def expire_unsent(peer,subject,identity,approval):
    """A missing feed must not leave a proven unsent claim in a hot retry loop."""
    deadline = min(approval["mandate_expires_ms"],execution.dispatch_deadline(approval["venue"]))
    if time.time_ns()//1_000_000 < deadline:
        return False
    with connect() as db:
        state, owner, grant = execution.immediate_state(db,peer,subject)
        execution.verified_reservation(db,peer,subject,identity,approval,authorization=(owner,grant))
        execution.require(grant.reference==approval["mandate"] and grant.expires_ms==approval["mandate_expires_ms"]
            and state[3]==approval["generation"]==grant.generation and owner.operation==approval["grant_revision"]
            and time.time_ns()//1_000_000 >= deadline, "Not a provably expired local reservation")
        execution.withhold_unsent(db,subject,identity,"Unsent order expired before dispatch")
    return True


if __name__=="__main__":
    dispatch(sys.argv[1])
