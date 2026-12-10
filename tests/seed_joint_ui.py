"""Create saved replay and forward strategy fixtures in the explicitly isolated browser QA database."""

from tests.qa_database import database_enabled
from decimal import Decimal
from uuid import NAMESPACE_URL, uuid5

from tests.research_fixture import save_selection
from polysia.discovery_schema import save_draft
from polysia.foundation import connect

if not database_enabled("POLYSIA_SHADOW_TEST_DB"):
    raise SystemExit("Set POLYSIA_SHADOW_TEST_DB=1 only in a dedicated QA database.")
leader = "0x" + "1" * 40
save_selection(dict(address=leader, name="Shared market fixture"))
for name in ("Amber", "Violet"):
    key = str(uuid5(NAMESPACE_URL, "polysia:joint-owner-ui:" + name))
    with connect() as db:
        exists = db.execute("SELECT 1 FROM discovery_drafts WHERE id=%s", (key,)).fetchone()
    if not exists:
        save_draft(dict(id=key, revision=0, address=leader, name=name + " test strategy",
                        budget_usd="10", entry_usd="2.02", policy='hold_to_resolution'))

for name in ("Amber", "Violet"):
    key = str(uuid5(NAMESPACE_URL, "polysia:joint-forward-ui:" + name))
    with connect() as db:
        exists = db.execute("SELECT 1 FROM discovery_drafts WHERE id=%s", (key,)).fetchone()
    if not exists:
        save_draft(dict(id=key, revision=0, address=leader, name=name + " later-sale strategy",
                        budget_usd="10", entry_usd="2.02", policy='exit_on_later_sale'))

# Preserve an ordinary saved replay for the browser's native handoff journey.
from polysia import shadow_cycle, shadow_store
from tests.test_joint_shadow import START, observation
with connect() as db:
    row = db.execute("SELECT id FROM shadow_runs WHERE config->'draft'->>'name'=%s",
                     ("Stored observation fixture",)).fetchone()
    source = row[0] if row else shadow_store.create(db, leader=leader, budget=Decimal("20"), entry=Decimal("2"),
        source="replay", policy='hold_to_resolution', start_ms=START, draft={"name":"Stored observation fixture"})
shadow_cycle.observe(source, observation("stored-first", book=None), source="replay")
