"""Local public-address bookmarks and bounded official Predictions position reads."""

from uuid import UUID, uuid4

from polymarket.errors import UnexpectedResponseError
from polysia import discovery_data
from polysia.discovery_schema import address_value
from polysia.foundation import connect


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


def report(fields):
    key = key_value(fields)
    with connect() as db:
        row = db.execute("SELECT address,label FROM watched_wallets WHERE id=%s", (key,)).fetchone()
    if not row:
        raise discovery_data.DiscoveryError(404, "This watched wallet is unavailable.")
    address, label = row

    async def positions(client):
        page = await client.list_positions(user=address, status="OPEN", page_size=15).first_page()
        if any(position.wallet.lower() != address for position in page.items):
            raise UnexpectedResponseError("Returned position belongs to a different wallet.")
        return {"more":bool(page.next_cursor), "items":[
            {"title":p.title or p.slug or p.condition_id, "outcome":p.outcome, "shares":str(p.current_size),
             "value_usdc":str(p.current_value)} for p in page.items]}

    async def portfolio(client):
        value = await client.get_portfolio_value(user=address)
        if value.wallet.lower() != address:
            raise UnexpectedResponseError("Returned portfolio belongs to a different wallet.")
        return {"usdc":str(value.value)}

    output = {"id":str(key), "address":address, "label":label}
    for group, operation in (("positions", positions), ("portfolio", portfolio)):
        try:
            output[group] = discovery_data.public_read(("watch", group, address), operation)
        except discovery_data.DiscoveryError:
            output[group] = {"unavailable":True}
    return output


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
    if name == "resolve-wallet":
        return resolve_wallet(fields)
    if name == "watched":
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
