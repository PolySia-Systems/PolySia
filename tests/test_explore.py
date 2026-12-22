"""Contract drift, bounded comparison data and honest budget decisions."""

from unittest import TestCase
from unittest.mock import patch
from uuid import uuid4

from polymarket.errors import RateLimitError, TransportError, UnexpectedResponseError

from polysia import discovery_data as data, explore
from polysia.errors import Failure, WorkspaceError


class ExploreTests(TestCase):
    def test_throttle_is_reported_without_repeating_the_logical_read(self):
        calls = []
        async def limited(_):
            calls.append(1)
            raise RateLimitError("fixture", retry_after=60)
        with self.assertRaises(WorkspaceError) as caught:
            data.public_read(("perps-limit", str(uuid4())), limited, provider="perps")
        self.assertEqual((caught.exception.reason, calls), ("rate_limited", [1]))

    def test_incompatible_source_is_distinct_from_transient_outage(self):
        for error, expected in ((TransportError("outage"), Failure.UNAVAILABLE), (UnexpectedResponseError("schema"), Failure.INCOMPATIBLE)):
            async def fail(client):
                raise error
            with self.assertRaises(WorkspaceError) as caught:
                data.public_read(("test", str(uuid4())), fail)
            self.assertEqual(caught.exception.kind, expected)

    def test_perps_rejects_mismatched_window_and_invalid_offset(self):
        with patch.object(explore.perps_provider, "public_info", return_value={"window":"day", "sort_by":"pnl"}):
            with self.assertRaises(WorkspaceError) as caught:
                explore.perps("week")
            self.assertEqual(caught.exception.kind, Failure.INCOMPATIBLE)
        with self.assertRaises(WorkspaceError) as caught:
            explore.perps("week", cursor="1000")
        self.assertEqual(caught.exception.kind, Failure.INVALID)

    def test_rank_and_zero_metric_are_independent(self):
        wallet = "0x" + "0" * 40
        row = explore.perps_row(dict(account=wallet, pnl="0", notional="0"), standing=True)
        self.assertIsNone(row["rank"])
        self.assertEqual(row["pnl"], "0")
        with self.assertRaises(ValueError):
            explore.perps_row(dict(account=wallet, rank=1, pnl="NaN", notional="0"))

class DiscoverySampleTests(TestCase):
    def test_retained_pages_preserve_exact_groups_and_stop_at_a_new_revision(self):
        from polysia.discovery_sample import ordered_buyers
        from polysia.errors import WorkspaceError
        def wallet(i):
            return f"0x{i:040x}"
        buyers = {wallet(i):dict(address=wallet(i),events=1 if i%2 else 3,
                    priority="light" if i%3==0 else "recent",
                    activity=dict(markets=2,days=i//2,purchased_markets=1,
                                  bought_usdc=str(120-i))) for i in range(120,0,-1)}
        frame = dict(revision="a"*64, basis={}, findings=buyers)
        board = dict(rows=[],source="local",observed_at="2026-12-01T00:00:00Z")
        def page(index,order="markets"):
            return explore.sample_projection(board,frame,"a"*64+":"+order+":"+str(index))
        ordered = [r["address"] for i in range(1,11) for r in page(i)["buyers"]]
        self.assertEqual(ordered,[wallet(i) for i in range(1,121)])
        self.assertEqual(page(1,"small")["buyers"][0]["address"],wallet(120))
        self.assertEqual(page(1,"sparse")["window"]["total"],60)
        self.assertEqual(page(1,"light")["window"]["total"],40)
        self.assertEqual(len(ordered_buyers(frame,"seed")),120)
        with self.assertRaises(WorkspaceError):
            page(11)
        frame["revision"]="b"*64
        with self.assertRaises(WorkspaceError):
            page(2)

    def test_origin_checks_each_distinct_publication_once_per_lookup(self):
        from polysia import discovery_search as jobs
        from unittest.mock import MagicMock
        cur = MagicMock()
        rows = [dict(published=keys) for keys in (["a","b","c"], ["a","b","c"], ["b","a","c"])]
        # No scheduled revision matches. Search the distinct one-off publications.
        cur.execute.return_value.fetchone.return_value = None
        cur.execute.return_value.fetchall.return_value = rows
        with (patch.object(jobs, "locked") as lock, patch.object(jobs, "pages") as pages,
              patch.object(jobs, "current_pages", return_value=True),
              patch.object(jobs.sample, "cohort", side_effect=lambda pair, _: {"revision": pair[0]})):
            lock.return_value.__enter__.return_value = (cur, {"lifetime":"sample", "now":1})
            pages.side_effect = lambda _, keys: keys
            self.assertEqual(jobs.origin("b"), {"revision":"b"})
            self.assertEqual([call.args[1] for call in pages.call_args_list], [rows[0]["published"], rows[2]["published"]])
            pages.side_effect = WorkspaceError(Failure.INCOMPATIBLE, "Corrupt page")
            with self.assertRaisesRegex(WorkspaceError, "Corrupt page"):
                jobs.origin("a")

    def test_buyer_recency_and_event_identity_are_distinct(self):
        import asyncio
        from datetime import UTC, datetime, timedelta
        from types import SimpleNamespace
        from polymarket.models.data.activity import Trade
        from polysia import discovery_sample as sample
        from polysia.api.models import DiscoverySample

        now = datetime(2026, 12, 21, 12, tzinfo=UTC)
        wallet = "0x" + "a"*40
        boards = [dict(rows=[dict(address="0x"+digit*40, name="Board", rank=1, pnl="0", volume="1")],
                       source="Polymarket Predictions Data API v2", period=period,
                       observed_at=now.isoformat(), stale=False, next_cursor=None)
                  for period, digit in zip(sample.PERIODS, "12", strict=True)]

        def buy(i, days, event, side="BUY", extra=0):
            return Trade(proxy_wallet=wallet, condition_id=f"0x{i:064x}",
                         timestamp=int((now-timedelta(days=days, seconds=extra)).timestamp()),
                         size=2, price=0.4, side=side, event_slug=event, transaction_hash=f"0x{i:064x}",
                         token_id=str(i), name="Example")

        def cohort(*trades):
            async def first_page():
                return SimpleNamespace(items=trades, has_more=False)
            provider = SimpleNamespace(list_trades=lambda **kw: SimpleNamespace(first_page=first_page))
            events = asyncio.run(sample.participants(provider))
            return sample.cohort(boards, dict(**events, stale=False, observed_at=now.isoformat()))

        old = buy(1, 10, "known")
        for slug in (None, "", "  "):
            missing = buy(2, 1, slug)
            self.assertFalse(cohort(missing)["findings"])
            for frame in (cohort(old, missing), cohort(missing, old)):
                buyer = DiscoverySample.model_validate(explore.sample_projection(boards[0], frame)).buyers[0]
                self.assertEqual((buyer.events, buyer.activity.purchases, buyer.priority), (1, 2, "recent"))
                self.assertEqual(datetime.fromisoformat(buyer.at), now-timedelta(days=10))
                self.assertEqual(datetime.fromisoformat(buyer.unattributed_buy_at), now-timedelta(days=1))
                for order in ("light", "sparse"):
                    page = explore.sample_projection(boards[0], frame, frame["revision"]+":"+order+":1")
                    self.assertEqual((page["window"]["total"], page["buyers"]), (0, []))
        for trade, sparse, light in [(buy(2, 1, " known "), 1, 0), (buy(2, 1, "other"), 0, 0),
                                     (buy(2, 1, None, "SELL"), 1, 1), (buy(2, 7, None), 0, 0),
                                     (buy(2, 7, None, extra=1), 0, 1), (buy(2, 21, None), 0, 1),
                                     (buy(2, 21, None, extra=1), 1, 1)]:
            frame = cohort(old, trade)
            self.assertEqual([len(sample.ordered_buyers(frame, k)) for k in ("sparse", "light")], [sparse, light])
        for duplicate in (old, buy(1, 1, None)):
            facts = cohort(old, duplicate)["findings"][wallet]["activity"]
            self.assertIsNone(facts["bought_usdc"])
            self.assertEqual(facts["ambiguous"], 1)

    def test_outside_both_boards_and_saving_a_verified_empty_standing(self):
        from datetime import UTC, datetime, timedelta
        from decimal import Decimal
        from types import SimpleNamespace
        from tests.research_fixture import Page, PublicObservations
        from polysia import discovery_sample
        from polysia.api.models import DiscoverySample, Standing

        def wallet(i):
            return f"0x{i:040x}"

        calls = []
        clock = datetime.now(UTC)
        class Provider(PublicObservations):
            def list_trader_leaderboard(self, *, category, window, sort_by, page_size):
                calls.append((category,window,sort_by,page_size))
                offset = 0 if window == "all" else 13
                return Page([SimpleNamespace(wallet=wallet(offset+i),user_name="Same",rank=i,
                                             pnl=Decimal(8-i),volume=Decimal(i)) for i in range(1,14)])

            def list_trades(self, **query):
                calls.append(query)
                async def first_page():
                    def trade(i,side="BUY",when=clock):
                        return SimpleNamespace(wallet=wallet(i), condition_id="0x"+"1"*64,
                                               timestamp=when, size=Decimal("0.01"),price=Decimal("0.4"),
                                               side=side,event_slug="shared",transaction_hash=f"0x{i:064x}",
                                               asset_id="12")
                    return SimpleNamespace(items=[trade(13),trade(14),trade(27),trade(27),trade(28,"SELL"),
                                                  trade(29,when=clock-timedelta(days=22)),trade(30,when=clock+timedelta(days=1))],
                                           has_more=True)
                return SimpleNamespace(first_page=first_page)

            async def get_trader_leaderboard_standing(self, *, user, category, window):
                calls.append(user)
                return None

        with (data.sdk_factory.set(Provider), patch.object(explore, "capture_if_available", return_value="a"*64) as capture):
            def scanned():
                all_time, weekly, events = (discovery_sample.read_page(i) for i in range(3))
                frame = discovery_sample.cohort([all_time, weekly], events)
                return DiscoverySample.model_validate(explore.sample_projection(all_time,frame)), frame
            import json
            import os
            from pathlib import Path
            from tempfile import TemporaryDirectory
            from tests.test_discovery_measures import example
            with TemporaryDirectory() as root:
                path = Path(root) / "study.json"
                with patch.dict(os.environ, POLYSIA_DISCOVERY_STUDY=str(path)):
                    ordinary, _ = scanned()
                    path.write_text(json.dumps(example(wallet(27))))
                    pair, frame = scanned()
                    self.assertNotEqual(pair.revision, ordinary.revision)
                    self.assertEqual(pair.buyers[0].study.revision, pair.revision)
                    self.assertEqual(pair.buyers[0].study.full.difference, "1000000")
                    self.assertEqual(scanned()[0], pair)
                    path.write_text("invalid")
                    self.assertEqual(scanned()[0], ordinary)
            self.assertEqual(len(pair.ranked.rows),12)
            self.assertEqual([(r.address,r.events) for r in pair.buyers],[(wallet(27),1)])
            self.assertEqual(pair.basis.additional,1)
            self.assertEqual(pair.basis.participants,4)
            self.assertEqual(pair.buyers[0].activity.ambiguous,1)
            self.assertIsNone(pair.buyers[0].activity.bought_usdc)
            self.assertEqual(calls,[("overall","all","PNL",100),("overall","week","PNL",100),
                                    {"taker_only":False,"page_size":500}])
            capture.assert_not_called()
            for address,revision in ((wallet(13),pair.revision),(wallet(14),pair.revision),(wallet(27),"c"*64)):
                with self.assertRaises(WorkspaceError):
                    explore.wallet("predictions","all",address,discovery=revision,resolve=lambda _:frame)
            self.assertEqual(len(calls),3)
            result=Standing.model_validate(explore.wallet("predictions","all",wallet(27),discovery=pair.revision,resolve=lambda _:frame))
            self.assertEqual(result.rows,[])
            self.assertIsNone(result.projection.rank)
            self.assertFalse(result.projection.standing_available)
            self.assertEqual(result.projection.discovery.buyer,pair.buyers[0])
            self.assertEqual(result.projection.discovery.basis,pair.basis)
            self.assertEqual(calls[3:],[wallet(27)])
            with self.assertRaises(WorkspaceError):
                explore.wallet("predictions","all",wallet(27),discovery=pair.revision)
            capture.assert_called_once()

    def test_observed_cash_keeps_both_roles_separate_from_buy_denominators(self):
        from polysia.discovery_sample import activity
        leg = dict(asset="1",condition="a",at="2026-01-01T00:00:00+00:00",shares="2.5",price="0.4",
                   transaction="0x"+"1"*64,side="BUY")
        fills = [leg,leg|dict(shares="5"), leg|dict(asset="3",condition="b",price="0.000000000000000001"),
                 leg|dict(side="SELL",at="2026-01-02T00:00:00+00:00")]
        facts = activity(fills)
        self.assertEqual((facts["days"],facts["markets"],facts["purchases"],facts["purchased_markets"]),(2,2,3,2))
        self.assertEqual(facts["bought_usdc"],"3.0000000000000000025")
        self.assertEqual(facts["turnover_usdc"],"4.0000000000000000025")
        self.assertIsNone(activity(fills+[leg])["turnover_usdc"])

    def test_priority_does_not_infer_silence_from_a_partial_feed(self):
        from datetime import UTC,datetime,timedelta
        from polysia.discovery_sample import priority
        cutoff=datetime(2026,12,21,tzinfo=UTC)
        for days,seconds,expected in [(7,0,"recent"),(7,1,"light"),(21,0,"light"),(21,1,"unknown")]:
            self.assertEqual(priority(cutoff,cutoff-timedelta(days=days,seconds=seconds)),expected)
        self.assertEqual(priority(cutoff,None),"unknown")
        self.assertEqual(priority(cutoff,None,complete=True),"audit")
        with self.assertRaises(ValueError):
            priority(cutoff,cutoff+timedelta(seconds=1))
