"""An isolated peer with an actual SDK paginator and no transport or signing material."""
from datetime import UTC, datetime, timedelta
from time import sleep
from types import SimpleNamespace
from unittest.mock import patch
from uuid import UUID

import httpx

from polymarket import SecureClient

from polysia.account_access import Identity


A, B, C, D = ["0x" + d * 40 for d in "1234"]


def sdk_wire(handler):
    """Replace only the physical send. Exercise real request hooks and client ownership."""
    transport = httpx.MockTransport(handler)
    return patch.object(httpx.AsyncHTTPTransport, "handle_async_request", transport.handle_async_request)


class Peer:
    actor = "synthetic-owner"
    allowed = True
    delay = 0
    fail_page = False
    fail_tail = False
    repeated_cursor = False
    retry_first = False
    other_wallet = False
    six_places = False
    interrupted = False
    reject = False

    def __init__(self):
        self.accounts = [
            Identity(label="Harbor " + str(i), wallet=wallet, signer=signer, network="Polygon",
                     permission="read", expires=(datetime.now(UTC)+timedelta(hours=2)).isoformat(),
                     session=str(UUID(int=i))) for i, (wallet, signer) in enumerate(((A, C), (B, D)), 1)]
        self.results = {}
        self.pages = []

    def identities(self):
        return self.accounts

    def permitted(self):
        return self.allowed

    def outcome(self, row, action):
        if action != "reconcile":
            status = "revoked" if action == "revoke" else "rejected" if self.reject else "readable"
            self.results[row.operation] = dict(row.model_dump(), status=status)
            if self.interrupted:
                raise TimeoutError
        return self.results[row.operation]

    def active(self, row):
        return self.results.get(row.operation, {}).get("status") == "readable"

    def balance(self, row, check):
        check()
        return dict(wallet=row.wallet, session=row.session, cash="5.00" if row.wallet == A else "2.00", reserved="0.40",
                    currency="pUSD", observed=datetime.now(UTC).isoformat())

    def orders(self, row, check):
        def receive(path, *, params):
            check()
            assert path == "/data/wallet-open-orders"
            self.pages.append(params)
            if self.retry_first:
                self.retry_first = False
                return receive(path, params=params)
            if "cursor" not in params:
                return dict(data=[], next_cursor="next")
            if self.fail_page:
                raise TimeoutError
            if self.repeated_cursor:
                return dict(data=[], next_cursor="next")
            order = dict(id="order", market="0x"+"1"*64, asset_id="12", maker_address=row.wallet,
                         signer_address=D, owner="nested-must-not-leak", side="BUY", price="0.40",
                         original_size="3", size_matched="2", outcome="Yes", order_type="GTC",
                         status="LIVE", created_at=1_800_000_000)
            if self.other_wallet:
                order["maker_address"] = B
            if self.six_places:
                order.update(price="0.400000", original_size="3.000000", size_matched="2.000000")
            if params.get("session_keys") == C:
                return dict(data=[], next_cursor="")
            if params["cursor"] == "next":
                sell = dict(order, id="sell", side="SELL", original_size="1.50", size_matched="0.50")
                return dict(data=[sell, dict(order,**getattr(self,"open_buy",{}))], next_cursor="last")
            if self.fail_tail:
                raise TimeoutError
            return dict(data=[dict(order, id="sell2", side="SELL", original_size="1.25", size_matched="1"),
                              dict(order, id="sell3", side="SELL", asset_id="45",
                                   original_size="0.50", size_matched="0.25")], next_cursor="")

        return SimpleNamespace(
            list_wallet_open_orders=SecureClient.list_wallet_open_orders.__get__(SimpleNamespace(
                _ctx=SimpleNamespace(wallet_type="DEPOSIT_WALLET", secure_clob=SimpleNamespace(get_json=receive)))))

    def section(self, row, section, check):
        check()
        if section == "history":
            raise TimeoutError
        sleep(self.delay)
        return dict(wallet=row.wallet, session=row.session, observed=datetime.now(UTC).isoformat(),
                    section=section, complete=True, continuation=None,
                    holdings=[dict(asset="12", shares="2.00"), dict(asset="45", shares="0.75")])
