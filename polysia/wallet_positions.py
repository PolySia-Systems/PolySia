"""Credential-free pages of OPEN Predictions positions for a saved trading wallet."""

import re

from polymarket.errors import RequestRejectedError, UnexpectedResponseError, UserInputError
from polymarket.models.types import to_market_condition_id

from polysia import discovery_data
from polysia.workspace_http import WorkspaceError


MARKET_SLUG = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")
ASSET = re.compile(r"[0-9]{1,78}")


def market_identity(slug, condition_id, asset_id):
    if (isinstance(slug, str) and len(slug) <= 256 and MARKET_SLUG.fullmatch(slug)
            and isinstance(asset_id, str) and ASSET.fullmatch(asset_id)):
        try:
            condition = to_market_condition_id(condition_id)
        except TypeError:
            return None
        return {"slug": slug, "condition_id": condition, "asset_id": asset_id}
    return None


def market_rules(fields):
    identity = market_identity(**fields) if set(fields) == {"slug", "condition_id", "asset_id"} else None
    if not identity:
        raise WorkspaceError(400, "A market slug, condition and outcome token are required.")
    slug = fields["slug"]

    async def lookup(client):
        try:
            market = await client.get_market(slug=slug)
        except RequestRejectedError as error:
            if error.status == 404:
                raise WorkspaceError(404, "Polymarket no longer supplies this market.") from error
            raise
        try:
            condition = to_market_condition_id(market.condition_id)
        except TypeError as error:
            raise UnexpectedResponseError("The public source omitted a supported market condition.") from error
        if market.slug != slug:
            raise UnexpectedResponseError("The public source returned a different market.")
        sides = (market.outcomes.yes, market.outcomes.no)
        ids = [side.position_id if market.version == "v2" else side.token_id for side in sides]
        if ids[0] is not None and ids[0] == ids[1]:
            raise UnexpectedResponseError("Both market outcomes have the same token.")
        return {"slug": slug, "condition_id": condition, "question": market.question,
                "rules": market.description or None, "closed": market.state.closed,
                "scheduled_end": market.state.end_date.isoformat() if market.state.end_date else None,
                "source_url": "https://gamma-api.polymarket.com/markets/slug/" + slug,
                "outcomes": {str(asset): side.label for asset, side in zip(ids, sides) if asset is not None}}

    result = discovery_data.public_read(("market-rules", slug), lookup,
                                        source="Polymarket Gamma market", provider="gamma")
    outcome = result["outcomes"].get(fields["asset_id"])
    if result["condition_id"] != identity["condition_id"] or not outcome:
        raise WorkspaceError(409, "The public market and outcome no longer match this position.")
    public = {key: value for key, value in result.items() if key != "outcomes"}
    return dict(public, asset_id=fields["asset_id"], outcome=outcome)


def position_amount(amount):
    if not amount.is_finite() or amount < 0 or len(amount.as_tuple().digits) > 128 or abs(amount.as_tuple().exponent) > 128:
        raise UnexpectedResponseError("Unsupported public position amount.")
    return format(amount.copy_abs() if amount.is_zero() else amount, "f")


def valid_cursor(cursor):
    return isinstance(cursor, str) and 1 <= len(cursor) <= 4096 and cursor.isascii() and cursor.isprintable() and " " not in cursor


def position_page(wallet, cursor=None):
    address = wallet["address"]
    prefix = ("watch-positions", wallet["id"], address)
    first = ("open-positions", address, None)
    if cursor is not None:
        if not valid_cursor(cursor):
            raise WorkspaceError(400, "Invalid position cursor. Start again at the first page.")
        if not discovery_data.issued_continuation(prefix, cursor):
            raise WorkspaceError(409, "This position cursor has expired or changed. Start again at the first page.")

    async def positions(client):
        query = client.list_positions(user=address, status="OPEN", page_size=15)
        try:
            page = await (query.from_cursor(cursor) if cursor else query).first_page()
        except (RequestRejectedError, UserInputError) as error:
            if cursor and (isinstance(error, UserInputError) or error.status == 400):
                discovery_data.discard_rejected_continuation(prefix, cursor, shared_first=first)
                raise WorkspaceError(409, "This position cursor has changed. Start again at the first page.") from error
            raise
        following = page.next_cursor
        ids = {p.asset_id for p in page.items}
        if (len(page.items) > 15 or len(ids) != len(page.items)
                or any(p.wallet.lower() != address or p.status not in ("OPEN","REDEEMABLE") for p in page.items)
                or (following is not None and (not valid_cursor(following) or following == cursor or not page.items or page.limit_reached))):
            raise UnexpectedResponseError("Invalid public position page or continuation.")
        return {"address":address, "currency":"USDC", "cursor":cursor,
                "next_cursor":following, "limit_reached":page.limit_reached, "more":bool(following), "items":[
            {"asset_id":str(p.asset_id), "title":p.title or p.slug or p.condition_id, "outcome":p.outcome, "status":p.status,
             "market_identity":market_identity(getattr(p, "slug", None), getattr(p, "condition_id", None), str(p.asset_id)),
             "shares":position_amount(p.current_size), "value_usdc":position_amount(p.current_value)} for p in page.items]}

    if cursor is None:
        page = discovery_data.public_read(first, positions)
        discovery_data.remember_first_page(prefix, first, page)
    else:
        page = discovery_data.public_read((*prefix, cursor), positions)
    return dict(page, wallet_id=wallet["id"])
