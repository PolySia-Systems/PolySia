"""Local public-address bookmarks and bounded official Predictions position reads."""

from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from decimal import Decimal, localcontext
from threading import BoundedSemaphore
from uuid import UUID, uuid4

from polymarket.errors import UnexpectedResponseError
from polysia import discovery_data
from polysia.discovery_schema import address_value
from polysia.foundation import connect
from polysia.wallet_positions import position_page


OVERVIEW_LIMIT = 4
_overview_capacity = BoundedSemaphore(1)


def migrate(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS watched_wallets (
            id uuid PRIMARY KEY,
            address text UNIQUE NOT NULL CHECK (address ~ '^0x[0-9a-f]{40}$'),
            label text NOT NULL CHECK (length(label) BETWEEN 1 AND 60)
        )
    """)


def list_wallets():
    with connect() as db:
        return [{"id": str(key), "address": address, "label": label}
                for key, address, label in db.execute("SELECT id,address,label FROM watched_wallets ORDER BY label,id")]


def save_wallet(fields):
    if set(fields) != {"address", "label"}:
        raise discovery_data.DiscoveryError(400, "Provide one public trading wallet address and a label.")
    address = address_value(fields["address"])
    label = fields["label"].strip() if isinstance(fields["label"], str) else ""
    if not 1 <= len(label) <= 60 or not label.isprintable():
        raise discovery_data.DiscoveryError(400, "Use a label of 1 to 60 printable characters.")
    with connect() as db:
        key = db.execute("""
            INSERT INTO watched_wallets (id,address,label) VALUES (%s,%s,%s)
            ON CONFLICT(address) DO UPDATE SET label=EXCLUDED.label RETURNING id
        """, (uuid4(), address, label)).fetchone()[0]
    return {"id":str(key), "address":address, "label":label}


def key_value(fields):
    try:
        if set(fields) == {"id"}:
            return UUID(str(fields["id"]))
    except ValueError:
        pass
    raise discovery_data.DiscoveryError(400, "Choose one saved wallet.")


def saved_wallet(fields):
    key = key_value(fields)
    with connect() as db:
        row = db.execute("SELECT address,label FROM watched_wallets WHERE id=%s", (key,)).fetchone()
    if not row:
        raise discovery_data.DiscoveryError(404, "This watched wallet is unavailable.")
    return {"id":str(key), "address":row[0], "label":row[1]}


def report(fields):
    output = saved_wallet(fields)
    try:
        output["positions"] = position_page(output)
    except discovery_data.DiscoveryError as error:
        output["positions"] = {"unavailable":True, "temporary":error.status == 503}
    output["portfolio"] = read_position_value(output["address"])
    output.update(confirmed_wallet(fields, output))
    return output


def confirmed_wallet(fields, original):
    # A removal, re-add or rename can commit while the provider is responding.
    current = saved_wallet(fields)
    if current["address"] != original["address"]:
        raise discovery_data.DiscoveryError(409, "The saved wallet has changed.")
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
    except discovery_data.DiscoveryError as error:
        return {"unavailable":True, "temporary":error.status == 503}


def overview(page=1):
    if not _overview_capacity.acquire(blocking=False):
        raise discovery_data.DiscoveryError(503, "A wallet overview is being read. Retry shortly.")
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
                          zip(batch, pool.map(read_position_value, [row["address"] for row in batch]))}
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
        raise discovery_data.DiscoveryError(400, "Provide one public signer or profile address.")
    address = address_value(fields["address"])

    async def lookup(client):
        row = await client.get_public_profile(address)
        if not row or not row.wallet:
            raise discovery_data.DiscoveryError(404, "Polymarket has no public trading wallet for this address.")
        wallet = address_value(str(row.wallet))
        kind = None
        if wallet != address:
            canonical = await client.get_public_profile(wallet)
            if not canonical or not canonical.wallet or canonical.wallet.lower() != wallet:
                raise UnexpectedResponseError("The provider profile and trading-wallet lookups disagree.")
            # This pure SDK classifier compares the actual deployed-format addresses.
            # The generic classifier can infer session-key authority on a mismatch.
            from polymarket._internal.environment import PRODUCTION_CONFIG
            from polymarket._internal.wallet import try_classify_wallet_type
            kind = try_classify_wallet_type(signer=address, wallet=wallet,
                                            config=PRODUCTION_CONFIG.wallet_derivation)
        return {"trading_wallet":wallet, "wallet_type":kind, "access":"view_only"}

    return discovery_data.public_read(("watch-resolve",address), lookup,
                                      source="Polymarket Gamma public profile", provider="gamma")


def dispatch(name, fields):
    if name == "watch-positions":
        args = dict(fields)
        cursor = args.pop("cursor", None)
        wallet = saved_wallet(args)
        page = position_page(wallet, cursor)
        confirmed_wallet(args, wallet)
        return page
    if name == "resolve-wallet":
        return resolve_wallet(fields)
    if name == "watched":
        if fields.get("overview") == "1" and set(fields) <= {"overview", "page"}:
            page = fields.get("page", "1")
            if not isinstance(page, str) or not page.isascii() or not page.isdigit() or not 1 <= len(page) <= 8 or int(page) < 1:
                raise discovery_data.DiscoveryError(400, "Choose a positive overview page.")
            return overview(int(page))
        if fields:
            raise discovery_data.DiscoveryError(400, "Wallet listing takes no filters.")
        return {"wallets":list_wallets()}
    if name == "watch":
        return save_wallet(fields)
    if name == "unwatch":
        with connect() as db:
            db.execute("DELETE FROM watched_wallets WHERE id=%s", (key_value(fields),))
        return {"removed":True}
    return report(fields)
