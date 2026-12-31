"""Exact decoding at the pinned SDK's public HTTPX boundary."""

import asyncio
from contextlib import asynccontextmanager, contextmanager
from contextvars import ContextVar
from datetime import UTC, datetime
from decimal import Decimal
import re
from time import monotonic, time
from threading import local

from polysia.public_http import retry_delay
from polysia.public_transport import Metered, urgent
from functools import partial

import httpx
from polymarket import AsyncPublicClient
from polymarket.errors import PolymarketError, RequestRejectedError, TransportError, UnexpectedResponseError
from polymarket._internal.environment import PRODUCTION_CONFIG
from polymarket._internal.wallet import try_classify_wallet_type
from polymarket._internal.actions import auth, account, session_keys
from polymarket._internal.actions.orders.allowance import resolve_order_balance_allowance_target
from polymarket._internal.actions.orders.context import resolve_order_exchange_address
from polymarket._internal.l1_auth import sign_api_key_auth
from polymarket.clients._transport import AsyncTransport, TransportOptions
from polymarket.clients.async_secure import _make_l2_header_resolver
from eth_account import Account
from dataclasses import dataclass, field

from polysia.errors import reject_number, unique_pairs, WorkspaceError


def members(pairs):
    try:
        return unique_pairs(pairs)
    except WorkspaceError:
        raise ValueError("Duplicate provider field") from None


class PublicQuotaExhausted(PolymarketError):
    """Stop the SDK's additional rate-limit loop after transport admission is spent."""


async def exact_numbers(response):
    if response.status_code == 429:
        raise PublicQuotaExhausted("Public provider cooldown")
    # The pinned SDK calls Response.json() with no decoder options. Bind the options
    # to this one response before any SDK model can observe a binary float.
    if response.is_success:
        response.json = partial(
            response.json, parse_float=Decimal, parse_constant=reject_number, object_pairs_hook=members
        )


def public_client():
    # AsyncPublicClient has no transport factory. Keep the only HTTPX pool
    # adaptation here, before the client escapes, and reject alternate routes.
    client = AsyncPublicClient()
    async def unsupported(request):
        raise UnexpectedResponseError("Unsupported SDK service")

    for service in (client._ctx.rfq, client._ctx.perps):
        service._client.event_hooks["request"].append(unsupported)
    for service, group in ((client._ctx.data, "data"), (client._ctx.gamma, "gamma"), (client._ctx.clob, "book")):
        http = service._client
        if http._mounts or http.follow_redirects:
            raise RuntimeError("Unmetered SDK transport route")
        http._transport = Metered(http._transport, group, retry_delay)
        http.event_hooks["response"].append(exact_numbers)
    return client


# Installed HTTP requests run on worker threads. Keep the SDK and its connection
# pool on the application loop, just like the existing Perps transport.
current = ContextVar("public_connection", default=None)
_worker = local()


@asynccontextmanager
async def borrowed(factory):
    loop = asyncio.get_running_loop()
    worker = getattr(_worker, "pool", None)
    connection = current.get()
    if worker and worker.loop is loop and factory is public_client:
        if worker.client is None:
            worker.client = factory()
        yield worker.client
    elif connection and connection[0] is loop:
        yield connection[1]
    else:
        async with factory() as client:
            yield client


def run_read(coro):
    connection = current.get()
    if not connection:
        return asyncio.run(coro)
    future = asyncio.run_coroutine_threadsafe(coro, connection[0])
    try:
        return future.result(timeout=14)
    finally:
        future.cancel()


@dataclass
class _WorkerPool:
    loop: asyncio.AbstractEventLoop
    client: AsyncPublicClient | None = None

    def discard(self):
        client, self.client = self.client, None
        if client is not None:
            self.loop.run_until_complete(client.close())


@contextmanager
def worker_connections():
    if getattr(_worker, "pool", None):
        yield
        return
    with asyncio.Runner(loop_factory=asyncio.new_event_loop) as runner:
        pool = _worker.pool = _WorkerPool(runner.get_loop())
        try:
            yield
        finally:
            # Shadow's supervisor exits this context after its worker thread terminates.
            if getattr(_worker, "pool", None) is pool:
                del _worker.pool
            pool.discard()


def connection_failed(error):
    # A partial acquisition can carry useful results and chain the underlying
    # transport failure. Preserve that exception, including the independent facts.
    seen = set()
    while error is not None and id(error) not in seen:
        if isinstance(error, (TransportError, httpx.TransportError, ConnectionError, TimeoutError, asyncio.CancelledError)):
            return True
        seen.add(id(error))
        error = error.__cause__
    return False


def protected_read(coro):
    token = urgent.set(True)
    try:
        pool = getattr(_worker, "pool", None)
        if pool is None:
            return asyncio.run(coro)
        try:
            return pool.loop.run_until_complete(coro)
        except (Exception, asyncio.CancelledError) as error:
            # Retire a failed pool once. Only a new, independently admitted read may replace it.
            if connection_failed(error):
                pool.discard()
            raise
    finally:
        urgent.reset(token)


def wallet_kind(address, wallet):
    return try_classify_wallet_type(signer=address, wallet=wallet, config=PRODUCTION_CONFIG.wallet_derivation)


class AccountRefused(Exception):
    """Only fixed, owner-facing reasons may cross the private adapter."""


@dataclass(frozen=True, slots=True)
class ReadGrant:
    address: str
    wallet: str
    credentials: object = field(repr=False)
    owner: "ReadGrant | None" = field(default=None, repr=False)
    valid_until: datetime | None = None
    scope: str | None = None


@dataclass(frozen=True, slots=True)
class OwnerRegistry:
    """Only owner-authenticated registry reads enter the SDK's owner context."""
    secure_clob: AsyncTransport
    wallet: str
    wallet_type = "DEPOSIT_WALLET"
    signer_type = "OWNER"


async def delegation(owner, address, check):
    if (owner.owner is not None or owner.address.lower() == address.lower()
            or wallet_kind(owner.address, owner.wallet) != "DEPOSIT_WALLET"):
        raise AccountRefused("Verify the Deposit Wallet owner first.")
    async with account_reader(check, owner, registry=True) as service:
        rows = await session_keys.fetch_session_keys(OwnerRegistry(service, owner.wallet))
    matches = [key for key in rows if key.address.lower() == address.lower()]
    if (len(matches) != 1 or matches[0].valid_until <= datetime.now(UTC)
            or matches[0].scopes not in (("CLOB",), ("ALL",))):
        raise AccountRefused("No active CLOB session was verified for this wallet.")
    return matches[0].valid_until, str(matches[0].scopes[0])


async def revalidate(grant, check, *, authenticated=False):
    if grant.owner:
        current = await delegation(grant.owner, grant.address, check)
        if current != (grant.valid_until, grant.scope):
            raise AccountRefused("The upstream session changed. Verify access again.")
    if not authenticated:
        # A public position feed or a local page cannot prove that the linked
        # signer's API credential is still active.
        async with account_reader(check, grant) as service:
            await require_existing(service, grant)


@asynccontextmanager
async def account_reader(check, grant=None, *, registry=False, venue_order=None):
    """Never bootstrap, deploy, refresh allowance or follow a redirect on a read."""
    origin = PRODUCTION_CONFIG.clob_url
    if origin != "https://clob.polymarket.com" or PRODUCTION_CONFIG.chain_id != 137:
        raise AccountRefused("The installed network could not be verified.")
    permitted = {"/auth/derive-api-key"} if grant is None else {
        "/auth/api-keys", "/balance-allowance", "/auth/ban-status/closed-only",
        "/data/wallet-open-orders", "/data/trades",
    }
    if registry:
        if not grant or grant.owner:
            raise AccountRefused("Verify the wallet owner first.")
        permitted = {"/v1/user/session-signers"}
    if venue_order is not None:
        if registry or not grant or not re.fullmatch(r"0x[0-9a-f]{64}", venue_order):
            raise AccountRefused("A verified venue order is required.")
        permitted.add("/data/order/"+venue_order)

    async def verify(request):
        if (request.method != "GET" or request.url.path not in permitted
                or str(request.url.copy_with(query=None)) != origin + request.url.path):
            raise AccountRefused("Unsupported account request. No change was sent.")
        check()

    # The locked L2 resolver requires only the public address and existing credentials.
    # The private signing key is never part of a connected account.
    resolver = _make_l2_header_resolver(grant, grant.credentials) if grant else None
    options = TransportOptions()
    pool = httpx.AsyncHTTPTransport(http2=options.http2, limits=options.limits, trust_env=False)
    async with httpx.AsyncClient(
        base_url=origin, timeout=options.timeout, follow_redirects=False, trust_env=False,
        transport=Metered(pool, "book", retry_delay, check=check),
        event_hooks={"request": [verify], "response": [exact_numbers]},
    ) as http:
        yield AsyncTransport(base_url=origin, header_resolver=resolver, client=http)


async def order_receipt(service, venue_order):
    path, params = account.build_get_order_request(order_id=venue_order)
    order = account.parse_open_order(await service.get_json(path, params=params), order_id=venue_order)
    if order.id != venue_order:
        raise UnexpectedResponseError("Order identity changed")
    return order


async def collateral(service):
    path, params = account.build_balance_allowance_request(asset_type="COLLATERAL", signature_type=3)
    balance = account.parse_balance_allowance(await service.get_json(path, params=params))
    if not 0 <= balance.balance < 10**20 or any(value < 0 for value in balance.allowances.values()):
        raise AccountRefused("The collateral units could not be verified.")
    return balance


async def sale_approved(service, market, shares):
    """Use the locked SDK's token type and exchange. No refresh or approval request."""
    asset = market["asset"]
    kind, token = resolve_order_balance_allowance_target(side="SELL",asset_id=asset)
    path, params = account.build_balance_allowance_request(asset_type=kind,asset_id=token,signature_type=3)
    balance = account.parse_balance_allowance(await service.get_json(path,params=params))
    reported = {key.lower():value for key,value in balance.allowances.items()}
    exchange = resolve_order_exchange_address(PRODUCTION_CONFIG,asset_id=asset,neg_risk=market["neg_risk"])
    spenders = {exchange.lower()}
    if market["neg_risk"]:
        spenders.add(PRODUCTION_CONFIG.neg_risk_adapter.lower())
    return (len(reported)==len(balance.allowances) and Decimal(balance.balance).scaleb(-6)==shares
            and all(reported.get(spender,0)>=max(1,balance.balance) for spender in spenders))


def local_signer(secret):
    if not re.fullmatch(r"(?:0x)?[0-9a-fA-F]{64}", secret):
        raise AccountRefused("Check the signing key format.")
    try:
        return Account.from_key(secret)
    except (ValueError, TypeError, OverflowError):
        raise AccountRefused("Check the signing key format.") from None


async def existing_owner(secret, check):
    """Resolve the existing Polygon Deposit Wallet without creating any permission."""
    signer = local_signer(secret)
    check()
    async with public_client() as client:
        profile = await client.get_public_profile(signer.address)
    wallet = profile and profile.wallet
    if not wallet or wallet_kind(signer.address, wallet) != "DEPOSIT_WALLET":
        raise AccountRefused("No existing owner Deposit Wallet was verified. Check the account and signer.")
    return await existing_read(signer, wallet.lower(), check)


def owner_read_grant(address, wallet, credentials):
    """Reconstruct only L2 read access from the protected worker handoff."""
    if wallet_kind(address,wallet)!="DEPOSIT_WALLET":
        raise AccountRefused("The worker did not resolve an owner Deposit Wallet.")
    return ReadGrant(address,wallet,auth.parse_api_key_creds(credentials))


async def existing_session(secret, owner, check):
    signer = local_signer(secret)
    expiry, scope = await delegation(owner, signer.address, check)
    return await existing_read(signer, owner.wallet, check, owner, expiry, scope)


async def require_existing(service, grant):
    keys = await auth.fetch_api_keys(service)
    if grant.credentials.key not in keys:
        raise AccountRefused("The existing API permission is inactive. Check access at Polymarket.")
    return keys


async def owner_only(grant, check):
    """Current signer coverage. A session's own trades cannot cover its siblings."""
    if grant.owner or wallet_kind(grant.address,grant.wallet)!="DEPOSIT_WALLET":
        return False
    async with account_reader(check,grant,registry=True) as service:
        signers = await session_keys.fetch_session_keys(OwnerRegistry(service,grant.wallet))
    return not signers


async def existing_read(signer, wallet, check, owner=None, expiry=None, scope=None):
    async with account_reader(check) as transport:
        signature = sign_api_key_auth(signer, chain_id=137, timestamp=int(time()), nonce=0)
        credentials = await auth.derive_api_key(transport, signature)
    grant = ReadGrant(signer.address, wallet, credentials, owner, expiry, scope)
    async with account_reader(check, grant) as service:
        await require_existing(service, grant)
        balance = await collateral(service)
    await revalidate(grant, check, authenticated=True)
    check()
    return grant, balance


async def closed_only(service):
    path, params = account.build_closed_only_mode_request()
    return account.parse_closed_only_mode(await service.get_json(path, params=params))


def activity_pages(client, wallet, start, end, cursor):
    pages = client.list_activity(user=wallet, start=start, end=end, sort_direction="DESC", page_size=100)
    return pages.from_cursor(cursor) if cursor else pages


async def trade_pages(service, cursor=None, *, asset=None, after=None, before=None, trade=None):
    while True:
        path, params = account.build_list_account_trades_request(
            cursor=cursor, asset_id=asset, id=trade, after=after, before=before)
        raw = await service.get_json(path, params=params)
        page = account.parse_account_trades_page(raw)
        if not isinstance(raw.get("next_cursor"), str) or not raw["next_cursor"]:
            raise UnexpectedResponseError("Missing signer trade cursor")
        yield page
        if not page.has_more:
            break
        cursor = page.next_cursor


async def wallet_orders(service):
    """Require the wallet route's explicit empty terminal cursor, including on empty pages."""
    cursor, seen, pages = None, set(), []
    # Current commitments cannot be joined across observations. Keep both reads
    # within the freshness window and the transport's ordinary request budget.
    deadline = monotonic()+30
    while monotonic()<deadline:
        path, params = account.build_list_wallet_open_orders_request(cursor=cursor)
        page = account.parse_wallet_open_orders_page(await service.get_json(path, params=params))
        pages.append(page)
        if page.limit_reached:
            return ()
        if not page.has_more:
            return pages
        cursor = page.next_cursor
        if not cursor or cursor in seen:
            return ()
        seen.add(cursor)
    return ()
