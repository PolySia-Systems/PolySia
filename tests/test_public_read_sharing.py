import asyncio
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack, contextmanager
from decimal import Decimal
from tests.qa_database import database_enabled
from threading import Barrier
from types import SimpleNamespace
import unittest
from polymarket.errors import RateLimitError
from unittest.mock import AsyncMock, MagicMock, patch

from polymarket import AsyncPublicClient
from polysia import discovery_data, explore, foundation, public_books, public_sdk, shadow_public
from polysia.strategy_policy import EXIT_ON_LATER_SALE, HOLD_TO_RESOLUTION
from polysia.shadow_report import report
from polysia.clock import now_ms
from polysia.shadow_store import create
from tests.test_shadow_burst import LEADER, feed


@contextmanager
def overlapping_buys(*, ask_only=False):
    """Two distinct production SDK clients and loops, one controlled public trade."""
    data = feed(21)
    trade = asyncio.run(data.list_activity(page_size=64).first_page()).items[0]
    ready = Barrier(2)

    async def enter(client):
        ready.wait(timeout=5)
        return client

    async def page():
        await asyncio.sleep(.2)
        return SimpleNamespace(items=[trade], next_cursor=None, limit_reached=False)

    def delayed(method):
        async def read(**query):
            await asyncio.sleep(.2)
            result = await method(**query)
            if ask_only and method is data.get_order_book:
                result.bids = []
            return result
        return AsyncMock(side_effect=read)

    activity = MagicMock(return_value=SimpleNamespace(first_page=page))
    market = delayed(data.get_market)
    book = delayed(data.get_order_book)
    with ExitStack() as stack:
        for name, impl in (("__aenter__", enter), ("list_activity", activity),
                           ("get_market", market), ("get_order_book", book),
                           ("get_resolutions", AsyncMock(return_value=()))):
            stack.enter_context(patch.object(AsyncPublicClient, name, impl))
        yield activity, market, book


class WorkerConnections(unittest.TestCase):
    async def read(self, error=None):
        async with public_sdk.borrowed(public_sdk.public_client) as client:
            if error:
                raise error
            return asyncio.get_running_loop(), client

    def test_scoped_reuse_failure_and_close(self):
        clients = []
        def create():
            client = MagicMock(close=AsyncMock())
            clients.append(client)
            return client
        with patch.object(public_sdk, "public_client", create):
            with public_sdk.worker_connections():
                loop, client = public_sdk.protected_read(self.read())
                for _ in range(4):
                    self.assertEqual(public_sdk.protected_read(self.read()), (loop,client))
                self.assertEqual(clients, [client])
                with public_sdk.current.set((loop,client)):
                    other_loop, other = asyncio.run(self.read())
                    self.assertIsNot(loop,other_loop)
                    self.assertIsNot(client,other)
                for error in (public_sdk.TransportError, asyncio.CancelledError):
                    before = len(clients)
                    with self.assertRaises(error):
                        public_sdk.protected_read(self.read(error("lost")))
                    self.assertEqual(len(clients),before)
                    client.close.assert_awaited_once()
                    _,client = public_sdk.protected_read(self.read())
                    self.assertEqual(len(clients),before+1)
            self.assertTrue(loop.is_closed())
            client.close.assert_awaited_once()
            with public_sdk.worker_connections():
                new_loop,new = public_sdk.protected_read(self.read())
                self.assertIsNot(new_loop,loop)
                self.assertIsNot(new,client)
            new.close.assert_awaited_once()

    def test_partial_shadow_read_retains_resolution_and_replaces_only_failed_transport(self):
        facts = {"holding": {"status": "unavailable"}}
        failures = public_sdk.TransportError("lost"), ValueError("invalid")
        activity = AsyncMock(side_effect=[*failures, ([], False)])
        settlement = AsyncMock(return_value=([], facts))
        first, second = (MagicMock(close=AsyncMock()) for _ in range(2))
        with (patch.object(public_sdk, "public_client", side_effect=[first, second]) as create,
              patch.object(shadow_public, "public_client", create),
              patch.object(shadow_public, "activity_rows", activity),
              patch.object(shadow_public, "resolved_holdings", settlement)):
            with public_sdk.worker_connections():
                for cause in failures:
                    with self.assertRaises(shadow_public.ActivityUnavailable) as raised:
                        public_sdk.protected_read(shadow_public.fetch({}, 0, {}))
                    self.assertIs(raised.exception.resolutions, facts)
                    self.assertIs(raised.exception.__cause__, cause)
                    first.close.assert_awaited_once()
                self.assertEqual(public_sdk.protected_read(shadow_public.fetch({}, 0, {}))[3], facts)
                self.assertEqual([call.args[0] for call in activity.await_args_list], [first, second, second])
                self.assertEqual((settlement.await_count, create.call_count), (3, 2))
                second.close.assert_not_awaited()
            second.close.assert_awaited_once()

    def test_parallel_workers_keep_separate_loop_and_client(self):
        gate = Barrier(2,timeout=5)
        def read(_):
            with public_sdk.worker_connections():
                gate.wait()
                return public_sdk.protected_read(self.read())
        with ThreadPoolExecutor(2) as pool:
            (first,a),(second,b) = pool.map(read,range(2))
        self.assertIsNot(first,second)
        self.assertIsNot(a,b)
        self.assertTrue(first.is_closed() and second.is_closed())


class SharedReceipts(unittest.TestCase):
    def test_two_polling_threads_receive_one_page_market_and_book_per_round(self):
        floor = now_ms() - 15000
        def fetch(policy):
            return asyncio.run(shadow_public.fetch(dict(leader=LEADER, policy=policy), floor, {}))[0][0]

        with overlapping_buys() as (activity, market, book), ThreadPoolExecutor(2) as pool:
            previous = 0
            for attempt in (1, 2):
                a, b = pool.map(fetch, (1, 3))
                self.assertEqual((activity.call_count, market.await_count, book.await_count), (attempt,) * 3)
                self.assertGreater(a["activity_arrival_ms"], previous)
                self.assertEqual(a["activity_arrival_ms"], b["activity_arrival_ms"])
                self.assertEqual(a["book"]["received_ms"], b["book"]["received_ms"])
                self.assertEqual(a["id"], b["id"])
                self.assertIsNot(a, b)
                self.assertIsNot(a["book"], b["book"])
                previous = a["activity_arrival_ms"]


class ShortlistReceipts(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict(discovery_data._cache, clear=True))

    def test_simultaneous_policies_share_reads_but_decide_and_record_separately(self):
        def assess(policy):
            body = dict(addresses=[LEADER], budget_usd="50", entry_usd="2.02", policy=policy)
            return explore.shortlist(body, illustrations=True)["results"][0]

        def record(evidence, kind):
            self.assertEqual(kind, "budget")
            return evidence["policy"]

        policies = (HOLD_TO_RESOLUTION, EXIT_ON_LATER_SALE)
        with overlapping_buys(ask_only=True) as (activity, market, book), ThreadPoolExecutor(2) as pool, \
                patch.object(explore, "capture_if_available", side_effect=record) as capture:
            hold, sale = pool.map(assess, policies)
        self.assertEqual((activity.call_count, market.await_count, book.await_count), (1, 1, 1))
        self.assertEqual(capture.call_count, 2)
        self.assertEqual((hold["observation_id"], sale["observation_id"]), policies)
        self.assertEqual((hold["status"], sale["status"]), ("insufficient_evidence", "observed_fit"))
        self.assertIsNone(hold["entry_quote"])
        self.assertEqual(sale["entry_quote"]["reserve_usd"], "2.020000")
        self.assertEqual(hold["sample"]["trade_at"], sale["sample"]["trade_at"])
        self.assertEqual(hold["sample"]["book"], sale["sample"]["book"])
        self.assertIsNot(hold["sample"]["book"], sale["sample"]["book"])

    def test_completed_policy_samples_keep_separate_clocks_through_backoff(self):
        client = feed(21)
        with patch.object(discovery_data, "public_client", return_value=client), \
                patch.object(discovery_data, "monotonic", return_value=100) as clock:
            hold = explore.market_sample(LEADER, HOLD_TO_RESOLUTION)
            # The first policy's 60 s cache can outlive the 30 s decision limit.
            clock.return_value += 30.001
            sale = explore.market_sample(LEADER, EXIT_ON_LATER_SALE)
            self.assertEqual(client.list_activity.call_count, 2)
            clock.return_value += 61
            with patch.object(client, "list_activity", side_effect=RateLimitError("busy", retry_after=60)) as limited:
                for policy, original in ((HOLD_TO_RESOLUTION, hold), (EXIT_ON_LATER_SALE, sale)):
                    stale = explore.market_sample(LEADER, policy)
                    self.assertEqual(stale, dict(original, stale=True))
                    self.assertEqual(explore.evaluate_sample(stale, "2.02", policy, now_ms())[0], "insufficient_evidence")
                self.assertEqual(limited.call_count, 2)
            clock.return_value += 61
            self.assertFalse(explore.market_sample(LEADER, EXIT_ON_LATER_SALE)["stale"])
            self.assertEqual(client.list_activity.call_count, 3)


class InFlightLifecycle(unittest.IsolatedAsyncioTestCase):
    async def test_scope_keeps_order_and_drains_a_failed_or_cancelled_pair(self):
        items = [SimpleNamespace(slug=str(i),outcome=0,asset=str(i)) for i in range(16)]
        active = set()
        calls = []
        started = asyncio.Event()
        async def sample(client, slug, outcome, asset, sources, when_open):
            self.assertFalse(when_open)
            calls.append(asset)
            active.add(asset)
            if len(active)==2:
                started.set()
            self.assertLessEqual(len(active),2)
            try:
                if client=="quota" and asset=="1":
                    raise public_sdk.PublicQuotaExhausted("busy")
                if client!="ok":
                    await asyncio.Event().wait()
                await asyncio.sleep(.002 if int(asset)%2==0 else 0)
                return asset
            finally:
                active.remove(asset)
        with patch.object(public_books,"immediate_market",sample):
            self.assertEqual(await public_books.immediate_scope("ok",items),[i.asset for i in items])
            self.assertTrue(started.is_set())
            calls.clear()
            with self.assertRaises(public_sdk.PublicQuotaExhausted):
                await public_books.immediate_scope("quota",items)
            self.assertEqual(calls,["0","1"])
            self.assertFalse(active)
            started.clear()
            task = asyncio.create_task(public_books.immediate_scope("slow",items))
            await asyncio.wait_for(started.wait(),1)
            task.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await task
            self.assertFalse(active)

    async def test_cancelled_waiter_and_cancelled_producer_leave_other_readers_eligible(self):
        # All three tasks request the same book. The abandoned producer's client
        # is closed by its own poll. The remaining waiter retries on its own client.
        started = asyncio.Event()
        async def slow(**_):
            started.set()
            await asyncio.Future()
        origin = object()
        clients = [SimpleNamespace(environment=origin, get_order_book=AsyncMock(side_effect=slow)),
                   SimpleNamespace(environment=origin, get_order_book=AsyncMock(return_value="unused")),
                   SimpleNamespace(environment=origin, get_order_book=AsyncMock(return_value="fresh book"))]
        def read(i):
            return asyncio.create_task(public_books.public_read(clients[i], "get_order_book", asset_id="A"))
        producer = read(0)
        await started.wait()
        cancelled, survivor = read(1), read(2)
        await asyncio.sleep(0)
        cancelled.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await cancelled
        self.assertFalse(survivor.done())
        producer.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await producer
        book, _ = await asyncio.wait_for(survivor, 1)
        self.assertEqual(book, "fresh book")
        clients[1].get_order_book.assert_not_called()
        clients[2].get_order_book.assert_awaited_once()

    async def test_failure_fans_out_and_retry_reads_again(self):
        async def unavailable(**_):
            await asyncio.sleep(0)
            raise TimeoutError("provider timeout")
        client = SimpleNamespace(environment=object(), get_order_book=AsyncMock(side_effect=unavailable))
        async def read():
            return await public_books.public_read(client, "get_order_book", asset_id="A")
        errors = await asyncio.gather(read(), read(), return_exceptions=True)
        self.assertEqual([type(error) for error in errors], [TimeoutError, TimeoutError])
        client.get_order_book.assert_awaited_once()
        client.get_order_book.side_effect = None
        client.get_order_book.return_value = "current book"
        self.assertEqual((await read())[0], "current book")
        self.assertEqual(client.get_order_book.await_count, 2)

    async def test_query_and_environment_boundaries(self):
        def client(origin):
            async def page(**query):
                await asyncio.sleep(0)
                return origin, query
            def listing(**query):
                return SimpleNamespace(first_page=lambda: page(**query))
            return SimpleNamespace(environment=origin, list_activity=MagicMock(side_effect=listing))
        a, b = client(object()), client(object())
        cases = [(a, LEADER, 20, 64), (a, LEADER, 21, 64), (a, LEADER, 20, 16),
                 (a, "other wallet", 20, 64), (b, LEADER, 20, 64)]
        queries = [dict(user=wallet, start=start, page_size=size) for _, wallet, start, size in cases]
        receipts = await asyncio.gather(*(public_books.public_read(c, "list_activity", **query)
                                         for (c, *_), query in zip(cases, queries, strict=True)))
        self.assertEqual([r[0] for r in receipts], [(c.environment, q)
                         for (c, *_), q in zip(cases, queries, strict=True)])
        self.assertEqual((a.list_activity.call_count, b.list_activity.call_count), (4, 1))


@unittest.skipUnless(database_enabled("POLYSIA_SHADOW_TEST_DB"), "requires isolated PostgreSQL and native matcher")
class IndependentFinancialDecisions(unittest.TestCase):
    def test_each_run_fills_its_own_budget_from_shared_public_input(self):
        from polysia.initialize import initialize_schema
        initialize_schema()
        start = now_ms() - 5000
        with foundation.connect() as db:
            runs = [create(db, leader=LEADER, budget=Decimal("10"), entry=Decimal(cap), policy='exit_on_later_sale',
                           source="public", start_ms=start) for cap in ("2.02", "4.04")]
        with overlapping_buys() as (activity, market, book), ThreadPoolExecutor(2) as pool:
            first = list(pool.map(shadow_public.poll, runs))
            self.assertEqual([r["decisions"] for r in first], [["recorded"], ["recorded"]])
            self.assertEqual((activity.call_count, market.await_count, book.await_count), (1, 1, 1))
            second = list(pool.map(shadow_public.poll, runs))
            self.assertEqual([r["decisions"] for r in second], [["duplicate"], ["duplicate"]])
        accounts = [report(run, export=True) for run in runs]
        intents = []
        for account, size, cash in zip(accounts, ("5", "10"), ("7.98", "5.96"), strict=True):
            self.assertEqual(Decimal(account["state"]["lots"]["120"]["size"]), Decimal(size))
            self.assertEqual(Decimal(account["state"]["cash"]), Decimal(cash))
            self.assertEqual(Decimal(account["state"]["reserved"]), 0)
            [intent] = account["intents"]
            self.assertTrue(intent["result"]["fills"])
            intents.append(intent["intent"])
        self.assertEqual(intents[0]["source_id"], intents[1]["source_id"])
        self.assertNotEqual(intents[0]["id"], intents[1]["id"])
