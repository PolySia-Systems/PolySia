"""Seed only a fresh, explicitly selected nontrading decision exercise."""
from unittest.mock import patch

from polysia import foundation, shadow, shadow_cycle, shadow_store
from tests.qa_database import database_enabled
from tests.research_fixture import review, save_draft, save_selection
from tests.test_joint_shadow import observation, START

LEADER = "0x" + "e03a" * 10
FIRST = "550abb4a-116e-49b6-9f8b-b47e7987e921"
SECOND = "1688a5f4-665b-44b5-bcdf-1e4fd5de40aa"
CLOCK = 1797206200000


def seed():
    if not database_enabled("POLYSIA_SHADOW_TEST_DB"):
        raise RuntimeError("Require isolated nontrading QA.")
    with foundation.connect() as db:
        if db.execute("SELECT EXISTS(SELECT FROM discovery_drafts WHERE id IN (%s,%s))",
                      (FIRST, SECOND)).fetchone()[0]:
            raise RuntimeError("Use a fresh exercise.")
    save_selection(dict(name="Atlas", address=LEADER))
    draft = dict(id=FIRST, revision=0, address=LEADER, name="Harbor",
                 budget_usd="6.00", entry_usd="4.00", policy="hold_to_resolution")
    saved = save_draft(draft)
    with patch.object(shadow_store, "now_ms", return_value=CLOCK):
        run = shadow_store.activate_draft(FIRST, 1, review=review(saved, "activate_supervised"), supervised=True)
    for n, offset in enumerate((1400, 187000), 1):
        event = observation("fill-" + str(n), LEADER, CLOCK - START + offset,
                            asset=str(8010 + n), transaction="0x" + str(n) * 64)
        event["book"]["ask_size"] = "20"
        decision = shadow_cycle.observe(run, event, source="public")
        if decision == "recorded":
            with patch.object(shadow_cycle, "now_ms", return_value=CLOCK + offset + 10):
                shadow_cycle.recover(run)
    report = shadow.report(run, export=True)
    assert report["spendable_usd"] == "2.000400"
    assert report["latest_decision"]["evidence"]["required_entry_usd"] == "4.00"
    save_draft(dict(draft, id=SECOND, budget_usd="25.00"))


def verify():
    if not database_enabled("POLYSIA_SHADOW_TEST_DB"):
        raise RuntimeError("Require isolated nontrading QA.")
    with foundation.connect() as db:
        db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        actual = db.execute("""
            SELECT config->'draft'->>'id', config->'draft'->>'revision',
                   state->>'supervised', state->>'cash', state->>'reserved',
                   (SELECT count(*) FROM shadow_journal WHERE run_id=r.id AND kind='activated'),
                   (SELECT count(*) FROM shadow_intents WHERE run_id=r.id)
            FROM shadow_runs r WHERE config->'draft'->>'id' IN (%s,%s) ORDER BY 1
        """, (FIRST, SECOND)).fetchall()
        assert actual == [(SECOND, "1", "false", "25.00", "0", 1, 0),
                          (FIRST, "1", "true", "2.000400", "0", 1, 1)], actual
        print("Verified both activations, monitoring, balances, reservations and intents.")
