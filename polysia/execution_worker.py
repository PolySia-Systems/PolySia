"""One supervised immediate-order queue. Default execution cannot leave loopback."""
from contextlib import contextmanager
import os
import socket
import subprocess
import sys
from time import monotonic
from threading import Thread
from uuid import uuid4

from polysia import execution, execution_host as host
from polysia.foundation import connect, installed_release, live_profile, order_capability


def require_transport():
    if live_profile():
        with connect() as db:
            execution.require(order_capability(db),"Live binding changed. Verify the installation and current release.")
    else:
        execution.require({name for _,name in socket.if_nameindex()}=={"lo"},
                          "Only an isolated rehearsal can run in Shadow")


def native_node(grant,secret,quotes,*,future=False):
    """Reuse the admitted signer's client across the exact reviewed instruments."""
    require_transport()
    from nautilus_trader.adapters import polymarket as p
    from nautilus_trader.live import LiveNode
    from nautilus_trader.common import Environment
    from nautilus_trader.model import InstrumentId, TraderId

    instruments = {q.asset: InstrumentId.from_str(q.condition+"-"+q.asset+".POLYMARKET") for q in quotes}
    execution.require((not quotes if future else bool(quotes))
                      and len(instruments) == len(quotes) <= execution.access.SCOPE_LIMIT
                      and all(q.protocol == "v2" and execution.condition_key(q.condition)
                              and execution.token_id(q.asset) for q in quotes), "Check authorized outcomes")
    scope = p.PolymarketInstrumentProviderConfig(load_ids=list(instruments.values()))
    keys = grant.credentials
    cfg = p.PolymarketExecutionClientConfig(
        instrument_config=scope, private_key=secret,api_key=keys.key,api_secret=keys.secret,passphrase=keys.passphrase,
        funder=grant.wallet,signature_type=p.PolymarketSignatureType.Poly1271,
        signer_type=p.PolymarketSignerType.Owner,max_retries=0,heartbeat_enabled=False,http_timeout_secs=3)
    data = p.PolymarketDataClientConfig(
        instrument_config=scope, auto_load_missing_instruments=future,
        resolve_poll_enabled=False, subscribe_new_markets=False, update_instruments_interval_mins=None, http_timeout_secs=3)
    builder = LiveNode.builder("PolySia",TraderId("POLYSIA-001"),Environment.LIVE)
    builder = builder.add_data_client("POLYMARKET",p.PolymarketDataClientFactory(),data)
    # The host allows ten seconds for the whole worker. Bound the native drain
    # and disconnect inside one shared child deadline, then recover durable acks.
    builder = builder.with_delay_post_stop_secs(2).with_timeout_connection_secs(4)
    builder = builder.with_timeout_disconnection_secs(2).with_reconciliation(False)
    node = builder.add_exec_client("POLYMARKET",p.PolymarketExecutionClientFactory(),cfg).build()
    return node, instruments


def supervise(root, stopping):
    import fcntl
    require_transport()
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
            sessions(clock, str(uuid4()), release["source_revision"], stopping)


def sessions(clock, writer, revision, stopping):
    """Accept only the local protected operation from the verified launcher channel."""
    children = set()
    with socket.socket(socket.AF_UNIX) as server:
        server.bind(host.control_address(writer))
        server.listen(4)
        server.settimeout(.1)
        # A visible heartbeat promises that a console can already connect.
        clock.write(writer+"\n"+revision)
        clock.flush()
        try:
            while not stopping.is_set():
                os.utime(clock.fileno())
                children = {proc for proc in children if proc.poll() is None}
                try:
                    channel,_ = server.accept()
                except TimeoutError:
                    continue
                with channel:
                    if stopping.is_set() or len(children)>=8:
                        continue
                    fd = channel.fileno()
                    children.add(subprocess.Popen(
                        [sys.executable,"-m","polysia.execution_worker",writer,str(fd)],pass_fds=(fd,),
                        stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL))
        finally:
            # Revoke the writer before waiting for any receipt. The supervisor
            # lock remains held until every child has exited.
            clock.close()
            drain(children)


def drain(children):
    deadline = monotonic() + 6
    for proc in children:
        try:
            proc.wait(max(0, deadline - monotonic()))
        except subprocess.TimeoutExpired:
            proc.kill()
    for proc in children:
        proc.wait()


@contextmanager
def supervision(stopping):
    """A missing or ineligible order worker must not block read-only use or Shadow."""
    def supervise_orders():
        try:
            supervise(host.WRITER,stopping)
        except (ImportError,RuntimeError,ValueError,OSError):
            print("Order worker held. Check network isolation, ownership and the locked image.",flush=True)

    worker = Thread(target=supervise_orders,daemon=True)
    if host.installed() and (live_profile() or {name for _,name in socket.if_nameindex()}=={"lo"}):
        worker.start()
    try:
        yield
    finally:
        stopping.set()
        if worker.is_alive():
            worker.join(timeout=7)


if __name__=="__main__":
    from polysia.execution_session import serve
    require_transport()
    with socket.socket(fileno=int(sys.argv[2])) as console:
        serve(console,sys.argv[1],native_node)
