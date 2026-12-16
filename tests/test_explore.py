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
