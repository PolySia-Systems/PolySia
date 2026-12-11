"""Seed historical report fixtures for installed browser qualification in an isolated database."""

from decimal import Decimal
from tests.qa_database import database_enabled

from polysia import foundation
from polysia.shadow import replay
from polysia.shadow_store import append, create
from tests.test_shadow_cycle import START, LEADER, event


if __name__ == "__main__":
    if not database_enabled("POLYSIA_SHADOW_TEST_DB"):
        raise SystemExit("Set POLYSIA_SHADOW_TEST_DB=1 for the isolated fixture database.")
    with foundation.connect() as db:
        run = create(db, leader=LEADER, budget=Decimal("20"), entry=Decimal("10"), policy="exit_on_later_sale",
                     source="replay", start_ms=START + 1, draft={"name":"UTC period fixture", "revision":1})
    replay(run, [event("buy"), event("sell", "SELL", offset=86_401_000, shares="30"),
                 event("resolution", "RESOLVE", offset=2 * 86_400_000 + 1000, payout="1"),
                 event("later-clock", "TICK", offset=4 * 86_400_000 + 1000)])
    print(run)

    # Two generations of public receipts, with overlapping inputs and a bounded activity page.
    with foundation.connect() as db:
        public = create(db, leader=LEADER, budget=Decimal("25"), entry=Decimal("4"), policy='hold_to_resolution',
                        source="public", start_ms=START, draft={"name":"Coverage receipt fixture", "revision":1})
        append(db, public, "public_poll", START+1000, dict(count=2, clipped=False, floor_ms=START))
        append(db, public, "gap", START+9000, dict(reason="activity continuation remains after one page (limit 64)"))
        append(db, public, "public_poll", START+10000, dict(count=4, clipped=True, duplicates=2, floor_ms=START))
        append(db, public, "public_poll", START+86_400_000, dict(count=0, clipped=False, duplicates=0, floor_ms=START))
    print(public)

    with foundation.connect() as db:
        skipped = create(db, leader=LEADER, budget=Decimal("20"), entry=Decimal("5"), policy="hold_to_resolution",
                         source="replay", start_ms=START, draft={"name":"Skipped journal fixture", "revision":1})
    replay(skipped, [event("earlier-skip", "UNSUPPORTED", offset=1000),
                     event("simulated-buy", offset=86_401_000),
                     *[event("skipped-"+str(i), "UNSUPPORTED", offset=86_402_000+i) for i in range(6)],
                     event("following-skip", "UNSUPPORTED", offset=2*86_400_000+1000)])
    # Historical records can lack a source reference and reason.
    with foundation.connect() as db:
        append(db, skipped, "skipped", START+86_403_000, {})
    print(skipped)
