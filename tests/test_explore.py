"""Contract drift, bounded comparison data and honest budget decisions."""

from datetime import UTC, datetime, timedelta
from unittest import TestCase
from unittest.mock import patch
from uuid import uuid4

from polymarket.errors import TransportError, UnexpectedResponseError

from polysia import discovery_data as data, explore
from polysia.workspace_http import WorkspaceError


class ExploreTests(TestCase):
    def test_perps_throttling_does_not_suspend_other_sources(self):
        async def limited(_):
            raise explore.RateLimitError("temporarily limited", retry_after=60)
        async def healthy(_):
            return {"ok":True}
        with patch.object(data, "_retry_after", {}):
            with self.assertRaises(WorkspaceError):
                data.public_read(("perps-limit",str(uuid4())), limited, provider="perps")
            for provider in ("data","gamma"):
                self.assertTrue(data.public_read(("read",str(uuid4())), healthy, provider=provider)["ok"])
            with self.assertRaises(WorkspaceError):
                data.public_read(("perps-limit",str(uuid4())), healthy, provider="perps")

    def test_incompatible_source_is_distinct_from_transient_outage(self):
        for error, expected in ((TransportError("outage"), 503), (UnexpectedResponseError("schema"), 502)):
            async def fail(client):
                raise error
            with self.assertRaises(WorkspaceError) as caught:
                data.public_read(("test", str(uuid4())), fail)
            self.assertEqual(caught.exception.status, expected)

    def test_perps_rejects_mismatched_window_and_invalid_offset(self):
        with patch.object(explore, "perps_get", return_value={"window":"day", "sort_by":"pnl"}):
            with self.assertRaises(WorkspaceError) as caught:
                explore.perps("week")
            self.assertEqual(caught.exception.status, 502)
        with self.assertRaises(WorkspaceError) as caught:
            explore.perps("week", cursor="1000")
        self.assertEqual(caught.exception.status, 400)

    def test_rank_and_zero_metric_are_independent(self):
        wallet = "0x" + "0" * 40
        row = explore.perps_row(dict(account=wallet, pnl="0", notional="0"), standing=True)
        self.assertIsNone(row["rank"])
        self.assertEqual(row["pnl"], "0")
        with self.assertRaises(ValueError):
            explore.perps_row(dict(account=wallet, rank=1, pnl="NaN", notional="0"))

    def test_budget_checks_effective_entry_cap_depth_freshness_and_policy(self):
        wallet = "0x" + "0" * 40
        query = dict(address=wallet, budget="25.50", policy="hold_to_resolution")
        now = datetime.now(UTC)
        for cost, depth, seconds, expected in (
                ("6", "5", 0, "No match for this sampled buy"), ("2", "1", 0, "No match for this sampled buy"),
                ("2", "5", 35, "Insufficient evidence"), ("2", "5", 0, "Insufficient evidence")):
            with self.subTest(cost=cost, depth=depth, seconds=seconds):
                book = dict(minimum_cost=cost, minimum="5", depth=depth, at=(now-timedelta(seconds=seconds)).isoformat())
                with patch.object(explore, "market_sample", return_value=dict(book=book, stale=False)):
                    result = explore.dispatch("explore-sample", query)
                self.assertEqual((result["budget"], result["entry_usd"], result["outcome"]), ("25.50", "5.00", expected))
        with patch.object(explore, "market_sample", return_value=dict(book=None, stale=False)) as sample:
            result = explore.dispatch("explore-sample", dict(query, policy="exit_on_later_sale"))
        sample.assert_called_once_with(wallet)
        self.assertEqual((result["outcome"], result["policy"], result["budget"]),
                         ("Insufficient evidence", "exit_on_later_sale", "25.50"))
        with self.assertRaises(WorkspaceError):
            explore.dispatch("explore-sample", dict(query, policy="exit"))
