"""Synthetic public observations and reviewed workspace fixtures."""

from contextlib import contextmanager
from datetime import UTC, datetime
from decimal import Decimal
from types import SimpleNamespace as Record
from unittest.mock import patch
from uuid import uuid4

from psycopg import sql

from polysia import discovery_data, discovery_workspace, explore
from polysia.foundation import connect


WALLETS = ["0x" + digit * 40 for digit in "123"]
A, B = WALLETS[:2]


def draft():
    return {"id": str(uuid4()), "revision": 0, "name": "First strategy", "address": WALLETS[0],
            "budget_usd": "75", "entry_usd": "5.25", "policy": 'hold_to_resolution'}


class Page:
    def __init__(self, items, continuation=None):
        self.items = items
        self.continuation = continuation

    def from_cursor(self, cursor):
        if cursor != "next" or not self.continuation:
            raise ValueError("Unexpected provider cursor")
        return self.continuation

    async def first_page(self):
        return Record(items=self.items, next_cursor="next" if self.continuation else None, has_more=bool(self.continuation),
                      limit_reached=False)


class PublicObservations:
    """Only the external SDK is substituted. Keep dispatch, acquisition, clocks and storage intact."""
    environment = object()

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        pass

    def list_trades(self, *, taker_only, page_size):
        if taker_only is not False or page_size != 500:
            raise ValueError("Unexpected participant scope")
        # Cedar also occurs on the second ranking page. The two samples stop
        # at their first pages. A standing must be verified separately.
        when = datetime.now(UTC)
        def purchase(index, wallet, name, shares, instrument):
            return Record(wallet=wallet, name=name, timestamp=when, size=Decimal(shares),
                          price=Decimal("0.5"), side="BUY", event_slug="winter-"+str(instrument),
                          condition_id=f"0x{instrument:064x}", asset_id=str(instrument),
                          transaction_hash=f"0x{index:064x}")
        return Page([purchase(1,A,"Aspen","10",10),purchase(2,WALLETS[2],"Cedar","12",11),
                     purchase(3,WALLETS[2],"Cedar","8",11),purchase(4,WALLETS[2],"Cedar","16",12)])

    def list_trader_leaderboard(self, *, category, window, sort_by, page_size):
        rows = [Record(wallet=address, user_name=name, pnl=Decimal(pnl), volume=Decimal(volume))
                for address, name, pnl, volume in zip(WALLETS, ("Aspen", "Birch", "Cedar"),
                                                      ("80.50", "0.00", "-12.30"), ("100", "300", "200"))]
        if sort_by == "VOLUME":
            rows.sort(key=lambda row: row.volume, reverse=True)
        for rank, row in enumerate(rows, 1):
            row.rank = rank
        return Page(rows[:2], Page(rows[1:]))

    async def get_trader_leaderboard_standing(self, *, user, category, window):
        if user not in WALLETS:
            return None
        rows = self.list_trader_leaderboard(category=category, window=window, sort_by="PNL", page_size=12)
        row = (rows.items + rows.continuation.items[1:])[WALLETS.index(user)]
        return Record(wallet=user, user_name=row.user_name, pnl_rank=row.rank,
                      pnl=row.pnl, volume=row.volume)

    def search(self, *, q, **kwargs):
        profiles = [Record(wallet=w, name=name) for w, name in zip(WALLETS, ("Aspen", "Birch", "Cedar"))
                    if q.lower() in name.lower()]
        return Page([Record(profiles=profiles)])

    def list_activity(self, *, user, **kwargs):
        token = WALLETS.index(user) + 1
        from polymarket.models.data.activity import TradeActivity
        return Page([TradeActivity.model_validate(dict(
            proxy_wallet=user, timestamp=int(datetime.now(UTC).timestamp()), transaction_hash=f"0x{token:064x}",
            type="TRADE", condition_id=f"0x{token:064x}", token_id=str(token), side="BUY", size="10",
            usdc_size="4", price="0.40", outcome="Yes", outcome_index=0, title="QA market", slug=f"m-{token}"))])

    def list_positions(self, *, user, status, page_size):
        token = WALLETS.index(user) + 1
        if status != "OPEN" or page_size != 15:
            raise ValueError("Unexpected position request")
        return Page([Record(wallet=user, status=status, title="QA market", slug=f"m-{token}",
                            asset_id=str(token), condition_id=f"0x{token:064x}", outcome="Yes",
                            current_size=Decimal("3.25"), current_value=Decimal("1.30"))])

    async def get_market(self, *, slug):
        token = slug[2:]
        return Record(version="v2", slug=slug, condition_id=f"0x{int(token):064x}",
                      description='Synthetic rule.\n<img src="/fixture-inert">\nFinal test clause.', question="QA market?",
                      state=Record(accepting_orders=True, closed=False, end_date=None),
                      outcomes=Record(yes=Record(position_id=token, label="Yes"),
                                      no=Record(position_id=token+"0", label="No")))

    async def get_order_book(self, *, asset_id):
        def level(price):
            return Record(price=Decimal(price), size=Decimal("20"))
        asks = [] if asset_id == "2" else [level("0.41" if asset_id == "3" else "0.40")]
        return Record(asset_id=asset_id, condition_id=f"0x{int(asset_id):064x}", timestamp=datetime.now(UTC),
                      asks=asks, bids=[level("0.39")], min_order_size=1, tick_size=Decimal("0.01"),
                      hash="synthetic-book")


def trade(i, side, wallet, when, depth, asset="11"):
    field, px = ("ask", "0.50") if side == "BUY" else ("bid", "0.49")
    return {"id": f"trade-{i}", "leader": wallet, "side": side, "asset": asset,
            "condition": "0x" + "c"*64, "outcome_index": 0, "transaction": f"0x{i:064x}",
            "source_ms": when-80, "received_ms": when, "price": px, "shares":"0.01",
            "book": {field: px, field+"_size": depth, "tick":"0.01", "minimum":"1",
                     "hash":f"book-{i}", "source_ms":when-20, "received_ms":when}}


@contextmanager
def scoped_workspace(schema):
    with connect() as db:
        db.execute(sql.SQL("SET search_path TO {}").format(schema))
        db.commit()
        yield db


def save_selection(fields):
    address = fields["address"]
    period = fields.get("period","week")
    provider = dict(rows=[dict(address=address,name=fields["name"],rank=fields.get("rank"),
                               pnl=None,volume=None)],source=discovery_data.SOURCE,
                    observed_at=datetime.now(UTC).isoformat(),stale=False)
    query = dict(address=address,period=period,family="predictions")
    with patch.object(explore,"standing",return_value=provider):
        observed = explore.wallet(**query)
    return discovery_workspace.save_observation(dict(query,observation_id=observed["observation_id"]))


def review(draft, action="save"):
    from polysia.strategy_terms import review_stamp, terms_id
    from polysia.strategy_models import DraftInput
    fields = DraftInput.model_validate({k: draft[k] for k in DraftInput.model_fields if k in draft}).model_dump(exclude_unset=True)
    with discovery_workspace.connect() as db:
        return review_stamp(discovery_workspace.database_instance(db), action, fields, terms_id(fields))


def save_draft(draft):
    from polysia.drafts import save_draft as persist
    from polysia.strategy_models import CreateReviewedDraft, EditReviewedDraft

    model = EditReviewedDraft if draft["revision"] else CreateReviewedDraft
    return persist(model.model_validate(dict(draft, review=review(draft))))


def reviewed(create, *args, **kwargs):
    from polysia.joint_shadow import PREVIEW
    view = create(*args, **kwargs, review=PREVIEW)
    return create(*args, **kwargs, review=view["review"])


def post_reviewed(client, path, *, json):
    preview = client.post("/api/joint-review", json=json)
    preview.raise_for_status()
    return client.post(path, json=dict(json, review=preview.json()["review"]))


def listed_run(fetch, key, run, **fields):
    """The disposable database can contain more than one page of newer runs."""
    seen = set()
    while True:
        page = fetch(fields)
        for row in page[key]:
            if row["id"] == str(run):
                return row
        cursor = page["next_cursor"]
        if not cursor or cursor in seen:
            raise AssertionError(f"Run {run} missing from {key}")
        seen.add(cursor)
        fields["cursor"] = cursor
