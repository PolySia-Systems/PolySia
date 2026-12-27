"""Exercise the pinned SDK at the HTTP boundary without a network or a stored signer."""
from unittest import IsolatedAsyncioTestCase
from unittest.mock import patch

from eth_account import Account
import httpx
from polymarket._internal.wallet import derive_beacon_deposit_wallet_address
from polymarket.errors import RequestRejectedError

from polysia import public_sdk as sdk


class ExistingAccount(IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        signer = Account.create()
        self.secret = signer.key.hex()
        self.wallet = derive_beacon_deposit_wallet_address(signer.address, sdk.PRODUCTION_CONFIG.wallet_derivation)
        self.paths = []
        self.listed = ["synthetic"]
        self.status = 200
        self.delegate = Account.create()
        self.registry = []
        self.registry_wallet = self.wallet

        def read(request):
            self.assertEqual(request.method, "GET")
            self.assertNotIn(self.secret, str(request.url))
            path = request.url.path
            self.paths.append(path)
            if path == "/public-profile":
                self.assertEqual(request.url.params["address"].lower(), signer.address.lower())
                return httpx.Response(200, json={"proxyWallet": self.wallet})
            self.assertEqual(request.url.host, "clob.polymarket.com")
            expected = signer
            if self.registry and path != "/v1/user/session-signers":
                expected = self.delegate
            self.assertEqual(request.headers["POLY_ADDRESS"].lower(), expected.address.lower())
            if path == "/v1/user/session-signers":
                return httpx.Response(200, json=dict(wallet=self.registry_wallet, signers=self.registry))
            if path == "/auth/derive-api-key":
                return httpx.Response(200, json=dict(apiKey="synthetic", passphrase="fixture", secret="dGVzdA=="))
            self.assertEqual(request.headers["POLY_API_KEY"], "synthetic")
            if path == "/auth/api-keys":
                return httpx.Response(self.status, json={"apiKeys": self.listed})
            if path == "/balance-allowance":
                self.assertEqual(dict(request.url.params), {"signature_type": "3", "asset_type": "COLLATERAL"})
                return httpx.Response(200, json={"balance": "0", "allowances": {}})
            self.fail("Unexpected outbound account request")

        factory = httpx.AsyncClient
        self.enterContext(patch.object(httpx, "AsyncClient", side_effect=lambda **options:
            factory(**options, transport=httpx.MockTransport(read), trust_env=False)))
        self.enterContext(patch.object(sdk, "Metered", side_effect=lambda transport, *_: transport))

    async def test_owner_reconnect_zero_and_request_fence(self):
        for _ in range(2):
            grant, balance = await sdk.existing_owner(self.secret, lambda: None)
            self.assertEqual(grant.wallet, self.wallet.lower())
            self.assertEqual(balance.balance, 0)
            self.assertNotIn("synthetic", repr(grant))
            async with sdk.account_reader(lambda: None, grant) as service:
                with self.assertRaises(sdk.AccountRefused):
                    await service._client.post("/auth/api-key")
                with self.assertRaises(sdk.AccountRefused):
                    await service._client.get("/balance-allowance/update")
        self.assertEqual(self.paths, ["/public-profile", "/auth/derive-api-key",
                                      "/auth/api-keys", "/balance-allowance"] * 2)

    async def test_unlisted_and_unauthorized_do_not_create(self):
        self.listed = []
        with self.assertRaises(sdk.AccountRefused):
            await sdk.existing_owner(self.secret, lambda: None)
        self.status = 401
        with self.assertRaises(RequestRejectedError):
            await sdk.existing_owner(self.secret, lambda: None)
        self.assertEqual(self.paths, ["/public-profile", "/auth/derive-api-key", "/auth/api-keys"] * 2)

    async def test_classification_fallback_and_malformed_key_stop_before_authentication(self):
        self.wallet = "0x" + "1" * 40
        for key in ("public", self.secret):
            with self.assertRaises(sdk.AccountRefused):
                await sdk.existing_owner(key, lambda: None)
        self.assertEqual(self.paths, ["/public-profile"])

    async def test_only_the_owner_can_prove_the_exact_active_session(self):
        from time import time
        owner, _ = await sdk.existing_owner(self.secret, lambda: None)
        key = self.delegate.key.hex()
        active = dict(address=self.delegate.address, scopes=["CLOB"], valid_until=int(time())+3600)
        for rows in ([], [dict(active, valid_until=1)], [dict(active, scopes=["COMBOSRFQ"])],
                     [dict(active, address=owner.address)], [active, active]):
            self.paths.clear()
            self.registry = rows
            with self.assertRaises(sdk.AccountRefused):
                await sdk.existing_session(key, owner, lambda: None)
            self.assertEqual(self.paths, ["/v1/user/session-signers"])
        self.registry = [active]
        self.registry_wallet = Account.create().address
        with self.assertRaises(sdk.UnexpectedResponseError):
            await sdk.existing_session(key, owner, lambda: None)
        self.registry_wallet = self.wallet
        self.paths.clear()
        grant, balance = await sdk.existing_session(key, owner, lambda: None)
        self.assertEqual((grant.scope, grant.wallet, balance.balance), ("CLOB", owner.wallet, 0))
        self.assertEqual(self.paths, ["/v1/user/session-signers", "/auth/derive-api-key",
                                      "/auth/api-keys", "/balance-allowance", "/v1/user/session-signers"])
        self.registry = [dict(active, scopes=["ALL"])]
        with self.assertRaises(sdk.AccountRefused):
            await sdk.revalidate(grant, lambda: None)
        self.registry = []
        with self.assertRaises(sdk.AccountRefused):
            await sdk.revalidate(grant, lambda: None)
