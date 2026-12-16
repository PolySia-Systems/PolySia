"""Run the installed web application against controlled public SDK observations in QA."""

import sys
from datetime import UTC, datetime
from decimal import Decimal
from types import SimpleNamespace as Record

from polysia import server


WALLETS = ["0x" + digit * 40 for digit in "123"]


class Page:
    def __init__(self, items, continuation=None):
        self.items = items
        self.continuation = continuation

    def from_cursor(self, cursor):
        if cursor != "next" or not self.continuation:
            raise ValueError("Unexpected provider cursor")
        return self.continuation

    async def first_page(self):
        return Record(items=self.items, next_cursor="next" if self.continuation else None,
                      limit_reached=False)


class PublicObservations:
    """Only the external SDK is substituted. Keep dispatch, acquisition, clocks and storage intact."""
    environment = object()

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        pass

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
                      volume_rank=(3, 1, 2)[row.rank-1], pnl=row.pnl, volume=row.volume)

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


def verify_storage(after):
    from polysia import foundation
    with foundation.connect() as db:
        db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        protected = db.execute("""
            SELECT (SELECT count(*) FROM shadow_runs) + (SELECT count(*) FROM shadow_intents)
                + (SELECT count(*) FROM shadow_shared_accounts) + (SELECT count(*) FROM shadow_journal)
                + (SELECT count(*) FROM shadow_observations) + (SELECT count(*) FROM watched_wallets)
        """).fetchone()[0]
        if protected:
            raise RuntimeError("Expected an unused Shadow workspace with no watches or financial records")
        if not after:
            if db.execute("""SELECT EXISTS (SELECT FROM discovery_selections) OR EXISTS (SELECT FROM discovery_drafts)
                            OR EXISTS (SELECT FROM discovery_observations)
                            OR EXISTS (SELECT FROM discovery_settings WHERE revision <> 0)""").fetchone()[0]:
                raise RuntimeError("Expected fresh disposable research storage")
            return
        rows = db.execute("""
            SELECT d.address, d.revision, d.budget_usd::text, d.entry_usd::text, d.policy,
                   s.evidence->>'address', o.address
            FROM discovery_drafts d LEFT JOIN discovery_selections s USING (family, address)
            LEFT JOIN discovery_observations o ON o.id=s.evidence->>'observation_id' AND o.kind='standing'
        """).fetchall()
        if sorted(rows) != [(WALLETS[0], rev, total, entry, "hold_to_resolution", WALLETS[0], WALLETS[0])
                            for rev, total, entry in [(1, "50.00", "5.00"), (3, "65.00", "7.25")]]:
            raise RuntimeError("Unexpected durable draft or standing identity")
        receipts = db.execute("""
            SELECT revision, count(*), count(DISTINCT terms_id)
            FROM draft_receipts GROUP BY revision ORDER BY revision
        """).fetchall()
        if receipts != [(1, 2, 1), (2, 1, 1), (3, 1, 1)]:
            raise RuntimeError("The two layouts must commit identical initial terms exactly once each")
        saved = db.execute("""
            SELECT s.revision, s.visible, s.note='Synthetic local edit',
                   s.evidence->'first_budget_review'->>'budget_usd',
                   s.evidence->'budget_review'->>'budget_usd', p.revision,
                   p.preferences->>'appearance', p.preferences->>'time_zone'
            FROM discovery_selections s CROSS JOIN discovery_settings p
            JOIN discovery_observations a ON a.kind='budget'
            WHERE a.address=s.address AND a.id=s.evidence->'first_budget_review'->>'observation_id'
              AND EXISTS (SELECT FROM discovery_observations b WHERE b.kind='budget' AND b.address=s.address
                          AND b.id=s.evidence->'budget_review'->>'observation_id')
        """).fetchall()
        if saved != [(8, True, True, "65.00", "70.00", 1, "dark", "Europe/Helsinki")]:
            raise RuntimeError("Unexpected bookmark, preference or retained budget effect")
        print("Verified draft, standing, private edit, visibility, decisions, defaults and protected storage.")


def controlled():
    from polysia import foundation, web
    from tests.qa_database import database_enabled
    if not database_enabled("POLYSIA_TEST_DATABASE") or not foundation.status()["ready"]:
        raise RuntimeError("Requires a verified isolated installation.")
    from tests.installed_operations import fixture
    verify_storage(False)
    fixture()
    from tests.account_peer import Peer
    app = web.application(provider=PublicObservations)
    app.state.account_peer = Peer()
    app.state.account_peer.delay = 1.2
    return app


if __name__ == "__main__":
    if sys.argv[1:] == ["serve"]:
        server.launch("tests.installed_research:controlled")
    elif sys.argv[1:] == ["verify"]:
        from polysia import foundation
        from tests.qa_database import database_enabled
        if not database_enabled("POLYSIA_TEST_DATABASE") or not foundation.status()["ready"]:
            sys.exit("Requires a verified isolated installation.")
        from tests.installed_operations import verify
        verify_storage(True)
        verify()
        with foundation.connect() as db:
            rows = db.execute("SELECT wallet,evidence->>'status' FROM account_access ORDER BY wallet").fetchall()
            if rows != [(WALLETS[0], "revoked"), (WALLETS[1], "readable")]:
                raise RuntimeError("Account grants or revocation differ from the two reviewed decisions")
            db.execute("DELETE FROM account_access WHERE actor='synthetic-owner'")
    else:
        sys.exit("Choose serve or verify.")
