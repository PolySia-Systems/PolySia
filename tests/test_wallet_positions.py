"""Position cursors originate in a bounded read for the same saved wallet."""

from collections import OrderedDict
from decimal import Decimal
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

from polymarket.errors import RequestRejectedError, TransportError
from polysia import discovery_data as data, wallet_positions as positions, watch_accounts
from polysia.workspace_http import WorkspaceError


class PositionPages(unittest.TestCase):
    def setUp(self):
        self.wallet = {"id":str(uuid4()), "address":"0x"+"1"*40}
        self.row = SimpleNamespace(asset_id="12", wallet=self.wallet["address"], status="OPEN",
                                   title="Market", outcome="Yes", current_size=Decimal("3.0000000000000000001"),
                                   current_value=Decimal("1E-24"))
        self.query = MagicMock()
        self.client = MagicMock()
        self.client.list_positions.return_value = self.query
        self.enterContext(patch.object(data, "_cache", OrderedDict()))
        session = AsyncMock()
        session.__aenter__.return_value = self.client
        self.enterContext(patch.object(data, "AsyncPublicClient", return_value=session))

    def first(self, items, following=None):
        self.query.first_page = AsyncMock(return_value=SimpleNamespace(items=items,next_cursor=following,limit_reached=False))
        return positions.position_page(self.wallet)

    def test_scoped_one_page_reads_and_exact_values(self):
        first = self.first([self.row], "from-provider")
        for wallet in (dict(self.wallet,id=str(uuid4())),dict(self.wallet,address="0x"+"2"*40)):
            with self.assertRaises(WorkspaceError) as invalid:
                positions.position_page(wallet, first["next_cursor"])
            self.assertEqual(invalid.exception.status,409)
        for cursor, status in (("invented",409),("",400),("x"*4097,400)):
            with self.assertRaises(WorkspaceError) as invalid:
                positions.position_page(self.wallet,cursor)
            self.assertEqual(invalid.exception.status,status)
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

    def test_bad_rows_do_not_issue_a_continuation(self):
        for change in ({"wallet":"0x"+"2"*40},{"status":"CLOSED"},{"current_size":Decimal("NaN")},
                       {"current_value":Decimal("-3")},{"current_value":Decimal("1e-10000")}):
            with self.subTest(change=change), self.assertRaises(WorkspaceError) as error:
                self.first([SimpleNamespace(**(vars(self.row)|change))],"unsafe")
            self.assertEqual(error.exception.status,502)
        for rows in ([self.row,self.row],[],[self.row]*16):
            with self.assertRaises(WorkspaceError):
                self.first(rows,"unsafe")
        with self.assertRaises(WorkspaceError) as rejected:
            positions.position_page(self.wallet,"unsafe")
        self.assertEqual(rejected.exception.status,409)

    def test_expired_cursor_is_replaced_on_immediate_restart(self):
        prefix = ("watch-positions",self.wallet["id"],self.wallet["address"])
        other = dict(self.wallet,id=str(uuid4()))
        self.first([self.row],"old")
        positions.position_page(other)
        self.query.from_cursor.return_value.first_page = AsyncMock(side_effect=RequestRejectedError("Expired",status=400))
        with self.assertRaises(WorkspaceError) as rejected:
            positions.position_page(self.wallet,"old")
        self.assertEqual(rejected.exception.status,409)
        self.assertFalse(data.issued_continuation(prefix,"old"))
        self.assertTrue(data.issued_continuation(("watch-positions",other["id"],other["address"]),"old"))
        # An outage cannot resurrect the invalidated issuer as a stale fallback.
        self.query.first_page = AsyncMock(side_effect=TransportError("Interrupted"))
        with self.assertRaises(WorkspaceError) as offline:
            positions.position_page(self.wallet)
        self.assertEqual(offline.exception.status,503)
        self.assertEqual(self.first([self.row],"new")["next_cursor"],"new")
        data.discard_rejected_continuation(prefix,"old")
        self.assertTrue(data.issued_continuation(prefix,"new"))
        self.query.from_cursor.return_value.first_page = AsyncMock(return_value=SimpleNamespace(
            items=[self.row],next_cursor=None,limit_reached=False))
        second = positions.position_page(self.wallet,"new")
        self.assertEqual((second["cursor"],second["more"]),("new",False))

    def test_removed_bookmark_during_read_rejects_receipt(self):
        for route in ("watch-view","watch-positions"):
            with self.subTest(route=route), patch.object(watch_accounts,"saved_wallet",side_effect=[dict(self.wallet),WorkspaceError(404,"Removed")]), \
                    patch.object(watch_accounts,"read_position_value",return_value={"usdc":"3"}), \
                    patch.object(watch_accounts,"position_page",return_value={"items":[]}), self.assertRaises(WorkspaceError) as error:
                watch_accounts.dispatch(route,{"id":self.wallet["id"]})
            self.assertEqual(error.exception.status,404)
