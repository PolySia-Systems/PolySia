"""Run the installed web application against controlled public SDK observations in QA."""

import sys
from polysia import server
from tests.research_fixture import PublicObservations, WALLETS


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
                            OR EXISTS (SELECT FROM discovery_searches) OR EXISTS (SELECT FROM discovery_pages)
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
        if saved != [(8, True, True, "65.00", "70.00", 2, "dark", "Europe/Helsinki")]:
            raise RuntimeError("Unexpected bookmark, preference or retained budget effect")
        joined = db.execute("""
            SELECT s.address,s.revision,s.visible,o.address,s.evidence->>'pnl',
                   s.evidence #>> '{discovery,buyer,address}',
                   s.evidence #>> '{discovery,buyer,activity,bought_usdc}',
                   s.evidence #>> '{discovery,buyer,activity,purchased_markets}'
            FROM discovery_selections s JOIN discovery_observations o
              ON o.id=s.evidence->>'observation_id' AND o.kind='standing'
            WHERE s.evidence ? 'discovery'""").fetchall()
        if (joined != [(WALLETS[2],1,True,WALLETS[2],"-12.30",WALLETS[2],"18","2")]
                or db.execute("SELECT count(*) FROM discovery_selections").fetchone() != (2,)):
            raise RuntimeError("Unexpected independent event standing or duplicate save")
        state = db.execute("""SELECT phase,cycles,jsonb_array_length(published),
            (SELECT count(*) FROM discovery_pages),(SELECT count(*) FROM discovery_requests),
            preferences #>> '{discovery_layout,predictions_advanced,pinned}', preferences->>'table_spacing'
            FROM discovery_searches CROSS JOIN discovery_settings""").fetchall()
        if state != [("complete",1,3,3,1,"markets","compact")]:
            raise RuntimeError("Search or column preferences did not survive re-entry")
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
