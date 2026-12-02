"""Create one finite historical replay for installed browser qualification in an isolated test database."""

from decimal import Decimal
import os

from polysia import foundation
from polysia.shadow import replay
from polysia.shadow_store import create
from tests.test_shadow_cycle import START, LEADER, event


if __name__ == "__main__":
    if os.environ.get("POLYSIA_SHADOW_TEST_DB") != "1":
        raise SystemExit("Set POLYSIA_SHADOW_TEST_DB=1 for the isolated fixture database.")
    with foundation.connect() as db:
        run = create(db, leader=LEADER, budget=Decimal("20"), entry=Decimal("10"), policy=2,
                     source="replay", start_ms=START + 1, draft={"name":"UTC period fixture", "revision":1})
    replay(run, [event("buy"), event("sell", "SELL", offset=86_401_000, shares="30"),
                 event("resolution", "RESOLVE", offset=2 * 86_400_000 + 1000, payout="1"),
                 event("later-clock", "TICK", offset=4 * 86_400_000 + 1000)])
    print(run)
