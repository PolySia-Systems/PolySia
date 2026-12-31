"""Replay immutable IOC intents on one Nautilus cash venue to reconstruct its inventory."""

from decimal import Decimal

from polysia.errors import EngineUnavailable, MatchConflict
from polysia.pricing import BOOK_PLACES, CENT, SIZE_PLACES, taker_terms

from nautilus_trader.adapters.polymarket import PolymarketFeeModel
from nautilus_trader.backtest import BacktestEngine, BacktestEngineConfig
from nautilus_trader.execution import MakerTakerFeeModel
from nautilus_trader.model import (
    AccountType, AssetClass, BinaryOption, BookAction, BookOrder, BookType, ClientOrderId,
    Currency, InstrumentId, Money, OmsType, OrderBookDelta, OrderBookDeltas, OrderFilled,
    OrderSide, OrderStatus, Price, Quantity, QuoteTick, RecordFlag, Symbol, TimeInForce, Venue,
)
from nautilus_trader.trading import Strategy


def price(value):
    return Price.from_decimal_dp(Decimal(value), BOOK_PLACES)


def quantity(value):
    return Quantity.from_decimal_dp(Decimal(value), SIZE_PLACES)


class QuoteOrders(Strategy):
    def __new__(cls, instrument, orders, final=None):
        return super().__new__(cls)

    def __init__(self, instrument, orders, final=None):
        super().__init__()
        self.instrument = instrument
        self.orders = iter(orders)
        self.final = final

    def on_start(self):
        self.subscribe_quotes(self.instrument.id)

    def on_quote(self, quote):
        self.submit_approved()

    def normalized_market(self, intent):
        return intent["asset"] + ".SHADOW", quantity(intent["size"])

    def submit_approved(self):
        intent = next(self.orders)
        expected, size = self.normalized_market(intent)
        if intent["side"] not in ("BUY", "SELL"):
            raise MatchConflict("Unknown order side")
        side = OrderSide.BUY if intent["side"] == "BUY" else OrderSide.SELL
        order = self.order_factory.limit(
            instrument_id=self.instrument.id, order_side=side,
            price=price(intent["limit"]), quantity=size,
            client_order_id=ClientOrderId(intent["id"]), time_in_force=TimeInForce.IOC,
        )
        if (str(order.instrument_id), str(order.client_order_id), order.side,
            Decimal(str(order.price)), Decimal(str(order.quantity)), order.time_in_force) != (
            expected, intent["id"], side,
            Decimal(intent["limit"]), Decimal(intent["size"]), TimeInForce.IOC
        ):
            raise MatchConflict("Normalized IOC differs from approved intent")
        if self.final is not None and "result" not in intent:
            if not self.admit(intent, str(order.client_order_id), str(order.quantity), str(order.price)):
                return
        self.handoff(order)

    def handoff(self,order):
        self.submit_order(order)

    def admit(self, *args):
        return self.final.authorize(*args)


class ImmediateOrders(QuoteOrders):
    """Same IOC writer with explicit provider units. A replay result cannot authorize dispatch."""
    def on_start(self):
        # A fresh strategy owns one specific durable instruction. Never submit on reconnect.
        if not getattr(self,"started",False):
            self.started = True
            self.submit_approved()

    def on_quote(self, quote):
        # A quote is evidence for review, never a dispatch command.
        pass

    def admit(self, *args):
        return self.final.authorize(*args, native_client=True)

    def handoff(self,order):
        self.final.handoff(lambda: self.submit_order(order))

    def on_order_accepted(self, event):
        self.final.acknowledge(str(event.client_order_id), str(event.instrument_id), str(event.venue_order_id))

    def on_order_filled(self, event):
        self.capture(event)

    def on_order_canceled(self, event):
        self.capture(event)

    def capture(self, event):
        """Snapshot the native IOC before node shutdown. Accounting still needs independent readback."""
        order = self.cache.order(event.client_order_id)
        if order and isinstance(event,OrderFilled) and event.instrument_id==self.instrument.id:
            self.final.observe_fill(str(event.client_order_id),str(event.instrument_id),
                                    str(event.venue_order_id),str(event.trade_id))
        if not order or order.status not in (OrderStatus.FILLED, OrderStatus.CANCELED):
            return
        venue = order.venue_order_id
        events = order.events()
        if (order.instrument_id != self.instrument.id or not venue or any(
                item.client_order_id != order.client_order_id or item.instrument_id != self.instrument.id
                or getattr(item, "venue_order_id", None) not in (None, venue) for item in events)):
            raise MatchConflict("The native events do not describe one instruction")
        fills = []
        for item in events:
            if isinstance(item, OrderFilled):
                if (item.order_side != order.side or item.venue_order_id != venue or item.commission is None
                        or str(item.liquidity_side) != "TAKER" or str(item.commission.currency) != "pUSD"):
                    raise MatchConflict("Unverified native side, order or commission")
                fills.append(dict(size=str(item.last_qty), price=str(item.last_px), trade_id=str(item.trade_id),
                                  fee=format(item.commission.as_decimal(), "f")))
        self.final.capture(str(order.client_order_id), str(order.instrument_id), str(venue),
                           dict(status=str(order.status), events=[type(item).__name__ for item in events],
                                fills=fills))

    def normalized_market(self, intent):
        if self.final is None or "result" in intent or intent.get("time_in_force") != "IOC":
            raise MatchConflict("Missing current final admission")
        verified = self.cache.instrument(self.instrument.id)
        expected, minimum = self.verify_market(verified, intent)
        if Decimal(intent["limit"]) % Decimal(intent["tick"]) or minimum > Decimal(intent["size"]):
            raise MatchConflict("Invalid price or size for the current market")
        return expected, Quantity.from_decimal_dp(Decimal(intent["size"]), verified.size_precision)

    @staticmethod
    def verify_market(verified, intent):
        expected = intent["condition"] + "-" + intent["asset"] + ".POLYMARKET"
        info = (verified.info or {}) if verified else {}
        fees = info.get("fee_schedule") or {}
        try:
            rate, _ = taker_terms(fees.get("rate"), fees.get("exponent"),
                                  fees.get("takerOnly"), fees.get("rebateRate"))
        except ValueError as error:
            raise MatchConflict(str(error)) from error
        if info.get("closed") is not False or rate != Decimal(intent["fee_rate"]):
            raise MatchConflict("Market closed or fee schedule changed")
        minimum = Decimal(str(info.get("min_order_size", "0")))
        if (not verified or str(verified.id) != expected or str(verified.currency) != "pUSD"
                or info.get("condition_id") != intent["condition"]
                or info.get("market_version") != intent["protocol"]
                or str(info.get("token_id")) != intent["asset"]
                or intent["protocol"] != "v2"
                or Decimal(str(verified.price_increment)) != Decimal(intent["tick"])
                or not minimum.is_finite() or not 0 < minimum
                or minimum != Decimal(intent["minimum"])
                or info.get("neg_risk") is not intent["neg_risk"]):
            raise MatchConflict("Venue instrument, protocol, precision or minimum changed")
        return expected, minimum


class SessionOrders(ImmediateOrders):
    """One native node per authorized wallet. Only its actor can submit."""
    def on_start(self):
        if not getattr(self,"started",False):
            self.started = True
            self.session = self.final
            self.pending = {}
            self.requested = None
            self.clock.set_timer_ns("orders",250_000_000)
            self.session.connected.set()

    def on_time_event(self,event):
        self.session.pulse()
        self.session.process(self.send, self.resolve)

    def resolve(self, quote, request):
        """Only this actor touches the native cache. Loading alone grants no order authority."""
        key = InstrumentId.from_str(quote.condition+"-"+quote.asset+".POLYMARKET")
        verified = self.cache.instrument(key)
        if not verified:
            if self.requested is not request:
                self.requested = request
                self.request_instrument(key)
            return False
        self.verify_market(verified, dict(asset=quote.asset, condition=quote.condition, protocol=quote.protocol,
            neg_risk=quote.neg_risk, fee_rate=quote.fee_rate, tick=quote.book.tick, minimum=quote.book.minimum))
        if self.instrument.allowed.setdefault(quote.asset, key) != key:
            raise MatchConflict("Native instrument identity changed")
        return True

    def send(self,order,gate):
        identity = order["id"]
        if identity in self.pending:
            raise MatchConflict("The native client already owns this order")
        instrument = self.instrument.allowed.get(order["asset"])
        if not instrument or str(instrument)!=order["condition"]+"-"+order["asset"]+".POLYMARKET":
            raise MatchConflict("Instrument outside the native session")
        self.instrument.id = instrument
        self.orders,self.final = iter([order]),gate
        self.pending[identity] = gate,instrument
        try:
            self.submit_approved()
        finally:
            if not gate.accepted:
                self.pending.pop(identity,None)

    def handoff(self, order):
        def enqueue():
            if not self.session.alive():
                raise MatchConflict("Writer stopped before native handoff")
            self.submit_order(order)
        self.final.handoff(enqueue)

    def on_order_accepted(self,event):
        pending = self.pending.get(str(event.client_order_id))
        if pending:
            gate,instrument = pending
            if event.instrument_id!=instrument:
                raise MatchConflict("Instrument changed before acknowledgement")
            gate.acknowledge(str(event.client_order_id),str(event.instrument_id),str(event.venue_order_id))

    def capture(self,event):
        pending = self.pending.get(str(event.client_order_id))
        if pending:
            self.final,self.instrument.id = pending
            super().capture(event)

    def on_stop(self):
        self.session.connected.clear()
        self.clock.cancel_timer("orders")


class DepthOrders(QuoteOrders):
    def on_start(self):
        self.subscribe_book_deltas(self.instrument.id, BookType.L2_MBP)

    def on_book_deltas(self, deltas):
        self.submit_approved()


def depth_snapshot(instrument_id, book, ns, sequence):
    deltas = [OrderBookDelta.clear(instrument_id, sequence, ns, ns)]
    levels = [(side, field) for side, field in ((OrderSide.BUY, "bid"), (OrderSide.SELL, "ask"))
              if book.get(field) is not None and Decimal(book[field + "_size"]) > 0]
    for offset, (side, field) in enumerate(levels, 1):
        order = BookOrder(side, price(book[field]), quantity(book[field + "_size"]), 0)
        flags = RecordFlag.F_LAST.value if offset == len(levels) else 0
        deltas.append(OrderBookDelta(instrument_id, BookAction.ADD, order, flags, sequence + offset, ns, ns))
    return OrderBookDeltas(instrument_id, deltas)


def new_engine():
    try:
        return BacktestEngine(BacktestEngineConfig(bypass_logging=True, run_analysis=False))
    except (ImportError, OSError, RuntimeError, ValueError) as error:
        raise EngineUnavailable("Native initialization failed. Repair the locked image.") from error


def match_history(intents, budget, *, final=None):
    """Match one outcome. Historical fills must still agree before accounting for new ones."""
    if not intents or len({i["asset"] for i in intents}) != 1:
        raise ValueError("Match one native outcome at a time")
    models = {i.get("book_model") for i in intents}
    if len(models) != 1 or models - {"L1_MBP", "L2_MBP"}:
        raise ValueError("Incompatible matching model in immutable intent history")
    depth = models == {"L2_MBP"}
    symbol = Symbol(intents[0]["asset"])
    venue = Venue("SHADOW")
    # Isolated execution qualification uses the adapter's own taker model.
    # Historical Shadow runs retain their independently journaled assumption.
    usd = Currency.from_str("USD" if final is None else "pUSD")
    info = None if final is None else {"fee_schedule": final.fee_schedule}
    instrument = BinaryOption(
        instrument_id=InstrumentId(symbol, venue), raw_symbol=symbol,
        asset_class=AssetClass.ALTERNATIVE, currency=usd,
        price_precision=BOOK_PLACES, price_increment=price(Decimal(1).scaleb(-BOOK_PLACES)),
        size_precision=SIZE_PLACES, size_increment=quantity(CENT),
        activation_ns=1, expiration_ns=4_000_000_000_000_000_000,
        outcome="Selected outcome", ts_event=0, ts_init=0, info=info,
    )
    engine = new_engine()
    try:
        # Fees are modeled once in the product journal. The matching venue uses a cash
        # account so a sale above its reconstructed long inventory cannot succeed.
        engine.add_venue(venue=venue, oms_type=OmsType.NETTING, account_type=AccountType.CASH,
                         base_currency=usd, starting_balances=[Money.from_str(f"{budget} {usd}")],
                         fee_model=(MakerTakerFeeModel(maker_rate=Decimal(0), taker_rate=Decimal(0))
                                    if final is None else PolymarketFeeModel()),
                         book_type=BookType.L2_MBP if depth else BookType.L1_MBP,
                         liquidity_consumption=True)
        engine.add_instrument(instrument)
        strategy = DepthOrders if depth else QuoteOrders
        engine.add_strategy(strategy(instrument, intents, final))
        ticks = []
        previous_ns = 0
        for index, intent in enumerate(intents):
            book = intent["book"]
            ns = max(int(book["received_ms"]) * 1_000_000, previous_ns + 1)
            previous_ns = ns
            if depth:
                ticks.append(depth_snapshot(instrument.id, book, ns, 3 * index + 1))
                continue
            ticks.append(QuoteTick(
                instrument_id=instrument.id, bid_price=price(book["bid"]),
                ask_price=price(book["ask"]), bid_size=quantity(book["bid_size"]),
                ask_size=quantity(book["ask_size"]), ts_event=ns, ts_init=ns,
            ))
        engine.add_data(ticks)
        engine.run()
        by_id = {str(order.client_order_id): order for order in engine.cache.orders()}
        if final is not None and final.refusal and intents[-1]["id"] not in by_id:
            return None
        if len(by_id) != len(intents):
            raise MatchConflict("Incomplete or duplicated simulated order history")
        for intent in intents:
            order = by_id[intent["id"]]
            events = order.events()
            if order.status not in (OrderStatus.FILLED, OrderStatus.CANCELED):
                raise MatchConflict(f"Unresolved simulated IOC state {order.status}")
            fills = [f for f in events if isinstance(f, OrderFilled)]
            approved_side = OrderSide.BUY if intent["side"] == "BUY" else OrderSide.SELL
            if any(str(f.client_order_id) != intent["id"] or f.instrument_id != instrument.id
                   or f.order_side != approved_side or Decimal(str(f.last_qty)) <= 0
                   or (approved_side == OrderSide.BUY and Decimal(str(f.last_px)) > Decimal(intent["limit"]))
                   or (approved_side == OrderSide.SELL and Decimal(str(f.last_px)) < Decimal(intent["limit"]))
                   for f in fills):
                raise MatchConflict("Engine fill cannot be attributed to the approved IOC")
            result = {
                "status": str(order.status),
                "fills": [{"size": str(f.last_qty), "price": str(f.last_px),
                           "trade_id": str(f.trade_id)} for f in fills],
                "events": [type(event).__name__ for event in events],
            }
            if final is not None:
                for evidence, fill in zip(result["fills"], fills, strict=True):
                    if str(fill.liquidity_side) != "TAKER" or fill.commission.currency != usd:
                        raise MatchConflict("Unverified taker or fee currency")
                    evidence["fee"] = format(fill.commission.as_decimal(), "f")
            if "result" in intent and intent["result"] != result:
                raise MatchConflict("Historical fill changed on replay; reconciliation required")
        return result
    finally:
        engine.dispose()
