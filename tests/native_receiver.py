"""Run one native exchange attempt in a child with no external interfaces.

The HTTP and WebSocket peers are local and synthetic. Receipts contain order dimensions,
request counts, committed dispatch state and observed response and fee evidence.
"""
import base64
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import socket
import struct
import sys
from threading import Event, Thread
import time
from uuid import uuid4

from tests.qa_database import database_enabled

CONDITION = "0x" + "1"*64


def exchange_id(order):
    """Derive the fixture's venue ID from the POST. Market version v2 selects Exchange V3."""
    from eth_account.messages import encode_typed_data
    from eth_utils import keccak
    from polymarket._internal.actions.orders.typed_data import build_order_typed_data
    from polymarket._internal.actions.orders.types import UnsignedOrder
    from polymarket._internal.environment import PRODUCTION_CONFIG as chain

    assert order["signatureType"]==3 and order["side"] in ("BUY","SELL")
    unsigned = UnsignedOrder(chain_id=chain.chain_id,exchange_address=chain.exchange_v3,protocol_version="3",
        maker=order["maker"],signer=order["signer"],token_id=order["tokenId"],side=order["side"],
        maker_amount=int(order["makerAmount"]),taker_amount=int(order["takerAmount"]),
        salt=int(order["salt"]),signature_type=order["signatureType"],timestamp=int(order["timestamp"]),
        metadata=order["metadata"],builder=order["builder"],expiration=int(order["expiration"]),order_type="FAK")
    # The exchange identifies the enclosed order, independently of the 1271 signing envelope.
    typed = build_order_typed_data(unsigned)
    message = encode_typed_data(domain_data=typed["domain"],message_types={"Order":typed["types"]["Order"]},
                                message_data=typed["message"]["contents"])
    return "0x"+keccak(b"\x19"+message.version+message.header+message.body).hex()


def trade_event(owner, wallet, side, order, trade, size, price):
    now = str(int(time.time()))
    return dict(id=trade,taker_order_id=order,asset_id="8090",market=CONDITION,
                owner=owner,side=side,size=size,fee_rate_bps="100",price=price,
                status="CONFIRMED",match_time=now,last_update=now,outcome="Yes",
                bucket_index=0,maker_address=wallet,transaction_hash="0x"+"6"*64,
                maker_orders=[],trader_side="TAKER")


def component_trade(case, wallet, order, trade, owner="fixture"):
    # Fixed independent venue observations. The top-level price is deliberately
    # not a substitute for the weighted executions.
    left, first, right, second = {
        "S1": ("5", "0.40", "5", "0.40"), "S2": ("5", "0.40", "5", "0.41"),
        "S3": ("5", "0.40", "5", "0.42"), "S4": ("5", "0.41", "5", "0.41"),
        "S5": ("5", "0.40", "3", "0.42"), "S6": ("5", "0.40", "10", "0.41"),
        "B1": ("35", "0.008", "5", "0.006"), "N1": ("5", "0.39", "5", "0.43"),
        "N2": ("5", "0.401", "5", "0.419")
    }[case]
    buy = case == "B1"
    result = trade_event(owner, wallet, "BUY" if buy else "SELL", order, trade,
                         str(int(left)+int(right)), "0.994" if buy else "0.41")
    result["fee_rate_bps"] = "700"
    for index, (quantity, price) in enumerate(((left, first), (right, second)), 2):
        result["maker_orders"].append(dict(order_id="0x"+str(index)*64, maker_address="0x"+str(index)*40,
            owner=str(uuid4()), asset_id="8091" if buy else "8090", outcome="No" if buy else "Yes",
            side="BUY", price=price, matched_amount=quantity, fee_rate_bps="0"))
    return result


def market_updates(stream, trade):
    """Deliver the same taker fill at match, settlement and duplicate delivery."""
    for state in ("MATCHED","CONFIRMED","CONFIRMED"):
        message = dict(trade,status=state,type="TRADE",event_type="trade",
                       trade_owner=trade["owner"],timestamp=str(time.time_ns()//1_000_000))
        raw = json.dumps(message).encode()
        stream.write(bytes([129,126])+struct.pack(">H",len(raw))+raw)


def isolated():
    if not database_enabled("POLYSIA_TEST_DATABASE") or {name for _,name in socket.if_nameindex()} != {"lo"}:
        raise RuntimeError("Only a network-disabled disposable QA container may run this receiver.")


class Venue(BaseHTTPRequestHandler):
    def parse_request(self):
        if not super().parse_request():
            return False
        path = self.path.partition("?")[0]
        if path.startswith("/data/order/"):
            path = "/data/order/{id}"
        upgrade = self.headers.get("Upgrade", "").lower() == "websocket"
        self.server.requests.append(["WS" if upgrade and self.command == "GET" else self.command, path])
        return True

    def log_message(self, *args):
        pass

    def send_error(self, code, message=None, explain=None):
        super().send_error(code, message, explain)
        if self.command == "POST" and self.path == "/order":
            self.server.order_responses.append(str(code))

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
            if self.server.response=="stream" and self.server.published.wait(5):
                market_updates(self.wfile,self.server.fill)
            self.server.closed.wait(15)
            return
        if path == "/markets/keyset":
            market = dict(id="510",conditionId=CONDITION,version="v2",clobTokenIds='["1","2"]',
                          positionIds=["8090","8091"],outcomes='["Yes","No"]',active=True,closed=False,
                          acceptingOrders=True,question="Synthetic?",startDate="2026-01-01T00:00:00Z",
                          endDate="2035-01-01T00:00:00Z",orderPriceMinTickSize=0.01,orderMinSize=1,
                          feesEnabled=True,feeSchedule=dict(exponent=1,
                              rate=0.07 if getattr(self.server, "sale", None) else
                              0.02 if self.server.response=="fee" else 0.01, takerOnly=True, rebateRate=0.15),
                          negRisk=False,enableOrderBook=True)
            from urllib.parse import unquote
            self.server.lookups.append(unquote(self.path))
            markets = [market]
            for i, quote in enumerate(self.server.additional, 1):
                markets.append(dict(market, id=str(510+i), conditionId=quote.condition,
                                    positionIds=[quote.asset, str(int(quote.asset)+1)]))
            data = dict(markets=markets,next_cursor=None)
        elif path == "/version":
            data = {"version":2}
        elif path == "/v2/positions":
            data = {"data":[],"pagination":{"hasMore":False,"nextCursor":None}}
        elif path == "/balance-allowance":
            data = {"balance":"12000000","allowances":{}}
        elif path == "/data/trades" and getattr(self.server, "accepted", None):
            s = self.server
            fill = s.fill if s.response=="stream" else trade_event(s.owner,s.wallet,"BUY",s.accepted,s.trade,"10.00","0.50")
            data = dict(data=[fill],count=1,limit=100,next_cursor="LTE=")
        elif path == "/data/orders" and self.server.additional:
            orders = [dict(id="0x"+digit*64, status="LIVE", market="0x"+digit*64, side="BUY",
                           asset_id=asset, original_size="4", size_matched="1", price="0.5",
                           order_type="GTC", maker_address=self.server.wallet, outcome="Yes",
                           owner=str(uuid4()), associate_trades=[], expiration=None, created_at=int(time.time()))
                      for digit, asset in (("a", "777"), ("b", "888"))]
            self.server.outside_reads += 1
            data = dict(data=orders, count=2, limit=100, next_cursor="LTE=")
        elif path in ("/data/orders","/data/trades"):
            data = dict(data=[],count=0,limit=100,next_cursor="LTE=")
        elif path.startswith("/data/order/"):
            self.server.readbacks += 1
            if self.server.response != "recovered":
                self.send_error(503)
                return
            s = self.server
            if path!="/data/order/"+s.accepted:
                self.send_error(404)
                return
            data = dict(id=s.accepted,status="MATCHED",owner=s.owner,original_size="10",size_matched="10",
                        side="BUY",maker_address=s.wallet,price="0.5",asset_id="8090",expiration="0",
                        market=CONDITION,created_at=int(time.time()),order_type="FAK",
                        associate_trades=[s.trade],outcome="Yes")
        else:
            data = []
        encoded = json.dumps(data).encode()
        self.send_response(200)
        self.send_header("Content-Type","application/json")
        self.send_header("Content-Length",str(len(encoded)))
        self.end_headers()
        self.wfile.write(encoded)
        if path == "/markets/keyset":
            self.server.fee_rates.add(data["markets"][0]["feeSchedule"]["rate"])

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
            answer = accept(server.identity, server.attempts[-1], server.response,
                            market_fees=getattr(server,"market_fees",False))
            if server.response == "accept":
                encoded = json.dumps(answer).encode()
                self.send_response(200)
                self.send_header("Content-Type","application/json")
                self.send_header("Content-Length",str(len(encoded)))
                self.end_headers()
                self.wfile.write(encoded)
                return
        if server.response in ("stream","recovered"):
            server.owner,server.wallet,server.trade = body["owner"],order["maker"].lower(),server.trade_id
            server.accepted = exchange_id(order)
        if server.response == "stream":
            if server.sale:
                server.fill = component_trade(server.sale, server.wallet, server.accepted, server.trade, server.owner)
                making = server.fill["size"]
                taking = {"S2": "4.05", "S3": "4.10", "S4": "4.10", "S5": "3.26"}[server.sale]
            else:
                making, taking = ("1", "2") if server.partial else ("5", "10")
                server.fill = trade_event(server.owner,server.wallet,"BUY",server.accepted,server.trade,taking+".00","0.50")
            if server.lifecycle:
                # The account SDK later sees the same confirmed taker leg as the native stream.
                server.fill["transaction_hash"] = "0x"+hashlib.sha256(server.trade.encode()).hexdigest()
                if not server.sale:
                    server.fill["maker_orders"] = [dict(order_id="0x"+"9"*64,maker_address="0x"+"9"*40,
                        owner=str(uuid4()),asset_id="8090",outcome="Yes",side="SELL",price="0.50",
                        matched_amount="10",fee_rate_bps="0")]
            encoded = json.dumps(dict(orderID=server.accepted,status="matched",success=True,errorMsg="",
                makingAmount=making,takingAmount=taking,transactionsHashes=[],tradeIDs=[server.trade])).encode()
            self.send_response(200)
            self.send_header("Content-Type","application/json")
            self.send_header("Content-Length",str(len(encoded)))
            self.end_headers()
            self.wfile.write(encoded)
            server.published.set()
            return
        if server.response in ("lost","cut","recovered"):
            self.connection.shutdown(socket.SHUT_RDWR)
            server.order_responses.append("lost")
        else:
            self.send_error(int(server.response))


def start_venue(peer, identity, response, lifecycle=False):
    peer.sale = response.split("-")[0] if response.startswith("S") else None
    peer.lifecycle = lifecycle
    peer.partial = response == "partial-lost"
    interrupted = response == "interrupted" or response.endswith("-lost")
    peer.requests = []
    peer.trade_id = "0x" + "9"*64 if response == "long" else str(uuid4())
    peer.identity, peer.response = identity, "stream" if interrupted or peer.sale or response in ("capacity","long") else response
    peer.published = Event()
    peer.attempts, peer.closed, peer.readbacks = [], Event(), 0
    peer.order_responses, peer.fee_rates = [], set()
    Thread(target=peer.serve_forever,daemon=True).start()
    peer.lookups, peer.loaded, peer.outside_reads = [], [], 0
    peer.additional = []


def run(identity, response, path, barrier=None):
    isolated()
    lifecycle = response in ("owner-buy","owner-sale")
    if lifecycle:
        response = "S3" if response=="owner-sale" else "stream"
    from polysia import execution
    from tests import order_fixture
    from polysia.foundation import connect
    from polysia.shadow_match import ImmediateOrders

    with connect() as db:
        approval, = db.execute("SELECT approved FROM execution_intents WHERE id=%s", (identity,)).fetchone()
    with ThreadingHTTPServer(("127.0.0.1",0), Venue) as peer:
        start_venue(peer, identity, response, lifecycle)
        interrupted = response == "interrupted" or response.endswith("-lost")
        peer.wallet = approval["wallet"]

        # Reopen the same synthetic account, grant and peer snapshot in a fresh process.
        from tests.installed_orders import wallet_peer
        from polysia import account_access as access
        subject = access.Subject.model_validate(approval["subject"])
        with connect() as db:
            actor, mandate, proof = db.execute("""SELECT a.owner_ref, a.policy, g.evidence
                FROM execution_accounts a JOIN account_access g ON g.wallet=a.wallet AND g.actor=a.owner_ref
                WHERE a.wallet=%s AND g.operation=%s""", (subject.wallet,approval["grant_revision"])).fetchone()
        account = wallet_peer(actor,proof,mandate)
        account.venue = execution.ImmediateQuote.model_validate(
            {k:v for k,v in approval["venue"].items() if k != "signal"})
        if account.grant.monitor and not lifecycle:
            signal = execution.SourceTrade.model_validate(approval["venue"]["signal"])
            account.opportunity = lambda owner, draft: signal if (owner,draft)==(subject,approval["draft"]) else None
        if peer.sale:
            account.owned = "10"
        if lifecycle:
            from contextlib import ExitStack
            from tests.owner_lifecycle import native_account
            stack = ExitStack()
            account = native_account(stack,subject)
        if response in ("accept","cut"):
            from tests.installed_orders import Connected, Controlled
            venue = Connected() if actor==Connected.actor else Controlled()
            account = venue.receiver(subject)

        from types import SimpleNamespace
        from nautilus_trader.model import InstrumentId
        from polysia.errors import MatchConflict
        peer.additional = [SimpleNamespace(asset=a, condition=f"0x{i:064x}", protocol="v2")
                           for i, a in enumerate(account.grant.assets[1:], 2)]
        node,instrument = order_fixture.local_node(approval,peer.server_port,additional=peer.additional,lifecycle=lifecycle)
        peer.refusal = None
        class OneInstruction(ImmediateOrders):
            def handoff(self,order):
                if response=="worker_exit":
                    import os
                    Path(path).write_text(json.dumps(dict(attempts=peer.attempts)))
                    os._exit(79)
                if response in ("revoked", "changed"):
                    if response == "revoked":
                        account.owns = lambda grant: False  # Read access remains valid.
                    else:
                        account.venue.book.ask = "0.51"
                    try:
                        super().handoff(order)
                    except execution.Withheld as error:
                        peer.refusal = str(error)
                    return
                if response!="halt":
                    return super().handoff(order)
                # Isolate the installation control while retaining the committed
                # dispatch, actual order writer and separate HTTP receiver.
                from contextlib import nullcontext
                from unittest.mock import patch
                with connect() as db:
                    db.execute("CREATE TEMP TABLE schema_metadata (LIKE public.schema_metadata INCLUDING ALL)")
                    db.execute("INSERT INTO schema_metadata SELECT * FROM public.schema_metadata")
                    control = execution.send_control(db)
                    halt = execution.ChangeSendControl(command=str(uuid4()),revision=control.revision,state="halted")
                    execution.change_send_control(db,halt,lambda **kw:nullcontext())
                    with patch.object(execution,"connect",return_value=nullcontext(db)):
                        try:
                            super().handoff(order)
                        except execution.Withheld as error:
                            if "Installation send restriction" not in str(error):
                                raise
                            peer.refusal = str(error)

            def on_order_accepted(self,event):
                super().on_order_accepted(event)
                if barrier == "after-ack":
                    # Let the independent reader start its lookup before the real fill callback.
                    ready = Path(path).with_suffix(".ready")
                    pending = ready.with_suffix(".writing")
                    pending.write_text(json.dumps(dict(venue=peer.accepted,trade=peer.trade)))
                    pending.replace(ready)
                    if sys.stdin.buffer.read(1) != b"1":
                        raise RuntimeError("Order reader ended before capture")
                if interrupted:
                    import os
                    Path(path).write_text(json.dumps(dict(attempts=peer.attempts,readbacks=peer.readbacks,
                        venue=peer.accepted,trade=peer.trade,unresolved=True)))
                    os._exit(79)

            def on_start(self):
                for i, asset in enumerate(account.grant.assets, 1):
                    expected = (CONDITION if i==1 else f"0x{i:064x}")+"-"+asset+".POLYMARKET"
                    loaded = self.cache.instrument(InstrumentId.from_str(expected))
                    if loaded and str(loaded.id) == expected and loaded.info["market_version"] == "v2":
                        peer.loaded.append(asset)
                try:
                    super().on_start()
                except MatchConflict as error:
                    if response != "fee" or "fee schedule" not in str(error):
                        raise
                    peer.refusal = str(error)

        from polysia.execution_orders import deliver
        def send(order, gate):
            try:
                return order_fixture.invoke(node,instrument,order,gate,strategy=OneInstruction)
            finally:
                peer.closed.set()
                peer.shutdown()
        try:
            unresolved = deliver(account,identity,send)
        finally:
            if lifecycle:
                stack.close()
        # Publish one complete receipt to readers polling the isolated venue.
        completed = Path(path)
        pending = completed.with_suffix(".writing")
        pending.write_text(json.dumps(dict(attempts=peer.attempts,readbacks=peer.readbacks,requests=peer.requests,
                                          venue=getattr(peer,"accepted",None),trade=getattr(peer,"trade",None),
                                          unresolved=unresolved, refusal=peer.refusal,
                                          intent=peer.identity, order_responses=peer.order_responses,
                                          loaded=peer.loaded, lookups=peer.lookups, outside_reads=peer.outside_reads,
                                          fee_rates=sorted(peer.fee_rates),
                                          **({"fill":peer.fill} if lifecycle else {}))))
        pending.replace(completed)


if __name__ == "__main__":
    if sys.argv[1:]==["future"]:
        from tests.owner_lifecycle import future_market
        future_market()
    else:
        run(*sys.argv[1:])
