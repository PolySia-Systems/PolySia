"""Local public-address bookmarks and bounded official Predictions position reads."""

from concurrent.futures import ThreadPoolExecutor
from contextvars import copy_context
from datetime import UTC, datetime
from decimal import Decimal, localcontext
from threading import BoundedSemaphore
from uuid import UUID

from polymarket.errors import UnexpectedResponseError
from polysia import discovery_data
from polysia.value_types import address_value
from polysia.public_sdk import wallet_kind
from polysia.foundation import connect
from polysia.wallet_positions import position_page
from polysia.errors import Failure, WorkspaceError


OVERVIEW_LIMIT = 4
_overview_capacity = BoundedSemaphore(1)


def create_schema(db):
    # Retain only used UUIDs after deletion. A delayed create cannot resurrect a bookmark.
    db.execute("CREATE TABLE watch_identities (id uuid PRIMARY KEY)")
    db.execute("""
        CREATE TABLE watched_wallets (
            id uuid PRIMARY KEY,
            address text UNIQUE NOT NULL CHECK (address ~ '^0x[0-9a-f]{40}$'),
            label text NOT NULL CHECK (length(label) BETWEEN 1 AND 60),
            revision integer NOT NULL DEFAULT 1 CHECK (revision > 0)
        )
    """)


def list_wallets():
    with connect() as db:
        return [{"id": str(key), "address": address, "label": label, "revision":revision}
                for key, address, label, revision in db.execute("SELECT id,address,label,revision FROM watched_wallets ORDER BY label,id")]


def create_wallet(bookmark):
    with connect() as db:
        if not db.execute("INSERT INTO watch_identities VALUES (%s) ON CONFLICT DO NOTHING RETURNING id",
                          (bookmark.id,)).fetchone():
            raise WorkspaceError(Failure.CONFLICT, "This bookmark identity has already been used.")
        if not db.execute("""
            INSERT INTO watched_wallets (id,address,label) VALUES (%s,%s,%s)
            ON CONFLICT(address) DO NOTHING RETURNING id
        """, (bookmark.id, bookmark.address, bookmark.label)).fetchone():
            raise WorkspaceError(Failure.CONFLICT, "This address is already watched.")
    return bookmark.model_dump() | {"revision":1}


def rename_wallet(bookmark):
    with connect() as db:
        row = db.execute("""
            UPDATE watched_wallets SET label=%s, revision=revision+1
            WHERE id=%s AND address=%s AND revision=%s RETURNING revision
        """, (bookmark.label, bookmark.id, bookmark.address, bookmark.revision)).fetchone()
        if not row:
            raise WorkspaceError(Failure.CONFLICT, "Refresh the saved bookmark before renaming it.")
    return bookmark.model_dump() | {"revision":row[0]}


def remove_wallet(bookmark):
    with connect() as db:
        row = db.execute("SELECT address,revision FROM watched_wallets WHERE id=%s FOR UPDATE",
                         (bookmark.id,)).fetchone()
        if not row:
            return {"removed":False}
        if row != (bookmark.address, bookmark.revision):
            raise WorkspaceError(Failure.CONFLICT, "Refresh the saved bookmark before removing it.")
        removed = db.execute("DELETE FROM watched_wallets WHERE id=%s RETURNING id", (bookmark.id,)).fetchone()
        return {"removed":removed is not None}


def key_value(fields):
    try:
        if set(fields) == {"id"}:
            return UUID(str(fields["id"]))
    except ValueError:
        pass
    raise WorkspaceError(Failure.INVALID, "Choose one saved wallet.")


def saved_wallet(fields):
    key = key_value(fields)
    with connect() as db:
        row = db.execute("SELECT address,label,revision FROM watched_wallets WHERE id=%s", (key,)).fetchone()
    if not row:
        raise WorkspaceError(Failure.ABSENT, "This watched wallet is unavailable.")
    return {"id":str(key), "address":row[0], "label":row[1], "revision":row[2]}


def report(fields):
    output = saved_wallet(fields)
    try:
        output["positions"] = position_page(output)
    except WorkspaceError as error:
        output["positions"] = {"unavailable":True, "temporary":error.kind is Failure.UNAVAILABLE}
    output["portfolio"] = read_position_value(output["address"])
    output.update(confirmed_wallet(fields, output))
    return output


def confirmed_wallet(fields, original):
    # A removal, re-add or rename can commit while the provider is responding.
    current = saved_wallet(fields)
    if current["address"] != original["address"]:
        raise WorkspaceError(Failure.CONFLICT, "The saved wallet has changed.")
    return current


def read_position_value(address):
    async def portfolio(client):
        row = await client.get_portfolio_value(user=address)
        # In the pinned SDK PortfolioValue defines the USDC unit and a Decimal value.
        amount = row.value
        if row.wallet.lower() != address or not amount.is_finite() or amount < 0:
            raise UnexpectedResponseError("Invalid public position valuation or wallet.")
        # Bound rendering and exact addition even for pathological provider exponents.
        if len(amount.as_tuple().digits) > 256 or abs(amount.as_tuple().exponent) > 256:
            raise UnexpectedResponseError("Unsupported public valuation precision.")
        return {"usdc":format(amount, "f")}

    try:
        return discovery_data.public_read(("watch", "portfolio", address), portfolio)
    except WorkspaceError as error:
        return {"unavailable":True, "temporary":error.kind is Failure.UNAVAILABLE}


def overview(page=1):
    if not _overview_capacity.acquire(blocking=False):
        raise WorkspaceError(Failure.UNAVAILABLE, "A wallet overview is being read. Retry shortly.")
    try:
        wallets = sorted(list_wallets(), key=lambda row: row["address"])
        # The unique canonical address in watched_wallets is the counting identity.
        pages = max(1, (len(wallets) + OVERVIEW_LIMIT - 1) // OVERVIEW_LIMIT)
        page = min(page, pages)
        offset = (page - 1) * OVERVIEW_LIMIT
        batch = wallets[offset:offset + OVERVIEW_LIMIT]
        original = {w["id"]:w["address"] for w in wallets}
        values = {}
        if batch:
            with ThreadPoolExecutor(max_workers=len(batch)) as pool:
                values = {row["id"]: (row["address"], value) for row, value in
                          zip(batch, (task.result() for task in [pool.submit(copy_context().run, read_position_value, w["address"]) for w in batch]))}
        # A removal, replacement or rename may have committed while reads were in flight.
        current = list_wallets()
    finally:
        _overview_capacity.release()
    now = datetime.now(UTC)
    rows = []
    amounts = []
    observed = []
    for row in current:
        entry = values.get(row["id"])
        if not entry and original.get(row["id"]) == row["address"]:
            cached = discovery_data.fresh_cached_read(("watch", "portfolio", row["address"]))
            if cached:
                entry = row["address"], cached
        detail = {"status":"deferred"}
        if entry and entry[0] == row["address"]:
            value = entry[1]
            if value.get("unavailable"):
                detail = {"status":"unavailable" if value["temporary"] else "incompatible"}
            else:
                stamp = datetime.fromisoformat(value["observed_at"])
                age = (now - stamp).total_seconds()
                fresh = not value["stale"] and 0 <= age < discovery_data.FRESH_SECONDS
                detail = {"status":"fresh" if fresh else "stale", "usdc":value["usdc"],
                          "observed_at":value["observed_at"]}
                if fresh:
                    amounts.append(Decimal(value["usdc"]))
                    observed.append(stamp)
        rows.append(dict(row, **detail))
    # Each validated amount has <=256 digits and <=256 places. Allow alignment and carry.
    with localcontext() as context:
        context.prec = 770
        subtotal = format(sum(amounts), "f") if amounts else None
    current_pages = max(1, (len(rows) + OVERVIEW_LIMIT - 1) // OVERVIEW_LIMIT)
    return dict(wallets=rows, currency="USDC", source=discovery_data.SOURCE,
                page=min(page, current_pages), pages=current_pages,
                read_at=now.isoformat(), oldest_observed_at=min(observed).isoformat() if observed else None,
                newest_observed_at=max(observed).isoformat() if observed else None,
                fresh_seconds=discovery_data.FRESH_SECONDS, limit=OVERVIEW_LIMIT,
                fresh_count=len(amounts), wallet_count=len(rows), subtotal_usdc=subtotal,
                complete=bool(rows) and len(amounts) == len(rows))


def resolve_wallet(fields):
    """Resolve public provider identity without opening an account session."""
    if set(fields) != {"address"}:
        raise WorkspaceError(Failure.INVALID, "Provide one public signer or profile address.")
    address = address_value(fields["address"])

    async def lookup(client):
        row = await client.get_public_profile(address)
        if not row or not row.wallet:
            raise WorkspaceError(Failure.ABSENT, "Polymarket has no public trading wallet for this address.")
        wallet = address_value(str(row.wallet))
        kind = None
        if wallet != address:
            canonical = await client.get_public_profile(wallet)
            if not canonical or not canonical.wallet or canonical.wallet.lower() != wallet:
                raise UnexpectedResponseError("The provider profile and trading-wallet lookups disagree.")
            kind = wallet_kind(address, wallet)
        return {"requested_address":address, "trading_wallet":wallet, "wallet_type":kind, "access":"view_only"}

    return discovery_data.public_read(("watch-resolve",address), lookup,
                                      source="Polymarket Gamma public profile", provider="gamma")


def positions(fields, cursor=None):
    wallet = saved_wallet(fields)
    page = position_page(wallet, cursor)
    confirmed_wallet(fields, wallet)
    return page
