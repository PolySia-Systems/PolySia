"""Seed or inspect an isolated, credential-free recovery drill using installed APIs."""

import argparse
from decimal import Decimal
import json
import os
import sys
from pathlib import Path
from uuid import uuid4

from tests.research_fixture import save_selection
from polysia.discovery_schema import save_draft, update_settings, workspace
from polysia.foundation import connect, validate_mode
from polysia.watch_accounts import list_wallets, save_wallet
from polysia.shadow import replay, report
from polysia.shadow_cycle import observe
from polysia.shadow_store import ObsoletePoll, activate_draft, check_generation, create


def seed():
    if not os.environ["POLYSIA_ENVIRONMENT_NAME"].startswith("polysia-maint-qa-"):
        raise ValueError("Seeding requires an isolated maintenance QA project")
    with connect() as db:
        if db.execute("SELECT EXISTS (SELECT FROM shadow_runs)").fetchone()[0]:
            raise ValueError("Choose a fresh QA project")
    events = json.loads((Path(__file__).parent / "fixtures/shadow-cycle.json").read_text())
    leader = events[0]["leader"]
    save_wallet({"address":leader, "label":"Recovery watch"})
    update_settings(dict(period="month",revision=0))
    save_selection({"address": leader, "name": "Recovery fixture"})
    draft = save_draft(dict(id=str(uuid4()), revision=0, address=leader, name="Recovery drill",
                            budget_usd="50.00", entry_usd="10.00", policy='hold_to_resolution'))
    activate_draft(draft["id"], 1, supervised=True)
    with connect() as db:
        run = create(db, leader=leader, budget=Decimal("50.00"), entry=Decimal("10.00"),
                     policy="hold_to_resolution", source="replay", start_ms=1_800_000_000_000)
    replay(run, [events[0], events[3], events[4]])
    # Commit an approved intent without running its simulation. Its reservation must survive restore.
    pending = dict(events[0], id="pending", asset="NEW03", source_ms=1_800_000_005_900,
                   received_ms=1_800_000_006_000, book=dict(events[0]["book"],
                       source_ms=1_800_000_005_950, received_ms=1_800_000_006_000))
    if observe(run, pending) != "recorded":
        raise RuntimeError("The fixture failed to establish a durable pending intent")


def snapshot():
    with connect() as db:
        ids = [row[0] for row in db.execute("SELECT id FROM shadow_runs ORDER BY id")]
    return dict(workspace=workspace(), watched=list_wallets(), runs=[report(run, export=True) for run in ids])


def compare(original, restored):
    assert original["workspace"] == restored["workspace"]
    assert len(original["watched"]) == 1 and original["watched"] == restored["watched"]
    assert len(original["runs"]) == len(restored["runs"]) == 2
    assert any(r["state"]["supervised"] for r in original["runs"])
    keys = {"supervised", "paused", "gap", "generation", "poll_token", "last_attempt_ms"}
    for old, new in zip(original["runs"], restored["runs"]):
        assert {k: v for k, v in old.items() if k not in ("journal", "state", "latest_decision")} == {
            k: v for k, v in new.items() if k not in ("journal", "state", "latest_decision")}
        assert old["journal"] == new["journal"][:-1]
        assert new["journal"][-1]["kind"] == new["latest_decision"]["kind"] == "restored_paused"
        a, b = old["state"], new["state"]
        assert {k: v for k, v in a.items() if k not in keys} == {k: v for k, v in b.items() if k not in keys}
        assert b["generation"] == a["generation"] + 1 and b["supervised"] is False
        assert b["paused"] is True and b["gap"] is True and b["poll_token"] is b["last_attempt_ms"] is None
        if a["supervised"]:
            try:
                check_generation(b, a["generation"])
            except ObsoletePoll:
                pass
            else:
                raise AssertionError("The previous worker retained its subscription")
    run = next(r for r in restored["runs"] if r["config"]["source"] == "replay")
    assert run["state"]["pending"] and Decimal(run["state"]["reserved"]) > 0
    assert Decimal(run["pending_settlement_usd"]) > 0
    assert Decimal(run["state"]["lots"]["YES01"]["size"]) > 0
    return dict(period=restored["workspace"]["period"], runs=len(restored["runs"]),
                cash=run["state"]["cash"], reserved=run["state"]["reserved"],
                receivables=run["pending_settlement_usd"], intents=len(run["intents"]),
                open_shares=run["state"]["lots"]["YES01"]["size"], history_preserved=True)


if __name__ == "__main__":
    validate_mode()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("seed", "snapshot", "compare"))
    args = parser.parse_args()
    if args.action == "seed":
        seed()
    data = compare(json.load(sys.stdin), snapshot()) if args.action == "compare" else snapshot()
    print(json.dumps(data, sort_keys=True))
