"""Exercise wallet and signer scope separately, through the pinned page decoders."""
from datetime import UTC, datetime
from decimal import Decimal
from types import SimpleNamespace
from unittest import IsolatedAsyncioTestCase
from unittest.mock import patch

from uuid import uuid4

import httpx

from polysia import public_sdk as sdk, execution_statement as statement
from polysia.errors import WorkspaceError

WALLET = "0x" + "1" * 40


class Statements(IsolatedAsyncioTestCase):
    async def test_redemption_uses_outcome_index_not_amount_label_or_page_order(self):
        end = 1797206500
        common = dict(type="REDEEM", proxy_wallet=WALLET, timestamp=end-1,
                      transaction_hash="0x"+"1"*64, condition_id="0x"+"2"*64)
        first = dict(common, outcome="Yes", outcome_index=0, usdc_size="0")
        second = dict(common, outcome="No", outcome_index=1, usdc_size="4.000001")
        items = [first, second]

        def read(request):
            self.assertEqual((request.method, request.url.path), ("GET", "/v2/activity"))
            return httpx.Response(200, json=dict(data=items, pagination=dict(has_more=False, next_cursor=None)))

        factory = httpx.AsyncClient
        with patch.object(httpx, "AsyncClient", side_effect=lambda **opts:
                          factory(**opts, transport=httpx.MockTransport(read), trust_env=False)), \
                patch.object(sdk, "Metered", side_effect=lambda transport, *_: transport):
            async with sdk.public_client() as client:
                async def visit():
                    return await statement.catch_up(client, WALLET, None,
                        datetime.fromtimestamp(end, UTC).isoformat(), lambda: None, str(uuid4()))
                initial = await visit()
                self.assertEqual(initial.state.reason, "terminal")
                a, b = initial.rows
                self.assertNotEqual(a.reference, b.reference)
                self.assertEqual((a.amount_usdc, b.amount_usdc), ("0", "4.000001"))
                items[:] = [dict(second, outcome="Renamed", usdc_size="4.000002"), first]
                again = await visit()
                self.assertEqual([r.reference for r in again.rows], [b.reference, a.reference])
                items[:] = [second, dict(second, usdc_size="5")]
                self.assertEqual((await visit()).state.reason, "ambiguous")
                items[:] = [dict(first, outcome_index=999), dict(second, outcome_index=None)]
                self.assertEqual((await visit()).state.reason, "ambiguous")

    async def test_checkpoint_resumes_exact_window_and_a_correction_keeps_both_amounts(self):
        requests = []
        corrected = False
        end = 1797206500
        when = lambda value: datetime.fromtimestamp(value, UTC).isoformat()

        def read(request):
            params = request.url.params
            cursor = int(params.get("cursor", "0"))
            requests.append((cursor, int(params["start"]), int(params["end"])))
            if int(params["start"]) > end:
                return httpx.Response(200, json=dict(data=[], pagination=dict(has_more=False,next_cursor=None)))
            amount = "4.01" if cursor == 4 and corrected else "4.00"
            row = dict(proxy_wallet=WALLET, timestamp=end-10-cursor, transaction_hash="0x"+str(cursor+1)*64,
                       type="TRADE", condition_id="0x"+"2"*64, token_id="7", side="BUY", size="10",
                       usdc_size=amount, price="0.4", outcome="Yes", outcome_index=0, title="Test",slug="test")
            return httpx.Response(200, json=dict(data=[row], pagination=dict(has_more=cursor<4,
                next_cursor=str(cursor+1) if cursor<4 else None)))

        factory = httpx.AsyncClient
        with patch.object(httpx, "AsyncClient", side_effect=lambda **opts:
                          factory(**opts, transport=httpx.MockTransport(read), trust_env=False)), \
                patch.object(sdk, "Metered", side_effect=lambda transport, *_: transport):
            async def visit(prior, now):
                async with sdk.public_client() as client:
                    return await statement.catch_up(client,WALLET,prior,when(now),lambda: None,str(uuid4()))
            partial = await visit(None, end)
            self.assertEqual((partial.state.reason, len(partial.rows)), ("continuing", 4))
            stored = statement.Checkpoint.model_validate_json(partial.state.model_dump_json())
            complete = await visit(stored, end+10)
            self.assertEqual((complete.state.reason,len(complete.rows)), ("terminal",1))
            self.assertEqual(requests, [(i,1,end) for i in range(4)]+[(0,end+1,end+10),(4,1,end)])
            corrected = True
            complete.state.end = end+10  # Batch committed with the head covering the gap.
            resume = await visit(complete.state, end+20)
            revised = await visit(resume.state, end+30)
            self.assertEqual(requests[6:], [(i,end+10-86400,end+20) for i in range(4)]
                             + [(0,end+21,end+30),(4,end+10-86400,end+20)])
            self.assertEqual(complete.rows[-1].reference,revised.rows[-1].reference)
            self.assertEqual((complete.rows[-1].amount_usdc,revised.rows[-1].amount_usdc),("4.00","4.01"))
            with self.assertRaises(WorkspaceError):
                await visit(revised.state,end-1)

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
        trade.maker_orders[0].fee_rate_bps = None
        self.assertIsNone(next(statement.legs(trade,grant)).fee_rate_bps)
        trade.maker_orders = [leg("b", "other")]
        with self.assertRaises(WorkspaceError):
            list(statement.legs(trade, grant))
