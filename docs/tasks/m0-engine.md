# M0 engine and public-market evidence

This record preserves the scope and commands used for the revisions below. See the [subsequent review](../reviews/m0.md) for its disposition and [project state](../project-state.md) for active assignments.

G00 executor record, 2026-12-02 UTC. Scope is one approved synthetic copy fixture, one backtest fill, one bounded public SDK market query and the installed Nautilus adapter's independent retrieval. Base for integration is `6802ad4342bb50f7d20b736133b4a3cee1471b25`. The coordinator owns the frozen candidate and independent verdict in the project state. The executor acknowledged contract `7c8fbeb` and applied its separate SDK evidence requirement, integrated as `725febe`.

## Installed dependencies

Windows development and Helsinki Linux x86_64 both ran standard CPython 3.14.10 and NautilusTrader 2.0.0rc10. Helsinki used the official Python slim-trixie image digest `sha256:f57c4c23b985d95deea5bc5249e2f9c8a512b4cc9d5d3fd31900cbd2f5f0a604`. The host Python 3.14.4 lacked ensurepip. The pinned project container provided the required patch and isolated environment. In that image the executor installed the following exact binary distributions from PyPI, and `pip check` returned `No broken requirements found.` The project lock independently records the Linux wheel hashes.

| Released artifact | Selected SHA-256 |
| --- | --- |
| nautilus_trader 2.0.0rc10 cp314 manylinux_2_34_x86_64 | `375adac56a6ed89621acae6929c3feff5aebe52cf92e0bdb8d584fd9dd67f1ad` |
| nautilus_trader 2.0.0rc10 cp314 win_amd64 | `1f74a6d4c2050dade245e30b9d1603f5b66fbce70fc8f44a7079cf98685a8061` |
| polymarket_client 0.21.0 py3-none-any | `a93582ed8fa342c66b8e4d8db2f9265cfdfbefdbb10c6deed44b6be3a9bdd8f6` |

Nautilus release source was checked at `09d9233f940a52eeba235063367dc3338cd15313`. The official unified SDK's 0.21.0 non-prerelease wheel was published on December 2 after its November 24 experimental 1.0.0rc1. The released SDK and engine have distinct compatibility axes. [Nautilus release](https://github.com/nautechsystems/nautilus_trader/releases/tag/v2.0.0rc10), [engine distribution](https://pypi.org/project/nautilus-trader/2.0.0rc10/), [SDK distribution](https://pypi.org/project/polymarket-client/0.21.0/), [official public-client API](https://docs.polymarket.com/getting-started/python).

## Simulated order

Run `python3 tools/ops.py simulate` in the installed deployment. For an isolated repeat, run `python -m polysia.engine_probe simulate` in the locked application image with Docker networking disabled. Both quoted books are synthetic. Cash starts at USD 10.00. The fixture reserves USD 2.10 for an immediate-or-cancel buy of 5.00 YES shares at a limit of 0.42, using an explicit zero-fee model. The strategy checks the final Nautilus order fields and submits once. The result is derived from the cached order's typed events.

Helsinki output with `docker run --network=none --read-only`, also reproduced on Windows:

```json
{"client_order_id":"M0-COPY-001","commission":"0.00 USD","engine":"2.0.0rc10","events":["OrderInitialized","OrderSubmitted","OrderAccepted","OrderFilled"],"fill_price":"0.40","filled_quantity":"5.00","instrument_id":"COPY-YES.SIM","intent_id":"M0-COPY-001","limit_price":"0.42","mode":"simulation","reserved_usd":"2.10","trade_id":"T-302f7efafcc9ba92-001"}
```

In the repository with dependencies installed, `python -m unittest discover -s tests -p test_engine_probe.py -v` ran three tests on both hosts. The Linux tests passed in 0.057 seconds with networking disabled. A second intent produced exactly one fill for the changed quantity and ID across two quotes. Six subcases rejected missing approval, insufficient reservation, unrepresentable price/size, NaN and a non-synthetic venue. An accepted buy below the ask could not satisfy the filled-order gate. [Pinned engine strategy tests](https://github.com/nautechsystems/nautilus_trader/blob/09d9233f940a52eeba235063367dc3338cd15313/python/tests/unit/backtest/test_backtest_engine_default_ids.py).

## Public SDK and adapter

Run `python3 tools/ops.py public` on Helsinki. The probe's 30-second budget covers one open Protocol V2 market page and independent adapter lookup. Public Gamma and CLOB data are read with the clients' official default endpoints. The SDK supplies a market slug, then the adapter fetches the market and resolves an actual Nautilus BinaryOption. The check compares condition ID, protocol, outcome position ID and complete instrument identity. Future observations may select a different open market. [Pinned loader implementation](https://github.com/nautechsystems/nautilus_trader/blob/09d9233f940a52eeba235063367dc3338cd15313/crates/adapters/polymarket/src/python/loader.rs).

Helsinki module output on 2026-12-02:

```json
{
  "observed_at": "2026-12-02T15:08:04.040930+00:00",
  "mode": "public-read",
  "sdk": {
    "package": "polymarket-client",
    "version": "0.21.0",
    "market_id": "7469016",
    "slug": "lowest-temperature-in-munich-on-december-2-2026-neg-10corbelow",
    "condition_id": "0x02b5d7fc35731cc25f63ca68d9dc3bd2cc000b00000000000000000000000000",
    "protocol": "v2",
    "position_id": "1225915690891446362395194650746289273851612551264306669175453577650641043456"
  },
  "adapter": {
    "version": "2.0.0rc10",
    "condition_id": "0x02b5d7fc35731cc25f63ca68d9dc3bd2cc000b00000000000000000000000000",
    "protocol": "v2",
    "outcome": "Yes",
    "selected_id": "1225915690891446362395194650746289273851612551264306669175453577650641043456",
    "instrument_id": "0x02b5d7fc35731cc25f63ca68d9dc3bd2cc000b00000000000000000000000000-1225915690891446362395194650746289273851612551264306669175453577650641043456.POLYMARKET"
  }
}
```

The simulation approves an in-memory synthetic fixture. Durable financial reservations and restart reconciliation remain later acceptance work. All execution here used the engine's backtest venue. The SDK path uses its public read client. Signing, live orders, market fee schedules and customer-account support remain unverified. The source-level probe and tests passed under the dedicated Helsinki staging runtime. The frozen application image and operator commands require the coordinator's integrated check.
