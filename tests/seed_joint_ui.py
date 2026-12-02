"""Create two saved v1 fixtures in the explicitly isolated browser QA database."""

import os
from uuid import NAMESPACE_URL, uuid5

from polysia.discovery_schema import save_draft, save_selection
from polysia.foundation import connect

if os.environ.get("POLYSIA_SHADOW_TEST_DB") != "1":
    raise SystemExit("Set POLYSIA_SHADOW_TEST_DB=1 only in a dedicated QA database.")
leader = "0x" + "1" * 40
save_selection(dict(address=leader, name="Shared market fixture"))
for name in ("Amber", "Violet"):
    key = str(uuid5(NAMESPACE_URL, "polysia:joint-owner-ui:" + name))
    with connect() as db:
        exists = db.execute("SELECT 1 FROM discovery_drafts WHERE id=%s", (key,)).fetchone()
    if not exists:
        save_draft(dict(id=key, revision=0, address=leader, name=name + " test strategy",
                        budget_usd="10", entry_usd="2.02"))
