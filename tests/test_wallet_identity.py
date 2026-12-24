"""Public wallet identity evidence and authority boundaries at the pinned SDK."""

from concurrent.futures import ThreadPoolExecutor
from threading import Event
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, patch

from polymarket._internal.environment import PRODUCTION_CONFIG
from polymarket._internal.wallet import derive_uups_deposit_wallet_address
from polysia import discovery_data, watch_accounts
from polysia.errors import Failure, WorkspaceError


class WalletIdentity(unittest.TestCase):
    def lookup(self, address, responses):
        async def run(_, operation, **kwargs):
            return await operation(SimpleNamespace(get_public_profile=AsyncMock(side_effect=responses)))
        import asyncio
        with patch.object(discovery_data,"public_read",side_effect=lambda *a,**kw: asyncio.run(run(*a,**kw))):
            return watch_accounts.resolve_wallet({"address":address})

    def test_signer_and_canonical_wallet_match(self):
        signer="0x"+"7"*40
        wallet=derive_uups_deposit_wallet_address(signer,PRODUCTION_CONFIG.wallet_derivation)
        rows=[SimpleNamespace(wallet=wallet),SimpleNamespace(wallet=wallet)]
        result=self.lookup(signer,rows)
        self.assertEqual((result["trading_wallet"],result["wallet_type"],result["access"]),
                         (wallet.lower(),"DEPOSIT_WALLET","view_only"))

    def test_wallet_submitted_directly_cannot_verify_signer(self):
        wallet="0x"+"1"*40
        result=self.lookup(wallet,[SimpleNamespace(wallet=wallet)])
        self.assertIsNone(result["wallet_type"])
        self.assertEqual(result["access"],"view_only")

    def test_unknown_signer_and_conflicting_public_evidence(self):
        signer="0x"+"2"*40
        wallet="0x"+"3"*40
        result=self.lookup(signer,[SimpleNamespace(wallet=wallet)]*2)
        self.assertIsNone(result["wallet_type"])
        from polymarket.errors import UnexpectedResponseError
        with self.assertRaises(UnexpectedResponseError):
            self.lookup(signer,[SimpleNamespace(wallet=wallet),SimpleNamespace(wallet=signer)])
        with self.assertRaises(WorkspaceError):
            self.lookup(signer,[None])

    def test_definitive_result_supersedes_older_inflight_read(self):
        self.enterContext(patch.object(discovery_data, "public_client", return_value=AsyncMock()))
        started, release = Event(), Event()
        key = ("identity-order", "synthetic")

        async def slow(_):
            started.set()
            if not release.wait(5):
                raise AssertionError("Earlier request was never released.")
            return {"wallet":"earlier"}

        async def missing(_):
            raise WorkspaceError(Failure.ABSENT, "Missing profile.")

        with ThreadPoolExecutor() as pool:
            earlier = pool.submit(discovery_data.public_read, key, slow)
            try:
                self.assertTrue(started.wait(5))
                with self.assertRaises(WorkspaceError) as definitive:
                    discovery_data.public_read(key,missing)
                self.assertEqual(definitive.exception.kind,Failure.ABSENT)
            finally:
                release.set()
            with self.assertRaises(WorkspaceError) as late:
                earlier.result(timeout=5)
            self.assertEqual(late.exception.kind,Failure.UNAVAILABLE)
        self.assertNotIn(key,discovery_data._cache)
        self.assertNotIn(key,discovery_data._latest_read)
