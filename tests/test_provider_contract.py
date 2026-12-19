"""Raw provider tokens, SDK clocks, stream limits and decision-time rechecks."""

import asyncio
from collections import OrderedDict
from datetime import UTC, datetime, timedelta
from decimal import Decimal
import json
from unittest import TestCase, IsolatedAsyncioTestCase
from unittest.mock import Mock, patch

import httpx
from hypothesis import given, strategies as st
from polymarket.errors import RateLimitError, TransportError, UnexpectedResponseError

from polysia import discovery_data as data, discovery_detail, explore, perps, public_http, public_books, shadow_public
from polysia.pricing import fixed_entry, fee, milliseconds, number
from polysia.public_sdk import public_client
from tests.research_fixture import PublicObservations, WALLETS

CLOCK = datetime(2026, 12, 14, tzinfo=UTC)
POLICY = "hold_to_resolution"


class ProviderTransport(IsolatedAsyncioTestCase):
    async def test_sdk_first_decode_and_supported_clock_resolution(self):
        def read(request):
            self.assertEqual(request.url.path, "/v2/activity")
            row = dict(
                proxy_wallet=WALLETS[0],
                timestamp=1797206400,
                transaction_hash="0x" + "1" * 64,
                type="TRADE",
                condition_id="0x" + "2" * 64,
                token_id="1",
                side="BUY",
                size="10",
                usdc_size="4",
                price="token",
                outcome="Yes",
                outcome_index=0,
                title="QA",
                slug="m-1",
            )
            body = json.dumps(dict(data=[row], pagination=dict(has_more=False, next_cursor=None)))
            return httpx.Response(200, text=body.replace('"token"', "0.10000000000000001"))

        factory = httpx.AsyncClient

        def isolated(**options):
            return factory(**options, transport=httpx.MockTransport(read), trust_env=False)

        # Exercise SDK decoding without opening the workspace. The installed
        # read-limit tests exercise the real meter with the same SDK client.
        with patch.object(httpx, "AsyncClient", side_effect=isolated), \
                patch("polysia.public_sdk.Metered", side_effect=lambda transport, *_: transport):
            async with public_client() as client:
                item = (await client.list_activity(user=WALLETS[0], page_size=10).first_page()).items[0]
                self.assertEqual(item.price, Decimal("0.10000000000000001"))
                self.assertEqual(milliseconds(item.timestamp), 1797206400000)
        instant = item.timestamp + timedelta(microseconds=789999)
        page = PublicObservations().list_activity(user=WALLETS[0])
        with patch.object(PublicObservations, "list_activity", return_value=page):
            for bad in (item, item.model_copy(update={"side": "SELL", "price": Decimal("-0.10")})):
                page.items = [bad]
                with self.assertRaises(ValueError):
                    await shadow_public.activity_rows(
                        PublicObservations(), dict(leader=WALLETS[0], policy=POLICY), milliseconds(instant) + 1, {}
                    )
            page.items = [item.model_copy(update={"timestamp": instant, "price": Decimal("0.1")})]
            rows, _ = await shadow_public.activity_rows(
                PublicObservations(), dict(leader=WALLETS[0], policy=POLICY), milliseconds(instant) + 1, {}
            )
        self.assertEqual(rows[0]["source_ms"], 1797206400789)
        self.assertEqual(milliseconds(datetime.fromisoformat(instant.isoformat())), rows[0]["source_ms"])

    async def test_limit_preserves_provider_delay(self):
        for raw, seconds in (("73", 73), ("0", 0), (None, None), ("-1", 30), ("3.5", 30),
                             ("Mon, 14 Dec 2026 00:01:30 GMT", 90),
                             ("Sun, 13 Dec 2026 23:59:30 GMT", 0)):
            headers = {} if raw is None else {"retry-after": raw}
            provider = perps.PublicPerps(httpx.MockTransport(lambda _: httpx.Response(429, headers=headers)))
            self.addAsyncCleanup(provider.client.aclose)
            with patch("time.time", return_value=CLOCK.timestamp()), self.assertRaises(RateLimitError) as caught:
                await provider.read("fills", {})
            self.assertEqual(caught.exception.retry_after, seconds, raw)

    async def test_server_location_discards_ip_before_publication(self):
        for blocked in (True, False):
            record = dict(blocked=blocked, ip="203.0.113.1", country="FI", region="18", additive="ok")

            def respond(request):
                self.assertEqual(str(request.url), "https://polymarket.com/api/geoblock")
                self.assertFalse({"cookie", "authorization", "forwarded", "x-forwarded-for"} & request.headers.keys())
                return httpx.Response(200, json=record)

            transport = httpx.MockTransport(respond)
            result = await public_http.restriction(None, transport=transport)
            self.assertEqual(result, dict(blocked=blocked, country="FI", region="18"))
            del record["region"]
            self.assertEqual(await public_http.restriction(None, transport=transport),
                             dict(blocked=blocked, country="FI", region=None))
            for key, invalid in (("close_only", True), ("blocked", 1), ("ip", "unverified"), ("country", "xx"), ("region", "203.0.113.1"),
                                 ("allowed", blocked)):
                with patch.dict(record, {key: invalid}), self.assertRaises(UnexpectedResponseError):
                    await public_http.restriction(None, transport=transport)

    async def test_perps_transport_and_boundaries(self):
        responses = iter(
            [
                httpx.Response(
                    200,
                    headers={"set-cookie": "sample=private; Path=/"},
                    content=b"[0.1,0.10000000000000001]",
                ),
                httpx.Response(200, content=b'{"price":NaN}'),
                httpx.Response(200, content=b'{"price":1,"price":2}'),
                httpx.Response(429),
                httpx.Response(302, headers={"location": "https://other.invalid"}),
                httpx.Response(200, headers={"content-encoding": "unknown"}, content=b"1"),
                httpx.Response(200, content=b"0" * (perps.LIMIT + 1)),
            ]
        )

        def read(request):
            self.assertEqual(str(request.url), perps.ORIGIN + "/v1/info/fills")
            for name in ("authorization", "cookie", "proxy-authorization"):
                self.assertNotIn(name, request.headers)
            self.assertEqual(set(request.extensions["timeout"].values()), {5})
            return next(responses)

        provider = perps.PublicPerps(httpx.MockTransport(read))
        self.addAsyncCleanup(provider.client.aclose)
        a, b = await provider.read("fills", {})
        self.assertEqual((a, b), (Decimal("0.1"), Decimal("0.10000000000000001")))
        for kind in (
            UnexpectedResponseError,
            UnexpectedResponseError,
            RateLimitError,
            UnexpectedResponseError,
            UnexpectedResponseError,
            UnexpectedResponseError,
        ):
            with self.assertRaises(kind):
                await provider.read("fills", {})
        with self.assertRaises(ValueError):
            await provider.read("//other.invalid", {})

    async def test_cancelled_and_slow_streams_close(self):
        class Slow(httpx.AsyncByteStream):
            async def __aiter__(self):
                yield b"["
                started.set()
                await asyncio.Future()

            async def aclose(self):
                closed.set()

        transport = httpx.MockTransport(lambda _: httpx.Response(200, stream=Slow()))
        provider = perps.PublicPerps(transport)
        self.addAsyncCleanup(provider.client.aclose)
        for cancel in (False, True):
            started, closed = asyncio.Event(), asyncio.Event()
            with patch.object(public_http, "DEADLINE", 0.25):
                task = asyncio.create_task(provider.read("portfolio", {}))
                await asyncio.wait_for(started.wait(), 1)
                if cancel:
                    task.cancel()
                with self.assertRaises(asyncio.CancelledError if cancel else TransportError):
                    await task
                self.assertTrue(closed.is_set())


class Decisions(TestCase):
    def test_future_snapshot_and_updated_tick_need_an_independent_valid_quote(self):
        from polysia.pricing import executable_price, PriceIssue
        event = dict(side="BUY", price="0.40", received_ms=10000, source_ms=9000)
        book = dict(ask="0.40", bid="0.39", ask_size="2", bid_size="1", tick="0.01",
                    received_ms=10000, source_ms=10000)
        for changes, expected in (({"source_ms":10033}, PriceIssue.STALE),
                                  ({"tick":"0.05"}, PriceIssue.INVALID),
                                  ({"tick":"0.05","bid":"0.35"}, None)):
            with self.subTest(changes=changes):
                quoted, reason = executable_price(event, book|changes, one_sided=False)
                self.assertEqual(reason, expected)
                self.assertEqual(quoted, Decimal("0.40") if expected is None else None)


    def test_strict_tokens(self):
        self.assertEqual(number("0.500000000"), number("0.5"))
        for raw in ("0.500000001", True, 0.5, Decimal("0.5"), "NaN", "1e-1"):
            with self.assertRaises(ValueError):
                number(raw)
        for raw in (False, True, float("inf"), Decimal("NaN"), Decimal("1e-999")):
            with self.assertRaises(UnexpectedResponseError):
                discovery_detail.amount(raw)
        with self.assertRaises(ValueError):
            explore.perps_row(dict(account=WALLETS[0], rank=1, pnl=Decimal("0.1"), notional="1"))

    @given(st.integers(1, 100000000), st.integers(1, 9999))
    def test_exact_fee_and_affordable_hundredths(self, cents, ticks):
        cap, price = Decimal(cents) / 100, Decimal(ticks) / 10000
        size, reserve = fixed_entry(cap, price)
        self.assertTrue(0 <= reserve <= cap)
        self.assertEqual(reserve, size * price + fee(size * price))
        more = (size + Decimal(".01")) * price
        self.assertGreater(more + fee(more), cap)

    @given(st.integers(-2, 30002), st.integers(0, 999))
    def test_observation_freshness_uses_decision_milliseconds(self, age, micros):
        moment = CLOCK + timedelta(microseconds=micros)
        stamp = milliseconds(moment)
        sample = {"trade_at": moment.isoformat()}
        failures = explore.timing_failures(sample, {"source_ms": stamp, "received_ms": stamp}, stamp + age)
        self.assertEqual(not failures, 0 <= age <= 30000)

    @given(st.lists(st.booleans(), min_size=1, max_size=12))
    def test_control_history_survives_repeated_flags(self, flags):
        from polysia.joint_shadow import check_view, state_version

        state = dict(generation=1, members={}, supervised=False, controls=[], poll_count=0)
        db = Mock()
        db.execute.return_value.fetchone.return_value = ("workspace",)
        first = state_version(db, "account", state)
        self.assertNotEqual(first, state_version(db, "other", state))
        for enabled in flags:
            previous = state_version(db, "account", state)
            state["poll_count"] += 1
            check_view(state_version(db, "account", state), previous)
            if enabled != state["supervised"]:
                state.update(supervised=enabled, generation=state["generation"] + 1)
                with self.assertRaises(ValueError):
                    check_view(state_version(db, "account", state), previous)
        self.assertEqual(first == state_version(db, "account", state), not any(flags))

    def test_same_policy_expiry_and_backoff(self):
        start = milliseconds(CLOCK)
        state = {"now": start, "trade": start, "calls": 0, "limited": False}

        class Public(PublicObservations):
            def list_activity(self, **query):
                state["calls"] += 1
                if state["limited"]:
                    raise RateLimitError("fixture", retry_after=60)
                page = super().list_activity(**query)
                page.items[0] = page.items[0].model_copy(update={"timestamp": moment(state["trade"])})
                return page

            async def get_order_book(self, **query):
                book = await super().get_order_book(**query)
                book.timestamp = moment(state["now"])
                return book

        def moment(ms):
            return CLOCK + timedelta(milliseconds=ms - start)

        class Clock(datetime):
            @classmethod
            def now(cls, tz=None):
                return moment(state["now"])

        def check(age, expected, calls):
            state["now"] = start + age
            sample = explore.market_sample(WALLETS[0], POLICY)
            decision = explore.evaluate_sample(sample, "5.00", POLICY, state["now"])
            self.assertEqual((decision.status, state["calls"]), (expected, calls), age)

        with (
            patch.object(data, "_cache", OrderedDict()),
            patch.object(data, "public_client", Public),
            patch.object(public_books, "now_ms", lambda: state["now"]),
            patch.object(explore, "datetime", Clock),
            patch.object(data, "datetime", Clock),
            patch.object(data, "monotonic", lambda: state["now"] / 1000),
        ):
            check(0, "observed_fit", 1)
            check(30000, "observed_fit", 1)
            check(30001, "insufficient_evidence", 2)
            state["trade"] = start + 31000
            check(31000, "observed_fit", 3)
            check(59000, "observed_fit", 3)
            check(60000, "observed_fit", 3)
            state["limited"] = True
            check(61001, "insufficient_evidence", 4)
            check(62000, "insufficient_evidence", 5)
            state.update(limited=False, trade=start + 122000)
            check(122000, "observed_fit", 6)
