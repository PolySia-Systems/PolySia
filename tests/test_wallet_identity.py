"""Public wallet identity evidence and authority boundaries at the pinned SDK."""

from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, patch

from polymarket._internal.environment import PRODUCTION_CONFIG
from polymarket._internal.wallet import derive_uups_deposit_wallet_address
from polysia import discovery_data, watch_accounts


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
        with self.assertRaises(discovery_data.DiscoveryError):
            self.lookup(signer,[None])
