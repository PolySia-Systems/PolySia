"""Exercise wallet and signer scope separately, through the pinned page decoders."""
from datetime import UTC, datetime
from decimal import Decimal
from types import SimpleNamespace
from unittest import IsolatedAsyncioTestCase
from unittest.mock import patch

import httpx

from polysia import public_sdk as sdk, execution_statement as statement
from polysia.errors import WorkspaceError

WALLET = "0x" + "1" * 40


class Statements(IsolatedAsyncioTestCase):
    async def test_nested_pagination_empty_first_then_real_row_and_distinct_legs(self):
        requests = []
        def read(request):
            self.assertEqual((request.method, request.url.path), ("GET", "/v2/activity"))
            params = request.url.params
            self.assertEqual(params["user"].lower(), WALLET)
            requests.append(params.get("cursor"))
            def trade(asset):
                return dict(proxy_wallet=WALLET, timestamp=1797206400, transaction_hash="0x"+"1"*64,
                            type="TRADE", condition_id="0x"+"2"*64, token_id=asset, side="BUY", size="10",
                            usdc_size="4.000001", price="0.4000001", outcome="Yes", outcome_index=0,
                            title="Test", slug="test")
            if not params.get("cursor"):
                return httpx.Response(200, json=dict(data=[], pagination=dict(has_more=True, next_cursor="next")))
            return httpx.Response(200, json=dict(data=[trade("1"), trade("2")],
                                                 pagination=dict(has_more=False, next_cursor=None)))

        factory = httpx.AsyncClient
        with patch.object(httpx, "AsyncClient", side_effect=lambda **opts:
                          factory(**opts, transport=httpx.MockTransport(read), trust_env=False)), \
                patch.object(sdk, "Metered", side_effect=lambda transport, *_: transport):
            async with sdk.public_client() as client:
                result, complete = await statement.wallet_pages(
                    client.list_activity(user=WALLET, full_history=True), lambda: None, WALLET)
        self.assertEqual(requests, [None, "next"])
        self.assertTrue(complete)
        self.assertEqual([x.amount_usdc for x in result], ["4.000001", "4.000001"])
        self.assertNotEqual(result[0].reference, result[1].reference)

    async def test_incomplete_pages_never_claim_complete_or_double_count(self):
        row = SimpleNamespace(wallet=WALLET, transaction_hash="0x"+"4"*64, type="DEPOSIT",
                              timestamp=datetime.now(UTC), amount=Decimal("3.000001"))
        async def repeated():
            for _ in range(3):
                yield SimpleNamespace(items=[row], has_more=True, next_cursor="repeat", limit_reached=False)

        rows, complete = await statement.wallet_pages(repeated(), lambda: None, WALLET)
        self.assertFalse(complete)
        self.assertEqual(len(rows), 1)
        self.assertIsNone(rows[0].price)
        with self.assertRaises(WorkspaceError):
            await statement.wallet_pages(repeated(), lambda: None, "0x"+"2"*40)

    async def test_signer_and_order_specific_evidence_never_assumes_fees(self):
        grant = sdk.ReadGrant(WALLET, WALLET, SimpleNamespace(key="fixture"))
        when = datetime.now(UTC)
        def leg(order, owner):
            return SimpleNamespace(order_id=order, maker_address=WALLET, owner=owner, side="SELL",
                                   price=Decimal("0.4"), asset_id="12", matched_amount=Decimal("2"),
                                   fee_rate_bps=Decimal("0.25"))
        trade = SimpleNamespace(id="t", trader_side="MAKER", transaction_hash=None, matched_at=when,
                                status="MATCHED", updated_at=when,
                                maker_orders=[leg("a", "fixture"), leg("b", "other"), leg("c", "fixture")])
        rows = list(statement.legs(trade, grant))
        self.assertEqual([r.order for r in rows], ["a", "c"])
        self.assertNotIn("fixture", repr(rows))
        self.assertNotIn("fee_paid", rows[0].model_dump())
        trade.maker_orders = [leg("b", "other")]
        with self.assertRaises(WorkspaceError):
            list(statement.legs(trade, grant))
