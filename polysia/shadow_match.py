"""Replay immutable IOC intents on one Nautilus cash venue to reconstruct its inventory."""

from decimal import Decimal

from nautilus_trader.backtest import BacktestEngine, BacktestEngineConfig
from nautilus_trader.execution import MakerTakerFeeModel
from nautilus_trader.model import (
    AccountType, AssetClass, BinaryOption, ClientOrderId, Currency, InstrumentId,
    Money, OmsType, OrderFilled, OrderSide, OrderStatus, Price, Quantity, QuoteTick,
    Symbol, TimeInForce, Venue,
)
from nautilus_trader.trading import Strategy


def price(value):
    return Price.from_decimal_dp(Decimal(value), 4)


def quantity(value):
    return Quantity.from_decimal_dp(Decimal(value), 2)


class ShadowOrders(Strategy):
    def __new__(cls, instrument, orders):
        return super().__new__(cls)

    def __init__(self, instrument, orders):
        super().__init__()
        self.instrument = instrument
        self.orders = iter(orders)

    def on_start(self):
        self.subscribe_quotes(self.instrument.id)

    def on_quote(self, quote):
        intent = next(self.orders)
        side = OrderSide.BUY if intent["side"] == "BUY" else OrderSide.SELL
        order = self.order_factory.limit(
            instrument_id=self.instrument.id, order_side=side,
            price=price(intent["limit"]), quantity=quantity(intent["size"]),
            client_order_id=ClientOrderId(intent["id"]), time_in_force=TimeInForce.IOC,
        )
        if (str(order.instrument_id), str(order.client_order_id), order.side,
            Decimal(str(order.price)), Decimal(str(order.quantity)), order.time_in_force) != (
            intent["asset"] + ".SHADOW", intent["id"], side,
            Decimal(intent["limit"]), Decimal(intent["size"]), TimeInForce.IOC
        ):
            raise RuntimeError("Normalized IOC differs from approved intent")
        self.submit_order(order)


def match_history(intents, budget):
    """Match one outcome. Historical fills must still agree before accounting for new ones."""
    if not intents or len({i["asset"] for i in intents}) != 1:
        raise ValueError("Match one native outcome at a time")
    symbol = Symbol(intents[0]["asset"])
    venue = Venue("SHADOW")
    usd = Currency.from_str("USD")
    instrument = BinaryOption(
        instrument_id=InstrumentId(symbol, venue), raw_symbol=symbol,
        asset_class=AssetClass.ALTERNATIVE, currency=usd,
        price_precision=4, price_increment=price("0.0001"),
        size_precision=2, size_increment=quantity("0.01"),
        activation_ns=1, expiration_ns=4_000_000_000_000_000_000,
        outcome="Selected outcome", ts_event=0, ts_init=0,
    )
    engine = BacktestEngine(BacktestEngineConfig(bypass_logging=True, run_analysis=False))
    try:
        # Fees are modeled once in the product journal. The matching venue uses a cash
        # account so a sale above its reconstructed long inventory cannot succeed.
        engine.add_venue(venue=venue, oms_type=OmsType.NETTING, account_type=AccountType.CASH,
                         base_currency=usd, starting_balances=[Money.from_str(f"{budget} USD")],
                         fee_model=MakerTakerFeeModel(maker_rate=Decimal(0), taker_rate=Decimal(0)),
                         liquidity_consumption=True)
        engine.add_instrument(instrument)
        engine.add_strategy(ShadowOrders(instrument, intents))
        ticks = []
        previous_ns = 0
        for intent in intents:
            book = intent["book"]
            ns = max(int(book["received_ms"]) * 1_000_000, previous_ns + 1)
            previous_ns = ns
            ticks.append(QuoteTick(
                instrument_id=instrument.id, bid_price=price(book["bid"]),
                ask_price=price(book["ask"]), bid_size=quantity(book["bid_size"]),
                ask_size=quantity(book["ask_size"]), ts_event=ns, ts_init=ns,
            ))
        engine.add_data(ticks)
        engine.run()
        by_id = {str(order.client_order_id): order for order in engine.cache.orders()}
        if len(by_id) != len(intents):
            raise RuntimeError("Incomplete or duplicated simulated order history")
        for intent in intents:
            order = by_id[intent["id"]]
            events = order.events()
            if order.status not in (OrderStatus.FILLED, OrderStatus.CANCELED):
                raise RuntimeError(f"Unresolved simulated IOC state {order.status}")
            fills = [f for f in events if isinstance(f, OrderFilled)]
            approved_side = OrderSide.BUY if intent["side"] == "BUY" else OrderSide.SELL
            if any(str(f.client_order_id) != intent["id"] or f.instrument_id != instrument.id
                   or f.order_side != approved_side or Decimal(str(f.last_qty)) <= 0
                   or (approved_side == OrderSide.BUY and Decimal(str(f.last_px)) > Decimal(intent["limit"]))
                   or (approved_side == OrderSide.SELL and Decimal(str(f.last_px)) < Decimal(intent["limit"]))
                   for f in fills):
                raise RuntimeError("Engine fill cannot be attributed to the approved IOC")
            result = {
                "status": str(order.status),
                "fills": [{"size": str(f.last_qty), "price": str(f.last_px),
                           "trade_id": str(f.trade_id)} for f in fills],
                "events": [type(event).__name__ for event in events],
            }
            if "result" in intent and intent["result"] != result:
                raise RuntimeError("Historical fill changed on replay; reconciliation required")
        return result
    finally:
        engine.dispose()
