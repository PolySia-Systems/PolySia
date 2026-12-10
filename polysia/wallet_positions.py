"""Credential-free pages of OPEN Predictions positions for a saved trading wallet."""

from polymarket.errors import RequestRejectedError, UnexpectedResponseError, UserInputError

from polysia import discovery_data
from polysia.workspace_http import WorkspaceError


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
             "shares":position_amount(p.current_size), "value_usdc":position_amount(p.current_value)} for p in page.items]}

    if cursor is None:
        page = discovery_data.public_read(first, positions)
        discovery_data.remember_first_page(prefix, first, page)
    else:
        page = discovery_data.public_read((*prefix, cursor), positions)
    return dict(page, wallet_id=wallet["id"])
