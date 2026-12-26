"""Watch-only value uses canonical bookmarks and a bounded, timestamped public read."""

import asyncio
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from tests.qa_database import database_enabled
from threading import Event
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from polymarket.errors import UnexpectedResponseError
from polysia import discovery_data as data, wallet_bookmarks as bookmarks, watch_accounts as watch
from polysia.errors import Failure, WorkspaceError


def member(i):
    return {"id":str(i), "address":"0x"+f"{i:040x}", "label":str(i)}


def quote(amount, age=0, stale=False):
    stamp = datetime.now(UTC) - timedelta(seconds=age)
    return {"usdc":amount, "observed_at":stamp.isoformat(), "stale":stale}


class Overview(unittest.TestCase):
    def read(self, wallets, results, current=None):
        def read(address):
            return results[address]
        with patch.object(watch, "list_wallets", side_effect=[wallets, wallets if current is None else current]), \
                patch.object(watch, "read_position_value", side_effect=read) as reads:
            result = watch.overview()
        return result, reads

    def test_exact_value_coverage_staleness_zero_and_deferred(self):
        members = [member(i) for i in range(1, 6)]
        results = {m["address"]:v for m, v in zip(members, [quote("0"), quote("2.0000000000000000001"),
                   quote("900", age=61), {"unavailable":True, "temporary":False}])}
        v, reads = self.read(members[::-1], results)
        self.assertEqual(reads.call_count, 4)
        self.assertEqual(v["subtotal_usdc"], "2.0000000000000000001")
        self.assertEqual(v["fresh_count"], 2)
        self.assertEqual(v["wallet_count"], 5)
        self.assertFalse(v["complete"])
        self.assertEqual([row["status"] for row in v["wallets"]], ["deferred", "incompatible", "stale", "fresh", "fresh"])
        all_fresh, _ = self.read(members[:2], results)
        self.assertTrue(all_fresh["complete"])
        self.assertEqual(all_fresh["currency"], "USDC")
        zero, _ = self.read(members[:1], results)
        self.assertTrue(zero["complete"])
        self.assertEqual(zero["subtotal_usdc"], "0")
        empty, _ = self.read([], {})
        self.assertFalse(empty["complete"])
        self.assertIsNone(empty["subtotal_usdc"])
        for bad in [quote("2", stale=True), {"unavailable":True, "temporary":True}]:
            missing, _ = self.read(members[:1], {members[0]["address"]:bad})
            self.assertFalse(missing["complete"])
            self.assertIsNone(missing["subtotal_usdc"])

    def test_second_group_completes_only_with_unexpired_cached_rows(self):
        from collections import OrderedDict
        members = [member(i) for i in range(1, 6)]
        calls = []
        epoch = data.monotonic()
        def priced(address):
            async def provider(_):
                calls.append(address)
                return {"usdc":"1.2"}
            return data.public_read(("watch", "portfolio", address), provider)
        with patch.object(data, "_cache", OrderedDict()), patch.object(watch, "list_wallets", return_value=members), \
                patch.object(watch, "read_position_value", side_effect=priced):
            first = watch.overview()
            self.assertEqual((first["page"], first["pages"], first["fresh_count"]), (1, 2, 4))
            next_page = watch.overview(2)
            self.assertEqual(next_page["fresh_count"], 5)
            self.assertTrue(next_page["complete"])
            self.assertEqual(next_page["subtotal_usdc"], "6.0")
            self.assertCountEqual(calls, [w["address"] for w in members])
            with patch.object(data, "monotonic", return_value=epoch + 121):
                expired = watch.overview(2)
                self.assertFalse(expired["complete"])
                self.assertEqual(expired["subtotal_usdc"], "1.2")
                self.assertEqual(expired["fresh_count"], 1)
        for page in ("0", "-1", "abc", "100000000"):
            from polysia.api.wallets import Directory
            with self.assertRaises(ValueError):
                Directory(overview="1", page=page)

    def test_mutation_during_read_relabels_and_discards_removed_or_readded_values(self):
        a,b,c = [member(i) for i in range(1,4)]
        current = [dict(a, label="Renamed"), dict(b, id="replacement"), c]
        v, _ = self.read([a,b], {a["address"]:quote("2"), b["address"]:quote("99")}, current)
        self.assertEqual([w["status"] for w in v["wallets"]], ["fresh", "deferred", "deferred"])
        self.assertEqual(v["wallets"][0]["label"], "Renamed")
        self.assertEqual(v["subtotal_usdc"], "2")
        self.assertEqual(v["wallet_count"], 3)
        self.assertEqual([w["id"] for w in v["wallets"]], [a["id"], "replacement", c["id"]])

    def test_concurrent_overview_defers_during_existing_provider_batch(self):
        from concurrent.futures import ThreadPoolExecutor
        a = member(1)
        entered, release = Event(), Event()
        def waiting(address):
            entered.set()
            assert release.wait(5)
            return quote("0")
        with patch.object(watch, "list_wallets", return_value=[a]), patch.object(watch, "read_position_value", side_effect=waiting):
            with ThreadPoolExecutor(max_workers=1) as pool:
                earlier = pool.submit(watch.overview)
                try:
                    self.assertTrue(entered.wait(4))
                    with self.assertRaises(WorkspaceError) as busy:
                        watch.overview()
                    self.assertEqual(busy.exception.kind, Failure.UNAVAILABLE)
                finally:
                    release.set()
                self.assertTrue(earlier.result()["complete"])

    def test_shared_provider_field_contract_and_cache_identity(self):
        address = member(1)["address"]
        for wallet, val, valid in ((address, "0.001",True), (member(2)["address"],"0",False),
                                  (address,"NaN",False), (address,"-2",False)):
            async def provider(*, user):
                self.assertEqual(user, address)
                return SimpleNamespace(wallet=wallet, value=Decimal(val))
            def capture(key, operation):
                self.assertEqual(key, ("watch", "portfolio", address))
                return asyncio.run(operation(SimpleNamespace(get_portfolio_value=provider)))
            with self.subTest(wallet=wallet, value=val), patch.object(data, "public_read", side_effect=capture):
                if valid:
                    self.assertEqual(watch.read_position_value(address), {"usdc":"0.001"})
                else:
                    with self.assertRaises(UnexpectedResponseError):
                        watch.read_position_value(address)

    @unittest.skipUnless(database_enabled("POLYSIA_TEST_DATABASE"), "requires isolated PostgreSQL")
    def test_lost_bookmark_replies_are_reconciled_by_identity(self):
        from http.client import HTTPConnection
        import json
        from uuid import uuid4
        from tests.test_owner_backup import readiness_server, request

        address = "0x" + uuid4().hex + "00000000"
        create = dict(id=str(uuid4()), address=address, label="Original")
        with readiness_server() as port:
            def drop_reply(path, body):
                client = HTTPConnection("127.0.0.1", port, timeout=5)
                try:
                    headers = {"Content-Type": "application/json", "Origin": f"http://127.0.0.1:{port}"}
                    client.request("POST", path, json.dumps(body), headers)
                    # The handler has committed. Discard its reply before reading the receipt.
                    client.getresponse().close()
                finally:
                    client.close()

            def readback():
                status, raw = request(port, "/api/watched")
                self.assertEqual(status, 200)
                return [w for w in json.loads(raw)["wallets"] if w["address"] == address]

            drop_reply("/api/watch", create)
            original = dict(create, revision=1)
            self.assertEqual(readback(), [original])
            self.assertEqual(request(port, "/api/watch", create)[0], 409)
            self.assertEqual(readback(), [original])

            rename = dict(original, label="Renamed")
            drop_reply("/api/watch", rename)
            renamed = dict(rename, revision=2)
            self.assertEqual(readback(), [renamed])
            self.assertEqual(request(port, "/api/watch", rename)[0], 409)
            self.assertEqual(readback(), [renamed])

            remove = dict(id=create["id"], address=address, revision=2)
            drop_reply("/api/unwatch", remove)
            self.assertEqual(readback(), [])
            replacement = dict(create, id=str(uuid4()))
            self.assertEqual(request(port, "/api/watch", replacement)[0], 200)
            status, body = request(port, "/api/unwatch", remove)
            self.assertEqual(status, 200)
            self.assertEqual(json.loads(body), {"removed": False})
            self.assertEqual(readback(), [dict(replacement, revision=1)])
            self.assertEqual(request(port, "/api/unwatch", dict(remove, id=replacement["id"], revision=1))[0], 200)

    @unittest.skipUnless(database_enabled("POLYSIA_TEST_DATABASE"), "requires isolated PostgreSQL")
    def test_canonical_readd_and_rename_count_once(self):
        from uuid import uuid4
        address = "0x" + uuid4().hex + "abcdef00"
        from polysia.wallet_models import CreateBookmark, RenameBookmark, RemoveBookmark
        from concurrent.futures import ThreadPoolExecutor
        create = CreateBookmark(id=str(uuid4()), address=address, label="Temporary overview")
        a = bookmarks.create_wallet(create)
        change = RenameBookmark(**dict(a, address="0x"+address[2:].upper(), label="Renamed overview"))
        with ThreadPoolExecutor(2) as pool:
            futures = [pool.submit(bookmarks.rename_wallet, change) for _ in range(2)]
        self.assertEqual(sum(isinstance(f.exception(), WorkspaceError) for f in futures), 1)
        b = next(f.result() for f in futures if not f.exception())
        c = bookmarks.rename_wallet(RenameBookmark(**dict(b, label=a["label"])))
        self.assertEqual(c["revision"], 3)
        def removal(row):
            return RemoveBookmark(**{k:row[k] for k in ("id", "address", "revision")})
        with self.assertRaises(WorkspaceError):
            bookmarks.remove_wallet(removal(a))
        self.assertTrue(bookmarks.remove_wallet(removal(c))["removed"])
        with self.assertRaises(WorkspaceError):
            bookmarks.create_wallet(create)
        new = bookmarks.create_wallet(create.model_copy(update={"id":str(uuid4())}))
        self.assertFalse(bookmarks.remove_wallet(removal(c))["removed"])
        with self.assertRaises(WorkspaceError):
            bookmarks.rename_wallet(change)
        self.assertIn(new, bookmarks.list_wallets())
        self.assertTrue(bookmarks.remove_wallet(removal(new))["removed"])
