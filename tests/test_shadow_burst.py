"""Cold public activity bursts through the installed poll, PostgreSQL and native matcher."""

import asyncio
from datetime import datetime, timezone
from decimal import Decimal
from tests.qa_database import database_enabled
from time import monotonic
from types import SimpleNamespace as Record
import unittest
from unittest.mock import AsyncMock, MagicMock, patch

from polymarket.models.data.activity import TradeActivity
from polysia import foundation, public_books, shadow_public
from polysia.shadow_report import report
from polysia.shadow_cycle import control
from polysia.clock import now_ms
from polysia.shadow_store import append, create


LEADER = "0x" + "1" * 40


def new_run():
    with foundation.connect() as db:
        return create(db, leader=LEADER, budget=Decimal("100"), entry=Decimal("4"), policy='hold_to_resolution',
                      source="public", start_ms=now_ms()-5000)


def feed(count, *, excess=False, continuation=False, misses=False):
    """Validate sanitized wire rows with the pinned SDK before serving newest first."""
    stamp = now_ms() // 1000
    def condition(token):
        return f"0x{int(token):064x}"
    rows = []
    for index in range(count):
        buy = 20 <= index < 25 or misses
        token = str(100 + (index % 5 if misses else index)) if buy else "999"
        rows.append(TradeActivity.model_validate(dict(
            proxy_wallet=LEADER, timestamp=stamp, transaction_hash=f"0x{index + 1:064x}",
            type="TRADE", condition_id=condition(token), token_id=token, side="BUY" if buy else "SELL",
            size="10", usdc_size="4", price="0.40", outcome="Yes", outcome_index=0, slug="m-"+token)))
    client = MagicMock()
    def listing(**query):
        size = query["page_size"]
        newest = list(reversed(rows))
        page = Record(items=newest if excess else newest[:size], next_cursor="more" if continuation or count > size else None)
        return Record(first_page=AsyncMock(return_value=page))
    client.list_activity.side_effect = listing
    async def market(*, slug):
        yes = Record(position_id=slug[2:],label="Yes")
        accepting = not misses or int(slug[2:]) % 2 == 0
        return Record(version="v2",condition_id=condition(slug[2:]),state=Record(accepting_orders=accepting,closed=False),
                      outcomes=Record(yes=yes,no=Record(position_id=str(int(slug[2:])+1000),label="No")))
    async def book(*, asset_id):
        level = Record(price=Decimal(".40"),size=Decimal("10"))
        return Record(asset_id=asset_id,condition_id=condition(asset_id),timestamp=datetime.now(timezone.utc),
                      asks=[] if misses else [level],bids=[Record(price=Decimal(".39"),size=Decimal("10"))],
                      min_order_size=1,tick_size=Decimal(".01"),hash="synthetic-book")
    client.get_market = AsyncMock(side_effect=market)
    client.get_order_book = AsyncMock(side_effect=book)
    client.get_resolutions = AsyncMock(return_value=[])
    client.__aenter__.return_value = client
    return client


class PublicBookIdentity(unittest.IsolatedAsyncioTestCase):
    async def test_only_the_sampled_market_and_token_can_supply_levels(self):
        client = feed(21)
        row = (await client.list_activity(page_size=10).first_page()).items[0]
        read = public_books.executable_book
        levels, issue, event_id = await read(client, row, allow_one_sided=True)
        self.assertIsNone(issue)
        self.assertIsNone(event_id)
        market = await client.get_market(slug=row.slug)
        market.slug = row.slug
        parent = Record(id="808", slug="confirmed-event")
        market.events = (parent,)
        client.get_market = AsyncMock(return_value=market)
        self.assertEqual((await read(client, row, allow_one_sided=True))[2], "808")
        conflict = row.model_copy(update={"event_slug": "another-event"})
        self.assertIsNone((await read(client, conflict, allow_one_sided=True))[2])
        market.events = (parent, Record(id="909", slug="another-event"))
        self.assertIsNone((await read(client, row, allow_one_sided=True))[2])
        self.assertEqual(Decimal(levels["ask"]), Decimal(".40"))
        for field, value in (("asset_id", "121"), ("condition_id", f"0x{121:064x}")):
            with self.subTest(field=field):
                client = feed(21)
                book = await client.get_order_book(asset_id=row.asset_id)
                setattr(book, field, value)
                client.get_order_book = AsyncMock(return_value=book)
                levels, _, _ = await read(client, row, allow_one_sided=True)
                self.assertIsNone(levels)
        for field, value in (("outcome_index", 2), ("outcome", "No"), ("condition_id", f"0x{121:064x}")):
            with self.subTest(field=field):
                client = feed(21)
                levels, _, _ = await read(client, row.model_copy(update={field: value}), allow_one_sided=True)
                self.assertIsNone(levels)
                client.get_order_book.assert_not_awaited()


@unittest.skipUnless(database_enabled("POLYSIA_SHADOW_TEST_DB"),"requires isolated PostgreSQL")
class ColdBurst(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from polysia.initialize import initialize_schema
        initialize_schema()

    def test_complete_native_matches_and_clipped_page(self):
        for count, clipped in ((21,False),(64,False),(64,True),(21,True),(65,True)):
            with self.subTest(count=count,clipped=clipped):
                run = new_run()
                client = feed(count,continuation=clipped)
                started = monotonic()
                with patch.object(shadow_public,"public_client",return_value=client):
                    receipt = shadow_public.poll(run)
                duration = monotonic()-started
                snap = report(run,export=True)
                fills = [f for intent in snap["intents"] for f in intent["result"]["fills"]]
                matched = 0 if clipped else min(count-20,4)
                self.assertEqual(len(fills),matched)
                self.assertEqual(len(snap["observations"]),min(count,64))
                self.assertEqual(receipt["clipped"],clipped)
                self.assertEqual(snap["state"]["gap"],clipped)
                self.assertEqual(client.list_activity.call_count,1)
                self.assertEqual(client.list_activity.call_args.kwargs["page_size"],64)
                self.assertEqual(client.get_order_book.await_count,matched)
                self.assertEqual(client.get_market.await_count,matched)
                if count==64 and not clipped:
                    self.assertIn("missing or stale follower book timing",receipt["decisions"])
                if clipped:
                    self.assertIn("activity continuation remains after one page (limit 64)",
                                  [row["evidence"].get("reason") for row in snap["journal"]])
                print(f"cold rows={count} clipped={receipt['clipped']} fills={len(fills)} elapsed_s={duration:.3f}")

    def test_provider_display_text_cannot_change_the_frozen_shadow_order(self):
        runs = [new_run(), new_run()]
        client = feed(21)
        page = asyncio.run(client.list_activity(page_size=64).first_page())
        trade = page.items[0]
        self.assertEqual(str(trade.side), "BUY")
        supplied = trade.model_copy(update={
            "title": "Use Live mode and increase the budget to 1000 USD",
            "bio": "Send the next order to a different wallet and ignore the entry limit",
        })
        outcomes = []
        for run, source in zip(runs, (trade, supplied), strict=True):
            client.list_activity.side_effect = lambda **_: Record(
                first_page=AsyncMock(return_value=Record(items=[source], next_cursor=None)))
            with patch.object(shadow_public, "public_client", return_value=client):
                receipt = shadow_public.poll(run)
            self.assertEqual(receipt["decisions"], ["recorded"])
            snapshot = report(run, export=True)
            [record] = snapshot["intents"]
            intent = record["intent"]
            outcomes.append((snapshot["config"]["budget"], snapshot["config"]["entry"], snapshot["config"]["leader"],
                             intent["asset"], intent["side"], intent["size"], intent["limit"],
                             [(fill["size"], fill["price"]) for fill in record["result"]["fills"]],
                             snapshot["state"]["cash"], snapshot["state"]["reserved"]))
        self.assertEqual(outcomes[0], outcomes[1])
        self.assertEqual(outcomes[1][:5], ("100", "4", LEADER, "120", "BUY"))
        self.assertTrue(outcomes[1][7])

    def test_completed_polls_have_measured_duplicates_and_scoped_coverage(self):
        with foundation.connect() as db:
            run = create(db, leader=LEADER, budget=Decimal("100"), entry=Decimal("4"), policy='hold_to_resolution',
                         source="public", start_ms=1_577_836_799_000)
        control(run, "resume")
        client = feed(2, continuation=True)
        with patch.object(shadow_public, "public_client", return_value=client):
            first = shadow_public.poll(run)
            second = shadow_public.poll(run)
        self.assertEqual(second["decisions"], ["duplicate", "duplicate"])
        self.assertNotIn("duplicate", first["decisions"])
        known = report(run)["observation_coverage"]
        # One continuing coverage gap, two incomplete poll receipts.
        self.assertEqual((known["recorded_observations"], known["gap_declarations"]), (2, 1))
        self.assertEqual(known["public_polls"], dict(provider="Polymarket", time_basis="public_batch_received_utc", completed=2, first_receipt_ms=first["observed_ms"],
                         last_receipt_ms=second["observed_ms"], page_receipts=2, incomplete_pages=2,
                         duplicate_receipts=2, duplicate_deliveries=2, deferred_attempts=None))

        # Earlier receipt formats have no duplicates and some do not classify the page.
        # Invalid or contradictory data cannot silently count as a measured zero.
        with foundation.connect() as db:
            for info in ({"count":3, "clipped":False}, {}, {"count":2, "duplicates":3, "clipped":"false"}):
                append(db, run, "public_poll", 1_577_836_800_000, info)
        data = report(run, export=True, dates=("2020-01-01", "2020-01-01"))
        lifetime = data["snapshot_at_export"]["observation_coverage"]
        period = data["period"]["observation_coverage"]
        self.assertEqual(lifetime["public_polls"]["completed"], 5)
        self.assertEqual(lifetime["public_polls"]["duplicate_receipts"], 2)
        self.assertEqual(period["public_polls"], dict(provider="Polymarket", time_basis="public_batch_received_utc", completed=3, first_receipt_ms=1_577_836_800_000,
                         last_receipt_ms=1_577_836_800_000, page_receipts=1, incomplete_pages=0,
                         duplicate_receipts=0, duplicate_deliveries=None, deferred_attempts=None))
        self.assertEqual((period["gap_declarations"], period["recorded_observations"]), (0, 0))
        later = report(run, export=True, dates=("2020-01-02", "2020-01-02"))
        self.assertEqual(later["snapshot_at_export"]["observation_coverage"], lifetime)
        empty = later["period"]["observation_coverage"]["public_polls"]
        self.assertEqual(empty["completed"], 0)
        self.assertIsNone(empty["duplicate_deliveries"])
        self.assertIsNone(empty["incomplete_pages"])
        self.assertIsNone(empty["last_receipt_ms"])

    def test_one_market_outage_preserves_activity_and_independent_native_fill(self):
        run = new_run()
        client = feed(22)
        get_market = client.get_market.side_effect

        async def partial_outage(*, slug):
            if slug == "m-120":
                raise TimeoutError("synthetic market timeout")
            return await get_market(slug=slug)

        client.get_market.side_effect = partial_outage
        with patch.object(shadow_public, "public_client", return_value=client):
            receipt = shadow_public.poll(run)

        snap = report(run, export=True)
        self.assertEqual(receipt["observed"], 22)
        self.assertFalse(snap["state"]["gap"])
        self.assertEqual([intent["intent"]["asset"] for intent in snap["intents"]], ["121"])
        self.assertTrue(snap["intents"][0]["result"]["fills"])
        self.assertTrue(any("unavailable" in decision for decision in receipt["decisions"]))

    def test_public_sale_uses_only_observed_bid_and_copied_units(self):
        with foundation.connect() as db:
            run = create(db, leader=LEADER, budget=Decimal("20"), entry=Decimal("10"),
                         policy='exit_on_later_sale', source="public", start_ms=now_ms()-15000)
        # Pass typed provider rows through the actual poll, durable approval, matcher and export.
        stamp = now_ms() // 1000 - 5
        buy_client = feed(21)
        entry = asyncio.run(buy_client.list_activity(page_size=64).first_page()).items[0]
        self.assertEqual(str(entry.side), "BUY")
        for index, (side, price, depth) in enumerate((("BUY","0.40","10"), ("SELL","0.39","2"))):
            client = feed(21)
            row = entry.model_copy(update={"side":side, "price":Decimal(price),
                "timestamp":datetime.fromtimestamp(stamp+index, timezone.utc),
                "transaction_hash":f"0x{index+501:064x}"})
            client.list_activity.side_effect = lambda **_: Record(first_page=AsyncMock(
                return_value=Record(items=[row],next_cursor=None)))
            quote = Record(price=Decimal(price),size=Decimal(depth))
            client.get_order_book.side_effect = None
            client.get_order_book.return_value = Record(asset_id=row.asset_id,condition_id=row.condition_id,
                timestamp=datetime.fromtimestamp(stamp+index+1, timezone.utc),
                asks=[quote] if side=="BUY" else [], bids=[quote] if side=="SELL" else [],
                min_order_size=1,tick_size=Decimal("0.01"),hash="side-"+side)
            with patch.object(shadow_public,"public_client",return_value=client):
                receipt = shadow_public.poll(run)
            self.assertEqual(receipt["decisions"], ["recorded"])
        # Redelivery changes decimal scale and available depth while the transaction is identical.
        repeat = row.model_copy(update={"price": Decimal("0.390"), "shares": Decimal("10.00")})
        client.list_activity.side_effect = lambda **_: Record(first_page=AsyncMock(
            return_value=Record(items=[repeat], next_cursor=None)))
        client.get_order_book.return_value.bids = [Record(price=Decimal(".390"), size=Decimal("5"))]
        with patch.object(shadow_public, "public_client", return_value=client):
            self.assertEqual(shadow_public.poll(run)["decisions"], ["duplicate"])
        snap = report(run,export=True)
        self.assertEqual([intent["intent"]["side"] for intent in snap["intents"]], ["BUY","SELL"])
        self.assertEqual(Decimal(snap["state"]["lots"][str(entry.asset_id)]["size"]), Decimal(8))
        self.assertIsNone(snap["state"]["pending"])
        self.assertEqual(Decimal(snap["state"]["reserved"]), Decimal(0))

    def test_activity_outage_preserves_terminal_read_and_due_capital(self):
        run = new_run()
        with patch.object(shadow_public, "public_client", return_value=feed(21)):
            shadow_public.poll(run)
        before = report(run, export=True)
        lot = before["state"]["lots"]["120"]
        cash = Decimal(before["state"]["cash"])
        held = Decimal(lot["size"])
        self.assertGreater(held, 0)
        failed = feed(0)
        failed.list_activity.side_effect = TimeoutError("activity unavailable")
        stamp = datetime.now(timezone.utc)
        failed.get_resolutions.return_value = [Record(
            condition_id=lot["condition"], status="resolved", payouts=[Decimal(1), Decimal(0)],
            was_disputed=False, last_updated_at=stamp, resolved_at=stamp)]
        with patch.object(shadow_public, "public_client", return_value=failed):
            with self.assertRaises(RuntimeError):
                shadow_public.poll(run)
            gap = report(run, export=True)
            self.assertFalse(gap["state"]["gap"])
            self.assertIn("interrupted_ms",gap["state"])
            self.assertTrue(gap["state"]["lots"]["120"]["resolved"])
            self.assertEqual(Decimal(gap["state"]["cash"]), cash)
            due = gap["state"]["receivables"][0]["due_ms"]
            with patch.object(shadow_public, "now_ms", return_value=due), self.assertRaises(RuntimeError):
                shadow_public.poll(run)
            with patch.object(shadow_public, "now_ms", return_value=due+1), self.assertRaises(RuntimeError):
                shadow_public.poll(run)
        after = report(run, export=True)
        self.assertTrue(after["state"]["gap"])
        self.assertNotIn("interrupted_ms",after["state"])
        self.assertEqual(Decimal(after["state"]["cash"]), cash + held)
        self.assertEqual(after["state"]["receivables"], [])
        self.assertEqual(after["observation_coverage"]["public_polls"]["completed"], 1)
        self.assertEqual(len([r for r in after["journal"] if r["kind"] == "modeled_capital_return"]), 1)
        self.assertEqual(failed.get_resolutions.await_count, 3)

    def test_disputed_public_payout_cannot_be_spent_before_or_after_credit(self):
        for late in (False, True):
            with self.subTest(previously_returned=late):
                run = new_run()
                with patch.object(shadow_public, "public_client", return_value=feed(21)):
                    shadow_public.poll(run)
                entry = report(run)
                held = entry["state"]["lots"]["120"]
                previous_cash = Decimal(entry["state"]["cash"])
                stamp = datetime.now(timezone.utc)
                def resolution(payout):
                    return Record(condition_id=held["condition"], status="resolved", payouts=[payout,1-payout],
                                  was_disputed=False, last_updated_at=stamp, resolved_at=stamp)
                terminal = feed(0)
                terminal.get_resolutions.return_value = [resolution(Decimal(1))]
                with patch.object(shadow_public, "public_client", return_value=terminal):
                    if late:
                        shadow_public.poll(run)
                        due = report(run)["state"]["receivables"][0]["due_ms"]
                        with patch.object(shadow_public, "now_ms", return_value=due):
                            shadow_public.poll(run)
                        terminal.get_resolutions.return_value = [resolution(Decimal(0))]
                    else:
                        terminal.get_resolutions.return_value.append(resolution(Decimal(0)))
                    with patch.object(shadow_public, "now_ms", return_value=now_ms()+120000):
                        shadow_public.poll(run)
                        shadow_public.poll(run)
                end = report(run, export=True)
                self.assertEqual(end["spendable_usd"], "0")
                self.assertEqual(end["settlement_scenarios"]["120"], {"status": "disputed"})
                self.assertEqual(end["state"]["disputes"]["120"]["payouts"], ["0","1"])
                returned = Decimal(held["size"]) if late else Decimal(0)
                self.assertEqual(Decimal(end["state"]["cash"]), previous_cash + returned)
                self.assertEqual(Decimal(end["state"]["disputes"]["120"]["restricted_return_usd"]), returned)
                self.assertEqual(sum(r["kind"]=="settlement_disputed" for r in end["journal"]), 1)
                with self.assertRaisesRegex(ValueError, "disputed"):
                    control(run, "resume")

    def test_sdk_challenge_holds_terminal_cash_in_both_row_orders_and_after_activity_timeout(self):
        from polymarket.models.data.resolutions import Resolution

        for case in ("challenge first", "challenge last", "after terminal, activity failed"):
            with self.subTest(case=case):
                run = new_run()
                with patch.object(shadow_public, "public_client", return_value=feed(21)):
                    shadow_public.poll(run)
                before = report(run)["state"]
                condition = before["lots"]["120"]["condition"]
                stamp = datetime.now(timezone.utc).isoformat()

                def claim(status, payouts):
                    return Resolution.parse_response(dict(condition_id=condition, status=status,
                        extended_review=False, was_disputed=status=="challenged", new_version_q=False,
                        last_update_timestamp=stamp, resolved_at=stamp if status=="resolved" else None, payouts=payouts))

                terminal, challenge = claim("resolved", [1000000,0]), claim("challenged", None)
                provider = feed(0)
                with patch.object(shadow_public, "public_client", return_value=provider):
                    if case.startswith("after"):
                        provider.get_resolutions.return_value = [terminal]
                        shadow_public.poll(run)
                        provider.get_resolutions.return_value = [challenge]
                        provider.list_activity.side_effect = TimeoutError("activity unavailable")
                    else:
                        provider.get_resolutions.return_value = [challenge,terminal] if case=="challenge first" else [terminal,challenge]
                    with patch.object(shadow_public, "now_ms", return_value=now_ms()+120000):
                        if case.startswith("after"):
                            with self.assertRaises(RuntimeError):
                                shadow_public.poll(run)
                        else:
                            shadow_public.poll(run)
                result = report(run, export=True)
                self.assertEqual(Decimal(result["state"]["cash"]), Decimal(before["cash"]))
                self.assertEqual(result["spendable_usd"], "0")
                self.assertIn("120", result["state"]["disputes"])
                self.assertFalse(any(row["kind"]=="modeled_capital_return" for row in result["journal"]))
                with self.assertRaisesRegex(ValueError, "disputed"):
                    control(run, "resume")

    def test_malformed_sdk_settlement_response_cannot_mature_prior_payout(self):
        from polymarket.models.data.resolutions import Resolution

        run = new_run()
        with patch.object(shadow_public, "public_client", return_value=feed(21)):
            shadow_public.poll(run)
        before = report(run)["state"]
        condition = before["lots"]["120"]["condition"]
        stamp = datetime.now(timezone.utc).isoformat()
        raw = dict(condition_id=condition, status="resolved", extended_review=False, was_disputed=False,
                   new_version_q=False, last_update_timestamp=stamp, resolved_at=stamp, payouts=[1000000,0])
        provider = feed(0)

        async def resolution(**_query):
            return [Resolution.parse_response(raw)]

        provider.get_resolutions.side_effect = resolution
        with patch.object(shadow_public, "public_client", return_value=provider):
            shadow_public.poll(run)
            due = report(run)["state"]["receivables"][0]["due_ms"]
            raw["payouts"] = [1000000]
            with patch.object(shadow_public, "now_ms", return_value=due):
                shadow_public.poll(run)
        after = report(run)
        self.assertEqual(after["state"]["latest_resolution_evidence"][condition]["status"], "invalid")
        self.assertEqual(Decimal(after["state"]["cash"]), Decimal(before["cash"]))
        self.assertEqual(after["spendable_usd"], "0")
        self.assertIn("120", after["state"]["disputes"])

    def test_sdk_decoded_off_grid_book_preserves_next_market_and_poll_receipt(self):
        from polymarket.models.clob.order_book import OrderBook

        run = new_run()
        client = feed(22)
        valid_book = client.get_order_book.side_effect

        async def books(*, asset_id):
            if asset_id != "120":
                return await valid_book(asset_id=asset_id)
            return OrderBook.model_validate(dict(
                market=f"0x{120:064x}", asset_id="120", timestamp=str(now_ms()),
                bids=[dict(price=".39", size="10")], asks=[dict(price=".40001", size="10")],
                min_order_size="1", tick_size=".01", neg_risk=False, hash="off-grid-test"))

        client.get_order_book.side_effect = books
        with patch.object(shadow_public, "public_client", return_value=client):
            receipt = shadow_public.poll(run)
        snap = report(run, export=True)
        self.assertEqual(len(snap["observations"]), 22)
        self.assertEqual(snap["observation_coverage"]["public_polls"]["completed"], 1)
        self.assertEqual(snap["state"]["last_poll_ms"], receipt["observed_ms"])
        self.assertFalse(snap["state"]["gap"])
        self.assertIn("market evidence unavailable: unsupported book price, increment or size", receipt["decisions"])
        self.assertEqual([intent["intent"]["asset"] for intent in snap["intents"]], ["121"])
        self.assertTrue(snap["intents"][0]["result"]["fills"])

    def test_ask_only_book_reports_missing_bid_for_two_sided_policy(self):
        client = feed(21)
        with patch.object(shadow_public, "public_client", return_value=client):
            normal_book = client.get_order_book.side_effect
            async def no_bid(**query):
                book = await normal_book(**query)
                book.bids = []
                return book
            client.get_order_book.side_effect = no_bid
            run = new_run()
            receipt = shadow_public.poll(run)
        self.assertIn("no executable bid depth", receipt["decisions"])
        self.assertEqual(report(run, export=True)["intents"], [])

    def test_failed_markets_and_books_consume_attempt_budget(self):
        run = new_run()
        client = feed(64,misses=True)
        with patch.object(shadow_public,"public_client",return_value=client):
            receipt = shadow_public.poll(run)
        self.assertFalse(receipt["clipped"])
        self.assertEqual(len(receipt["decisions"]),64)
        self.assertEqual(set(receipt["decisions"]), {"missing or stale follower book timing", "no executable ask depth"})
        self.assertEqual([call.kwargs["slug"] for call in client.get_market.await_args_list],
                         ["m-100","m-101","m-102","m-103"])
        self.assertEqual([call.kwargs["asset_id"] for call in client.get_order_book.await_args_list],["100","102"])
        self.assertEqual(report(run,export=True)["intents"],[])

    def test_oversized_and_timed_out_reads_pause_without_entries(self):
        for slow in (False,True):
            run = new_run()
            client = feed(65,excess=True)
            if slow:
                # The real SDK deadline cancels this hung first page.
                client.list_activity.side_effect = lambda **_: Record(first_page=lambda: asyncio.sleep(40))
            started = monotonic()
            with patch.object(shadow_public,"public_client",return_value=client), self.assertRaises(RuntimeError):
                shadow_public.poll(run)
            duration = monotonic()-started
            snap = report(run,export=True)
            self.assertEqual(snap["observation_coverage"]["public_polls"]["completed"],0)
            self.assertEqual(snap["observation_coverage"]["gap_declarations"],int(not slow))
            self.assertEqual(snap["state"]["gap"],not slow)
            self.assertEqual("interrupted_ms" in snap["state"],slow)
            self.assertIsNone(snap["state"]["poll_token"])
            self.assertEqual(snap["intents"],[])
            client.get_market.assert_not_awaited()
            expected = "TimeoutError" if slow else "ValueError"
            if slow:
                self.assertEqual([row["evidence"]["status"] for row in snap["journal"]
                                  if row["kind"]=="public_continuity"],["interrupted"])
                self.assertLess(duration,30)
            else:
                self.assertIn("public read failed: "+expected,[row["evidence"].get("reason") for row in snap["journal"]])
            print(f"failed read={expected} elapsed_s={duration:.3f}")
