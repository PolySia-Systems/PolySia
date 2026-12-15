"""Contract drift, bounded comparison data and honest budget decisions."""

from unittest import TestCase
from unittest.mock import patch
from uuid import uuid4

from polymarket.errors import RateLimitError, TransportError, UnexpectedResponseError

from polysia import discovery_data as data, explore
from polysia.errors import Failure, WorkspaceError


class ExploreTests(TestCase):
    def test_zero_and_positive_embargo_preserve_scope_without_retrying(self):
        attempts = []
        async def limited(_):
            attempts.append("quota")
            raise RateLimitError("fixture", retry_after=delay)

        async def healthy(_):
            attempts.append("read")
            return {"ok": True}

        for delay in (0, 90, None):
            attempts.clear()
            key = ("wait", str(uuid4()))
            with patch.object(data, "_retry_after", {}), patch.object(data, "monotonic", return_value=200) as clock:
                with self.assertRaises(WorkspaceError):
                    data.public_read(key, limited, provider="perps")
                self.assertEqual(attempts, ["quota"])
                until = 200 + (delay if delay is not None else 30)
                if until > 200:
                    clock.return_value = until - 0.001
                    with self.assertRaises(WorkspaceError):
                        data.public_read(key, healthy, provider="perps")
                    self.assertEqual(attempts, ["quota"])
                clock.return_value = until
                for _ in range(2):
                    self.assertTrue(data.public_read(key, healthy, provider="perps")["ok"])
                self.assertEqual(attempts, ["quota", "read"])

    def test_perps_throttling_does_not_suspend_other_sources(self):
        async def limited(_):
            raise RateLimitError("temporarily limited", retry_after=60)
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
