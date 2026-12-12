"""Private in-container fixture for the host recovery drill. No standalone export command."""

from decimal import Decimal
import json
import os
from pathlib import Path
import re
from uuid import UUID, uuid4

from polysia import joint_shadow
from polysia.discovery_schema import save_draft, update_settings, workspace
from polysia.foundation import connect, validate_mode
from polysia.shadow import replay, report
from polysia.shadow_cycle import observe
from polysia.shadow_store import ObsoletePoll, activate_draft, create
from polysia.storage_schema import TABLES
from polysia.watch_accounts import list_wallets, save_wallet
from tests.qa_database import database_enabled, runtime_matches
from tests.research_fixture import save_selection


def _seed(account, events):
    with connect() as db:
        if (db.execute("SELECT revision FROM discovery_settings").fetchall() != [(0,)]
                or any(db.execute(f"SELECT EXISTS (SELECT FROM {name})").fetchone()[0]
                       for name in TABLES if name not in ("schema_metadata", "discovery_settings"))):
            raise ValueError("A fresh fixture database is required.")
    leader = events[0]["leader"]
    save_wallet(dict(address=leader, label="Recovery watch"))
    update_settings(dict(period="month", revision=0))
    save_selection(dict(address=leader, name="Recovery fixture"))
    keys = sorted(str(uuid4()) for _ in range(3))
    for index, key in enumerate(keys):
        save_draft(dict(id=key, revision=0, address=leader, name=f"Recovery {index}",
                        budget_usd="50.00", entry_usd="2.02" if index else "10.00",
                        policy="hold_to_resolution"))
    activate_draft(keys[0], 1, supervised=True)
    start = 1_800_000_000_000
    with connect() as db:
        run = create(db, leader=leader, budget=Decimal("50.00"), entry=Decimal("10.00"),
                     policy="hold_to_resolution", source="replay", start_ms=start)
    replay(run, [events[0], events[3], events[4]])
    pending = dict(events[0], id="pending", asset="NEW03", source_ms=start + 5900, received_ms=start + 6000,
                   book=dict(events[0]["book"], source_ms=start + 5950, received_ms=start + 6000))
    if observe(run, pending) != "recorded":
        raise RuntimeError("The fixture failed to establish a durable pending intent.")
    event = dict(events[0], price="0.50", book=dict(events[0]["book"], ask="0.50", ask_size="5"))
    joint_shadow.create(account, [(key, 1) for key in keys[1:]], "4.04", start, [event])
    if joint_shadow.advance(account) != "approved":
        raise RuntimeError("The shared reservation was not created.")


def capture(action, marker):
    validate_mode()
    account = UUID(marker)
    project = os.environ["POLYSIA_ENVIRONMENT_NAME"]
    events = json.loads(Path(__file__).with_name("fixtures").joinpath("shadow-cycle.json").read_text())
    if action == "restored":
        # The host must also have matched the original acquisition fingerprint.
        if (not re.fullmatch(r"polysia-r-[a-f0-9]{30}", project)
                or project != os.environ["POLYSIA_RECOVERY_CLONE"]
                or os.environ["POLYSIA_RECOVERY_TEST_DB"] != "1"
                or not runtime_matches(project)):
            raise ValueError("Wrong restore drill target.")
    else:
        if (action not in ("seed", "source") or not re.fullmatch(r"polysia-recovery-qa-[a-f0-9]{12}", project)
                or not database_enabled("POLYSIA_RECOVERY_TEST_DB")):
            raise ValueError("Wrong source drill target.")
        if action == "seed":
            _seed(account, events)
    joint = joint_shadow.report(account)
    with connect() as db:
        ids = [row[0] for row in db.execute("SELECT id FROM shadow_runs ORDER BY id")]
    runs = [report(run, export=True) for run in ids]
    if action == "restored":
        public = next(r for r in runs if r["config"]["source"] == "public")
        try:
            observe(public["run"], events[0], source="public", generation=public["state"]["generation"] - 1)
        except ObsoletePoll:
            pass
        else:
            raise AssertionError("A pre-restore poll retained its subscription.")
    return dict(workspace=workspace(), watched=list_wallets(), runs=runs, joint=joint)
