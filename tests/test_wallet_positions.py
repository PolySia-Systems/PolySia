"""Position cursors originate in a bounded read for the same saved wallet."""

from collections import OrderedDict
from decimal import Decimal
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

from polymarket.errors import RequestRejectedError, TransportError
from polymarket.models.gamma.market import Market
from polysia import discovery_data as data, wallet_positions as positions, watch_accounts
from polysia.errors import Failure, WorkspaceError


class PositionPages(unittest.TestCase):
    def setUp(self):
        self.wallet = {"id":str(uuid4()), "address":"0x"+"1"*40}
        self.row = SimpleNamespace(asset_id="12", wallet=self.wallet["address"], status="OPEN",
                                   title="Market", outcome="Yes", current_size=Decimal("3.0000000000000000001"),
                                   current_value=Decimal("1E-24"))
        self.query = MagicMock()
        self.query.from_cursor.return_value.first_page = AsyncMock(
            side_effect=AssertionError("Unissued position cursor reached the provider"))
        self.client = MagicMock()
        self.client.list_positions.return_value = self.query
        self.enterContext(patch.object(data, "_cache", OrderedDict()))
        session = AsyncMock()
        session.__aenter__.return_value = self.client
        self.enterContext(patch.object(data, "public_client", return_value=session))

    def first(self, items, following=None):
        self.query.first_page = AsyncMock(return_value=SimpleNamespace(items=items,next_cursor=following,limit_reached=False))
        return positions.position_page(self.wallet)

    def test_exact_market_rules_for_similar_positions_share_one_read_per_market(self):
        condition = "0x" + "a" * 64
        rows = [SimpleNamespace(**(vars(self.row) | {"slug": slug, "condition_id": cid, "asset_id": asset}))
                for slug, cid, asset in (("cup-final-1", condition, "12"), ("cup-final-2", "0x02" + "b"*60, "32"))]
        rows.append(SimpleNamespace(**(vars(self.row) | {"slug": "../absent", "asset_id": "51"})))
        page = self.first(rows)
        self.assertIsNone(page["items"][2]["market_identity"])
        self.client.get_market.assert_not_called()
        for i, row in enumerate(rows[:2]):
            identity = page["items"][i]["market_identity"]
            other_id = str(int(row.asset_id) + 1)
            rule = "Overtime counts." if i else "Excludes overtime."
            assets = [row.asset_id, other_id]
            market = Market.model_validate(dict(
                id=str(i+1), slug=row.slug, conditionId=row.condition_id, question="Cup final",
                version="v2" if i else None, description=rule, closed=True, outcomes=["Yes", "No"],
                clobTokenIds=["99", "98"] if i else assets, positionIds=assets if i else []))
            self.client.get_market = AsyncMock(return_value=market)
            result = positions.market_rules(identity)
            self.assertEqual((result["rules"], result["outcome"], result["closed"]), (rule, "Yes", True))
            self.assertEqual(result["source_url"], "https://gamma-api.polymarket.com/markets/slug/" + row.slug)
            self.assertEqual(result["condition_id"], row.condition_id + ("00" if i else ""))
            self.assertEqual(positions.market_rules(dict(identity, asset_id=other_id))["outcome"], "No")
            for wrong in (dict(identity, asset_id="99"), dict(identity, asset_id="22"),
                          dict(identity, condition_id="0x"+"c"*64)):
                with self.assertRaises(WorkspaceError) as mismatch:
                    positions.market_rules(wrong)
                self.assertEqual(mismatch.exception.kind, Failure.CONFLICT)
            self.client.get_market.assert_awaited_once_with(slug=row.slug)

    def test_unavailable_market_and_invalid_selectors_preserve_position(self):
        identity = {"slug": "closed-final", "condition_id": "0x"+"1"*64, "asset_id": "12"}
        self.client.get_market = AsyncMock(side_effect=RequestRejectedError("removed", status=404))
        with self.assertRaises(WorkspaceError) as rejected:
            positions.market_rules(dict(identity, slug="a/b"))
        self.assertEqual(rejected.exception.kind, Failure.INVALID)
        self.client.get_market.assert_not_awaited()
        with self.assertRaises(WorkspaceError) as missing:
            positions.market_rules(identity)
        self.assertEqual(missing.exception.kind, Failure.ABSENT)
        self.assertEqual(self.first([self.row])["items"][0]["asset_id"], "12")

    def test_scoped_one_page_reads_and_exact_values(self):
        first = self.first([self.row], "from-provider")
        for wallet in (dict(self.wallet,id=str(uuid4())),dict(self.wallet,address="0x"+"2"*40)):
            with self.assertRaises(WorkspaceError) as invalid:
                positions.position_page(wallet, first["next_cursor"])
            self.assertEqual(invalid.exception.kind,Failure.CONFLICT)
        with self.assertRaises(WorkspaceError) as invalid:
            positions.position_page(self.wallet, "invented")
        self.assertEqual(invalid.exception.kind, Failure.CONFLICT)
        self.client.list_positions.assert_called_once_with(user=self.wallet["address"],status="OPEN",page_size=15)
        # The provider OPEN filter includes unredeemed, settled holdings.
        second = SimpleNamespace(items=[SimpleNamespace(**(vars(self.row)|{"status":"REDEEMABLE"}))],
                                 next_cursor=None,limit_reached=True)
        self.query.from_cursor.return_value.first_page = AsyncMock(return_value=second)
        result = positions.position_page(self.wallet,"from-provider")
        self.query.from_cursor.assert_called_once_with("from-provider")
        self.assertEqual(result["cursor"],"from-provider")
        self.assertTrue(result["limit_reached"])
        self.assertFalse(result["more"])
        self.assertEqual(result["items"][0]["status"],"REDEEMABLE")
        self.assertEqual(result["items"][0]["shares"],"3.0000000000000000001")
        self.assertEqual(result["items"][0]["value_usdc"],"0."+"0"*23+"1")
        self.assertEqual(self.client.list_positions.call_count,2)
        self.assertEqual(positions.position_page(self.wallet,"from-provider"),result)
        self.assertEqual(self.client.list_positions.call_count,2)

    def test_position_cursor_bounds_and_provider_progress(self):
        for cursor in (False, "", "a b", "\x1f", "\x7f", "\u00e9", "x"*4097):
            with self.subTest(cursor=cursor):
                with self.assertRaises(WorkspaceError) as invalid:
                    positions.position_page(self.wallet, cursor)
                self.assertEqual(invalid.exception.kind, Failure.INVALID)
                with self.assertRaises(WorkspaceError) as incompatible:
                    self.first([self.row], cursor)
                self.assertEqual(incompatible.exception.kind, Failure.INCOMPATIBLE)
        cursor = "!" + "~"*4095
        self.assertEqual(self.first([self.row], cursor)["next_cursor"], cursor)
        for following, ceiling in ((cursor, False), ("!", True)):
            self.query.from_cursor.return_value.first_page = AsyncMock(return_value=SimpleNamespace(
                items=[self.row], next_cursor=following, limit_reached=ceiling))
            with self.assertRaises(WorkspaceError) as invalid:
                positions.position_page(self.wallet, cursor)
            self.assertEqual(invalid.exception.kind, Failure.INCOMPATIBLE)
        self.query.from_cursor.assert_called_with(cursor)

    def test_shared_cursor_grant_expires_from_original_read(self):
        other = dict(self.wallet, id=str(uuid4()))
        with patch.object(data, "monotonic", return_value=100):
            self.first([self.row], "!")
        with patch.object(data, "monotonic", return_value=101):
            self.assertEqual(positions.position_page(other)["next_cursor"], "!")
        with patch.object(data, "monotonic", return_value=101 + data.MAX_STALE_SECONDS):
            for wallet in (self.wallet, other):
                with self.assertRaises(WorkspaceError) as expired:
                    positions.position_page(wallet, "!")
                self.assertEqual(expired.exception.kind, Failure.CONFLICT)
        self.client.list_positions.assert_called_once()
        self.query.from_cursor.assert_not_called()

    def test_profile_and_saved_wallet_share_only_the_public_first_read(self):
        from polysia.discovery_detail import public_detail
        saved = self.first([self.row], "continue")
        profile = public_detail("predictions", self.wallet["address"], "positions", None)
        self.assertEqual(self.client.list_positions.call_count, 1)
        self.assertEqual(profile["observed_at"], saved["observed_at"])
        self.assertNotIn("market_identity", profile["rows"][0])
        scoped = public_detail("predictions", self.wallet["address"], "positions", None, position_identity=True)
        for row, item in zip(scoped["rows"], saved["items"], strict=True):
            self.assertEqual((row["asset_id"], row["market_identity"]), (item["asset_id"], item["market_identity"]))
        self.assertEqual(profile["rows"][0]["value"], saved["items"][0]["shares"])
        self.assertEqual(saved["wallet_id"], self.wallet["id"])
        with self.assertRaises(WorkspaceError):
            positions.position_page(dict(self.wallet, id=str(uuid4())), "continue")

    def test_activity_preserves_source_kind_side_time_and_wallet_scope(self):
        from datetime import UTC, datetime
        from polysia.discovery_detail import public_detail

        address = self.wallet["address"]
        when = datetime(2026, 12, 1, tzinfo=UTC)
        trade = SimpleNamespace(wallet=address, timestamp=when, type="TRADE", side="BUY", title="Example")
        redeem = SimpleNamespace(wallet=address, timestamp=when, type="REDEEM", side=None)
        self.client.list_activity.return_value.first_page = AsyncMock(return_value=SimpleNamespace(
            items=[trade, redeem], next_cursor="next", limit_reached=False))
        page = public_detail("predictions", address, "activity", None)
        self.assertEqual((page["address"], page["next_cursor"]), (address, "next"))
        self.assertEqual([(row["event_kind"], row["action"], row["at"]) for row in page["rows"]],
                         [("TRADE", "BUY", when.isoformat()), ("REDEEM", "REDEEM", when.isoformat())])
        with self.assertRaises(WorkspaceError):
            public_detail("predictions", "0x"+"2"*40, "activity", None)

        def fills(params, *, path):
            self.assertEqual((params, path), ({"address":address}, "fills"))
            return {"data":[dict(instrument_id="5", timestamp=int(when.timestamp()*1000), price="0.5",
                                 side="sell")], "more":False}

        with patch("polysia.perps.public_info", side_effect=fills):
            perps = public_detail("perps", address, "activity", None)
        self.assertEqual((perps["rows"][0]["event_kind"], perps["rows"][0]["action"], perps["rows"][0]["at"]),
                         ("fill", "sell", when.isoformat()))

    def test_wallet_history_shares_the_observation_and_preserves_family_values(self):
        from datetime import UTC, datetime
        from polysia.discovery_detail import public_detail
        address = self.wallet["address"]
        point = SimpleNamespace(timestamp=datetime(2026, 12, 1, tzinfo=UTC),
                                realized_pnl=Decimal("3.10000000000001"), realized_combo_pnl=Decimal("-1.09"))
        series = SimpleNamespace(wallet=address, interval="1m", fidelity="1d", points=[point], source_fidelity="1d")
        self.client.get_user_pnl = AsyncMock(return_value=series)
        first = public_detail("predictions", address, "history", None)
        second = public_detail("combos", address, "history", None)
        self.client.get_user_pnl.assert_awaited_once_with(user=address, interval="1m", fidelity="1d")
        self.assertEqual(first["observed_at"], second["observed_at"])
        self.assertEqual(first["rows"][0]["value"], "3.10000000000001")
        self.assertEqual(second["rows"][0]["value"], "-1.09")
        self.assertIn("including Combos", first["coverage"])
        self.assertIn("Combos only", second["coverage"])

    def test_partial_activity_keeps_attributable_unknown_kinds_and_issued_cursor(self):
        from polymarket.models.data.activity import parse_activity
        from polysia.discovery_detail import public_detail

        address = self.wallet["address"]
        row = dict(proxy_wallet=address, timestamp=1796896617, type="NEW_LIFECYCLE")
        query = self.client.list_activity.return_value
        query.first_page = AsyncMock(return_value=SimpleNamespace(items=[
            parse_activity(row), parse_activity(dict(type="UNATTRIBUTED", timestamp=1796896617)),
            parse_activity(dict(proxy_wallet=address, timestamp=1796896617)),
            parse_activity(dict(proxy_wallet=address, type="UNDATED"))], next_cursor="next tie", limit_reached=False))
        page = public_detail("predictions", address, "activity", None)
        self.assertEqual([(r["event_kind"], r["at"]) for r in page["rows"]],
                         [("NEW_LIFECYCLE","2026-12-10T09:56:57+00:00"),("UNDATED",None)])
        self.assertEqual((page["address"],page["next_cursor"]), (address,"next tie"))
        self.assertIn("(2)", page["reason"])
        query.from_cursor.return_value.first_page = AsyncMock(return_value=SimpleNamespace(
            items=[parse_activity(row)], next_cursor=None, limit_reached=False))
        next_page = public_detail("predictions", address, "activity", "next tie")
        query.from_cursor.assert_called_once_with("next tie")
        self.assertEqual(next_page["rows"],page["rows"][:1])

    def test_perps_rejects_malformed_fills_and_keeps_mixed_page_positions(self):
        from polysia.discovery_detail import public_detail
        address = self.wallet["address"]
        good = dict(timestamp=1796896617123, instrument_id=7, side="buy", price="1.25")
        bad = [good|change for change in (dict(timestamp=True),dict(timestamp=-1),dict(timestamp=1.5),
               dict(timestamp=10**30),dict(side=None),dict(side=""),dict(instrument_id=None),
               dict(instrument_id=True),dict(price=None),dict(price=False),dict(price="-1"))]
        def fetch(params, *, path):
            self.assertEqual((params["address"],path),(address,"fills"))
            if params.get("cursor")=="after-invalid":
                return dict(data=[good,*bad,good|dict(side="sell")],more=False)
            return dict(data=bad, more=True, cursor="after-invalid")
        self.enterContext(patch("polysia.perps.public_info", side_effect=fetch))
        page=public_detail("perps",address,"activity",None)
        self.assertEqual((page["rows"],page["next_cursor"]),([],"after-invalid"))
        self.assertIn(f"({len(bad)})",page["reason"])
        mixed=public_detail("perps",address,"activity",page["next_cursor"])
        self.assertEqual([(r["action"],r["at"],r["market"]) for r in mixed["rows"]],
                         [(s,"2026-12-10T09:56:57.123000+00:00","7") for s in ("buy","sell")])
        self.assertIn(f"({len(bad)})",mixed["reason"])

    def test_fill_continuations_are_transportable_or_null(self):
        from polysia.discovery_detail import public_detail
        fill = dict(timestamp=1796896617123,instrument_id=7,side="buy",price="0.5")
        for more, cursor in ((False,0),(False,""),(True,False),(True,"next\npage"),(True,"\x7f"),(True,"a"*4097)):
            with self.subTest(more=more,cursor=cursor), self.assertRaises(WorkspaceError) as failed:
                with patch("polysia.perps.public_info", return_value=dict(data=[fill],more=more,cursor=cursor)):
                    public_detail("perps",self.wallet["address"],"activity",None)
            self.assertEqual(failed.exception.kind,Failure.INCOMPATIBLE)

    def test_retry_incompatible_history_preserves_the_other_family_during_an_outage(self):
        from datetime import UTC, datetime
        from polysia.discovery_detail import public_detail

        def series(address, predictions, combos):
            point = SimpleNamespace(timestamp=datetime(2026, 12, 1, tzinfo=UTC),
                                    realized_pnl=predictions, realized_combo_pnl=combos)
            return SimpleNamespace(wallet=address, interval="1m", fidelity="1d", points=[point], source_fidelity="1d")

        for failed, good, digit in (("predictions", "combos", "1"), ("combos", "predictions", "2")):
            with self.subTest(failed=failed):
                address = "0x" + digit * 40
                initial = [Decimal("-1.09")] * 2
                initial[int(failed == "combos")] = Decimal("1e129")
                self.client.get_user_pnl = AsyncMock(side_effect=[
                    series(address, *initial), TransportError("Unavailable"),
                    series(address, Decimal("3.25"), Decimal("3.25"))])
                first = public_detail(good, address, "history", None)
                with self.assertRaises(WorkspaceError) as rejected:
                    public_detail(failed, address, "history", None)
                self.assertEqual(rejected.exception.kind, Failure.INCOMPATIBLE)
                with self.assertRaises(WorkspaceError) as offline:
                    public_detail(failed, address, "history", None)
                self.assertEqual(offline.exception.kind, Failure.UNAVAILABLE)
                self.assertEqual(offline.exception.reason, "provider_unavailable")
                sibling = public_detail(good, address, "history", None)
                self.assertEqual(first, sibling)
                self.assertFalse(sibling["stale"])
                self.assertEqual(sibling["rows"][0]["value"], "-1.09")
                corrected = public_detail(failed, address, "history", None)
                self.assertEqual(corrected["rows"][0]["value"], "3.25")
                self.assertEqual(self.client.get_user_pnl.await_count, 3)

    def test_shared_provider_failure_preserves_each_callers_stale_history(self):
        from concurrent.futures import Future, ThreadPoolExecutor
        from threading import Event
        from time import monotonic

        key = ("wallet-pnl", self.wallet["address"], "1m", "1d", None)
        data._cache[key] = (monotonic() - 70, {
            "points": [], "observed_at": "2026-12-01T00:00:00Z", "stale": False,
            "retry_projections": frozenset({"predictions"})})
        entered, joined = Event(), Event()

        class ObservedFlight(Future):
            def result(self, timeout=None):
                joined.set()
                return super().result(timeout)

        async def offline(_):
            entered.set()
            self.assertTrue(joined.wait(5))
            raise TransportError("Unavailable")

        with patch.object(data, "Future", ObservedFlight), ThreadPoolExecutor(2) as pool:
            first = pool.submit(data.public_read, key, offline, projection="predictions")
            self.assertTrue(entered.wait(5))
            second = pool.submit(data.public_read, key, offline, projection="combos")
            with self.assertRaises(WorkspaceError) as failed:
                first.result(timeout=6)
            self.assertEqual(failed.exception.kind, Failure.UNAVAILABLE)
            result = second.result(timeout=6)
            self.assertTrue(result["stale"])
            self.assertEqual(result["observed_at"], "2026-12-01T00:00:00Z")

    def test_bad_rows_do_not_issue_a_continuation(self):
        for change in ({"wallet":"0x"+"2"*40},{"status":"CLOSED"},{"current_size":Decimal("NaN")},
                       {"current_value":Decimal("-3")},{"current_value":Decimal("1e-10000")}):
            with self.subTest(change=change), self.assertRaises(WorkspaceError) as error:
                self.first([SimpleNamespace(**(vars(self.row)|change))],"unsafe")
            self.assertEqual(error.exception.kind,Failure.INCOMPATIBLE)
        for rows in ([self.row,self.row],[],[self.row]*16):
            with self.assertRaises(WorkspaceError):
                self.first(rows,"unsafe")
        with self.assertRaises(WorkspaceError) as rejected:
            positions.position_page(self.wallet,"unsafe")
        self.assertEqual(rejected.exception.kind,Failure.CONFLICT)

    def test_expired_cursor_is_replaced_on_immediate_restart(self):
        prefix = ("watch-positions",self.wallet["id"],self.wallet["address"])
        other = dict(self.wallet,id=str(uuid4()))
        self.first([self.row],"old")
        positions.position_page(other)
        self.query.from_cursor.return_value.first_page = AsyncMock(side_effect=RequestRejectedError("Expired",status=400))
        with self.assertRaises(WorkspaceError) as rejected:
            positions.position_page(self.wallet,"old")
        self.assertEqual(rejected.exception.kind,Failure.CONFLICT)
        self.assertFalse(data.issued_continuation(prefix,"old"))
        self.assertTrue(data.issued_continuation(("watch-positions",other["id"],other["address"]),"old"))
        # An outage cannot resurrect the invalidated issuer as a stale fallback.
        self.query.first_page = AsyncMock(side_effect=TransportError("Interrupted"))
        with self.assertRaises(WorkspaceError) as offline:
            positions.position_page(self.wallet)
        self.assertEqual(offline.exception.kind,Failure.UNAVAILABLE)
        self.assertEqual(self.first([self.row],"new")["next_cursor"],"new")
        data.discard_rejected_continuation(prefix,"old")
        self.assertTrue(data.issued_continuation(prefix,"new"))
        self.query.from_cursor.return_value.first_page = AsyncMock(return_value=SimpleNamespace(
            items=[self.row],next_cursor=None,limit_reached=False))
        second = positions.position_page(self.wallet,"new")
        self.assertEqual((second["cursor"],second["more"]),("new",False))

    def test_removed_bookmark_during_read_rejects_receipt(self):
        for route in ("watch-view","watch-positions"):
            with self.subTest(route=route), patch.object(watch_accounts,"saved_wallet",side_effect=[dict(self.wallet),WorkspaceError(Failure.ABSENT,"Removed")]), \
                    patch.object(watch_accounts,"read_position_value",return_value={"usdc":"3"}), \
                    patch.object(watch_accounts,"position_page",return_value={"items":[]}), self.assertRaises(WorkspaceError) as error:
                (watch_accounts.report if route == "watch-view" else watch_accounts.positions)({"id":self.wallet["id"]})
            self.assertEqual(error.exception.kind,Failure.ABSENT)
