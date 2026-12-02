"""M0 public metadata and isolated, deterministic copy-intent backtest."""

import argparse
import asyncio
import json
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal
from importlib.metadata import version

import nautilus_trader
from nautilus_trader.adapters.polymarket import PolymarketDataLoader
from nautilus_trader.backtest import BacktestEngine, BacktestEngineConfig
from nautilus_trader.execution import MakerTakerFeeModel
from nautilus_trader.model import (
    AccountType,
    AssetClass,
    BinaryOption,
    ClientOrderId,
    Currency,
    InstrumentId,
    Money,
    OmsType,
    OrderFilled,
    OrderSide,
    OrderStatus,
    Price,
    Quantity,
    QuoteTick,
    Symbol,
    TimeInForce,
    Venue,
)
from nautilus_trader.trading import Strategy
from polymarket import AsyncPublicClient


@dataclass(frozen=True)
class SyntheticIntent:
    """Fixed M0 copy fixture. All values refer exclusively to the simulated venue."""

    intent_id: str = "M0-COPY-001"
    instrument_id: str = "COPY-YES.SIM"
    approved: bool = True
    quantity: Decimal = Decimal("5.00")
    limit_price: Decimal = Decimal("0.42")
    reserved_usd: Decimal = Decimal("2.10")

    def validate(self) -> None:
        if self.approved is not True or self.instrument_id != "COPY-YES.SIM":
            raise ValueError("An approved synthetic buy on COPY-YES.SIM is required")
        for value in (self.quantity, self.limit_price, self.reserved_usd):
            if not isinstance(value, Decimal) or not value.is_finite() or value <= 0:
                raise ValueError("Synthetic economics must be positive finite decimals")
        if (
            self.limit_price >= 1
            or self.quantity * self.limit_price > self.reserved_usd
        ):
            raise ValueError("Synthetic buy exceeds its price or reservation boundary")
        if any(
            value != value.quantize(Decimal("0.01"))
            for value in (self.quantity, self.limit_price)
        ):
            raise ValueError(
                "Synthetic price and size must fit the instrument's increments"
            )


class CopyProbeStrategy(Strategy):
    def __init__(self, intent: SyntheticIntent) -> None:
        super().__init__()
        self.intent = intent
        self.submitted = False

    def on_start(self) -> None:
        self.subscribe_quotes(InstrumentId.from_str(self.intent.instrument_id))

    def on_quote(self, quote: QuoteTick) -> None:
        if self.submitted:
            return
        intent = self.intent
        order = self.order_factory.limit(
            instrument_id=quote.instrument_id,
            order_side=OrderSide.BUY,
            quantity=Quantity.from_decimal_dp(intent.quantity, 2),
            price=Price.from_decimal_dp(intent.limit_price, 2),
            time_in_force=TimeInForce.IOC,
            client_order_id=ClientOrderId(intent.intent_id),
        )
        if (
            str(order.instrument_id),
            str(order.client_order_id),
            order.side,
            Decimal(str(order.price)),
            Decimal(str(order.quantity)),
        ) != (
            intent.instrument_id,
            intent.intent_id,
            OrderSide.BUY,
            intent.limit_price,
            intent.quantity,
        ):
            raise ValueError("Normalized synthetic order differs from its approval")
        self.submitted = True
        self.submit_order(order)


def simulate(intent: SyntheticIntent) -> dict:
    """Submit once to Nautilus' simulated matching engine, then inspect its event history."""
    intent.validate()
    if not nautilus_trader.__version__.startswith("2."):
        raise RuntimeError("The simulation requires NautilusTrader V2")
    venue = Venue("SIM")
    usd = Currency.from_str("USD")
    timestamp = 1_800_000_000_000_000_000
    instrument = BinaryOption(
        instrument_id=InstrumentId.from_str(intent.instrument_id),
        raw_symbol=Symbol("COPY-YES"),
        asset_class=AssetClass.ALTERNATIVE,
        currency=usd,
        price_precision=2,
        size_precision=2,
        price_increment=Price.from_str("0.01"),
        size_increment=Quantity.from_str("0.01"),
        activation_ns=timestamp - 1,
        expiration_ns=timestamp + 60_000_000_000,
        ts_event=0,
        ts_init=0,
        outcome="Yes",
    )
    engine = BacktestEngine(
        BacktestEngineConfig(bypass_logging=True, run_analysis=False)
    )
    try:
        engine.add_venue(
            venue=venue,
            oms_type=OmsType.NETTING,
            account_type=AccountType.CASH,
            base_currency=usd,
            starting_balances=[Money.from_str("10.00 USD")],
            fee_model=MakerTakerFeeModel(maker_rate=Decimal(0), taker_rate=Decimal(0)),
        )
        engine.add_instrument(instrument)
        engine.add_strategy(CopyProbeStrategy(intent))
        engine.add_data(
            [
                QuoteTick(
                    instrument_id=instrument.id,
                    bid_price=Price.from_str("0.39"),
                    ask_price=Price.from_str("0.40"),
                    bid_size=Quantity.from_str("20.00"),
                    ask_size=Quantity.from_str("20.00"),
                    ts_event=ns,
                    ts_init=ns,
                )
                for ns in (timestamp, timestamp + 1_000_000_000)
            ]
        )
        engine.run()
        orders = engine.cache.orders()
        if len(orders) != 1 or orders[0].status != OrderStatus.FILLED:
            raise RuntimeError("Expected exactly one completely filled synthetic order")
        order = orders[0]
        events = order.events()
        fills = [event for event in events if isinstance(event, OrderFilled)]
        if len(fills) != 1:
            raise RuntimeError("Expected one engine fill event")
        fill = fills[0]
        fill_price = Decimal(str(fill.last_px))
        if (
            str(fill.client_order_id) != intent.intent_id
            or str(fill.instrument_id) != intent.instrument_id
            or fill.order_side != OrderSide.BUY
            or Decimal(str(fill.last_qty)) != intent.quantity
            or fill_price > intent.limit_price
        ):
            raise RuntimeError(
                "Engine fill cannot be attributed to the approved synthetic buy"
            )
        return {
            "mode": "simulation",
            "engine": nautilus_trader.__version__,
            "intent_id": intent.intent_id,
            "instrument_id": str(fill.instrument_id),
            "client_order_id": str(fill.client_order_id),
            "trade_id": str(fill.trade_id),
            "limit_price": str(intent.limit_price),
            "reserved_usd": str(intent.reserved_usd),
            "filled_quantity": str(fill.last_qty),
            "fill_price": str(fill.last_px),
            "commission": str(fill.commission),
            "events": [type(event).__name__ for event in events],
        }
    finally:
        engine.dispose()


async def public_market() -> dict:
    """Read one open Protocol V2 market with the SDK and resolve its instrument using Nautilus."""
    async with asyncio.timeout(30):
        async with AsyncPublicClient() as client:
            page = await client.list_markets(
                version="v2", closed=False, page_size=1
            ).first_page()
        if not page.items:
            raise RuntimeError("No open Protocol V2 market returned on the public page")
        market = page.items[0]
        loader = await PolymarketDataLoader.from_market_slug(
            market.slug, token_index=0, timeout_secs=8
        )
    instrument = loader.instrument
    mapped_ids = {
        outcome.label: outcome.position_id
        for outcome in (market.outcomes.yes, market.outcomes.no)
    }
    if (
        str(market.version) != "v2"
        or instrument.info["market_version"] != "v2"
        or loader.condition_id != market.condition_id
        or mapped_ids.get(instrument.outcome) != loader.token_id
        or str(instrument.id) != f"{loader.condition_id}-{loader.token_id}.POLYMARKET"
    ):
        raise RuntimeError(
            "SDK and adapter disagree on the Protocol V2 instrument identity"
        )
    return {
        "mode": "public-read",
        "observed_at": datetime.now(UTC).isoformat(),
        "sdk": {
            "package": "polymarket-client",
            "version": version("polymarket-client"),
            "market_id": market.id,
            "slug": market.slug,
            "condition_id": market.condition_id,
            "protocol": str(market.version),
            "position_id": mapped_ids[instrument.outcome],
        },
        "adapter": {
            "version": nautilus_trader.__version__,
            "instrument_id": str(instrument.id),
            "condition_id": loader.condition_id,
            "outcome": instrument.outcome,
            "selected_id": loader.token_id,
            "protocol": instrument.info["market_version"],
        },
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("probe", choices=("simulate", "public"))
    args = parser.parse_args()
    result = (
        simulate(SyntheticIntent())
        if args.probe == "simulate"
        else asyncio.run(public_market())
    )
    print(json.dumps(result, sort_keys=True))


if __name__ == "__main__":
    main()
