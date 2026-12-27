"""Run one native exchange attempt in a child with no external interfaces.

The HTTP and WebSocket peers are local, synthetic and unrecorded. Only order dimensions,
request counts and the prior committed dispatch state are returned to the parent.
"""
import base64
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import secrets
import socket
import sys
from threading import Event, Thread, Timer
from uuid import uuid4

from tests.qa_database import database_enabled

CONDITION = "0x" + "1"*64


def isolated():
    if not database_enabled("POLYSIA_TEST_DATABASE") or {name for _,name in socket.if_nameindex()} != {"lo"}:
        raise RuntimeError("Only a network-disabled disposable QA container may run this receiver.")


class Venue(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        path = self.path.partition("?")[0]
        if self.headers.get("Upgrade","").lower() == "websocket":
            key = self.headers["Sec-WebSocket-Key"]+"258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
            self.protocol_version = "HTTP/1.1"
            self.send_response(101)
            self.send_header("Connection","Upgrade")
            self.send_header("Upgrade","websocket")
            self.send_header("Sec-WebSocket-Accept",base64.b64encode(hashlib.sha1(key.encode()).digest()).decode())
            self.end_headers()
            self.server.closed.wait(15)
            return
        if path == "/markets/keyset":
            market = dict(id="510",conditionId=CONDITION,version="v2",clobTokenIds='["1","2"]',
                          positionIds=["8090","8091"],outcomes='["Yes","No"]',active=True,closed=False,
                          acceptingOrders=True,question="Synthetic?",startDate="2026-01-01T00:00:00Z",
                          endDate="2035-01-01T00:00:00Z",orderPriceMinTickSize=0.01,orderMinSize=1,
                          feesEnabled=True,feeSchedule=dict(exponent=1,rate=0.02 if self.server.response=="fee" else 0.01,
                                                            takerOnly=True,rebateRate=0),
                          negRisk=False,enableOrderBook=True)
            data = dict(markets=[market],next_cursor=None)
        elif path == "/version":
            data = {"version":2}
        elif path == "/v2/positions":
            data = {"data":[],"pagination":{"hasMore":False,"nextCursor":None}}
        elif path == "/balance-allowance":
            data = {"balance":"12000000","allowances":{}}
        elif path in ("/data/orders","/data/trades"):
            data = dict(data=[],count=0,limit=100,next_cursor="LTE=")
        elif path.startswith("/data/order/"):
            self.server.readbacks += 1
            self.send_error(503)
            return
        else:
            data = []
        encoded = json.dumps(data).encode()
        self.send_response(200)
        self.send_header("Content-Type","application/json")
        self.send_header("Content-Length",str(len(encoded)))
        self.end_headers()
        self.wfile.write(encoded)

    def do_POST(self):
        from polysia.foundation import connect
        server = self.server
        server.attempts.append(None)
        if self.path != "/order":
            self.send_error(403)
            return
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        order = body["order"]
        with connect() as db:
            status, reserve = db.execute("SELECT status,reserve FROM execution_intents WHERE id=%s",
                                         (server.identity,)).fetchone()
        server.attempts[-1] = dict(status=status, reserve=str(reserve), tif=body["orderType"],
            maker=order["makerAmount"], taker=order["takerAmount"], token=order["tokenId"], side=order["side"],
            wallet=order["maker"].lower(), signature=order["signatureType"])
        if server.response in ("accept","cut"):
            from tests.installed_orders import accept
            answer = accept(server.identity, server.attempts[-1], server.response)
            if server.response == "accept":
                encoded = json.dumps(answer).encode()
                self.send_response(200)
                self.send_header("Content-Type","application/json")
                self.send_header("Content-Length",str(len(encoded)))
                self.end_headers()
                self.wfile.write(encoded)
                return
        if server.response in ("lost","cut"):
            self.connection.shutdown(socket.SHUT_RDWR)
        else:
            self.send_error(int(server.response))


def run(identity, response, path):
    isolated()
    from nautilus_trader.adapters import polymarket as p
    from nautilus_trader.live import LiveNode
    from nautilus_trader.common import Environment
    from nautilus_trader.model import InstrumentId, TraderId
    from polysia import execution
    from polysia.foundation import connect
    from polysia.shadow_match import ImmediateOrders
    from types import SimpleNamespace

    with connect() as db:
        approval, = db.execute("SELECT approved FROM execution_intents WHERE id=%s", (identity,)).fetchone()
    with ThreadingHTTPServer(("127.0.0.1",0), Venue) as peer:
        peer.identity, peer.response = identity, response
        peer.attempts, peer.closed, peer.readbacks = [], Event(), 0
        Thread(target=peer.serve_forever,daemon=True).start()
        url = "http://127.0.0.1:"+str(peer.server_port)
        routes = dict(base_url_http=url, base_url_data_api=url, base_url_gamma=url,
                      base_url_ws=url.replace("http","ws"), http_timeout_secs=1)
        cfg = p.PolymarketExecutionClientConfig(
            private_key=secrets.token_hex(32), api_key=str(uuid4()),
            api_secret=base64.urlsafe_b64encode(secrets.token_bytes(32)).decode(), passphrase=secrets.token_hex(12),
            funder=approval["wallet"], signature_type=p.PolymarketSignatureType.Poly1271,
            signer_type=p.PolymarketSignerType.Owner, max_retries=0, heartbeat_enabled=False, **routes)
        instrument = InstrumentId.from_str(CONDITION+"-8090.POLYMARKET")
        data = p.PolymarketDataClientConfig(
            instrument_config=p.PolymarketInstrumentProviderConfig(load_ids=[instrument]),
            resolve_poll_enabled=False, subscribe_new_markets=False, update_instruments_interval_mins=None, **routes)
        builder = LiveNode.builder("PolySia",TraderId("POLYSIA-001"),Environment.LIVE)
        builder = builder.add_data_client("POLYMARKET",p.PolymarketDataClientFactory(),data)
        builder = builder.with_delay_post_stop_secs(0).with_timeout_connection_secs(4)
        builder = builder.with_timeout_disconnection_secs(1).with_reconciliation(False)
        node = builder.add_exec_client("POLYMARKET",p.PolymarketExecutionClientFactory(),cfg).build()

        # Reopen the same synthetic account, grant and peer snapshot in a fresh process.
        from tests.test_execution import SpendReceiver
        from polysia import account_access as access
        subject = access.Subject.model_validate(approval["subject"])
        account = SpendReceiver()
        with connect() as db:
            actor, mandate, proof = db.execute("""SELECT a.owner_ref, a.policy, g.evidence
                FROM execution_accounts a JOIN account_access g ON g.wallet=a.wallet AND g.actor=a.owner_ref
                WHERE a.wallet=%s AND g.operation=%s""", (subject.wallet,approval["grant_revision"])).fetchone()
        account.actor = actor
        account.accounts[0] = access.Identity(**{k:proof[k] for k in access.Identity.model_fields})
        account.results[proof["operation"]] = proof
        account.grant = execution.ImmediateMandate.model_validate(mandate)
        account.venue = execution.ImmediateQuote.model_validate(
            {k:v for k,v in approval["venue"].items() if k != "signal"})
        account.cash, account.held = "12.00", "3.00"
        account.open_buy = dict(original_size="8",size_matched="2",price="0.50")
        if response in ("accept","cut"):
            from tests.installed_orders import Connected, Controlled
            venue = Connected() if actor==Connected.actor else Controlled()
            account = venue.receiver(subject)

        from polysia.errors import MatchConflict
        peer.refused = False
        class OneInstruction(ImmediateOrders):
            def on_start(self):
                try:
                    super().on_start()
                except MatchConflict as error:
                    if response != "fee" or "fee schedule" not in str(error):
                        raise
                    peer.refused = True

        from polysia.execution_orders import deliver
        def send(order, gate):
            node.add_strategy(OneInstruction(SimpleNamespace(id=instrument),[order],gate))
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
                peer.closed.set()
                peer.shutdown()
            return False
        unresolved = deliver(account,identity,send)
        # Publish one complete receipt to readers polling the isolated venue.
        completed = Path(path)
        pending = completed.with_suffix(".writing")
        pending.write_text(json.dumps(dict(attempts=peer.attempts,readbacks=peer.readbacks,
                                          unresolved=unresolved, refused=peer.refused)))
        pending.replace(completed)


if __name__ == "__main__":
    run(*sys.argv[1:])
