"""Send synthetic responses from the isolated PostgreSQL suite directly to Ajv."""

from decimal import Decimal
import json
from unittest.mock import patch
from uuid import uuid4

from fastapi.testclient import TestClient

from polysia import foundation, joint_forward, joint_workspace, shadow, shadow_cycle, shadow_store, web
from tests.research_fixture import save_draft, post_reviewed
from tests.qa_database import database_enabled
from tests.research_fixture import save_selection
from tests.test_joint_forward import trade
from tests.test_joint_shadow import START, observation

DATES = {"from": "2027-01-15", "through": "2027-01-15"}
ORIGIN = "http://localhost"


def examples(client):
    yield "ready", client.get("/health")
    leader = "0x" + uuid4().hex + "abcdef12"
    with foundation.connect() as db:
        run = shadow_store.create(
            db, leader=leader, budget=Decimal("50.00"), entry=Decimal("2.02"),
            policy="hold_to_resolution", source="replay", start_ms=START,
        )
    entry = observation(leader=leader)
    shadow.replay(run, [entry, observation("second", leader, 200)])
    shadow_cycle.observe(run, observation("cancel", leader, 300, asset="NO02"))
    shadow_cycle.control(run, "pause")
    shadow_cycle.control(run, "resume")
    tiny = observation("tiny", leader, 400, asset="YES04")
    tiny["book"].update(ask_size="0.01", minimum="0.01")
    resolved = dict(id="terminal", side="RESOLVE", asset="YES04", leader=leader, payout="0.000001",
                    source_ms=START + 490, received_ms=START + 500)
    shadow.replay(run, [tiny, resolved])
    shadow_cycle.observe(run, observation("pending", leader, 600, asset="YES03"))
    key = {"run": str(run)}
    yield "snapshot", client.get("/api/run", params=key)
    yield "lifetime", client.get("/api/run-export", params=key)
    yield "period", client.get("/api/run-export", params=key | DATES)
    yield "windows", client.get("/api/joint-source", params=key)

    save_selection(dict(name="Contract fixture", address=leader))
    drafts = [[str(uuid4()), 1] for _ in range(2)]
    for draft, _ in drafts:
        save_draft(dict(id=draft, revision=0, address=leader, name="Contract fixture",
                        budget_usd="20.00", entry_usd="2.02", policy="exit_on_later_sale"))
    saved = next(d for d in client.get("/api/workspace").json()["drafts"] if d["id"] == drafts[0][0])
    preview = client.post("/api/preview", json={k: v for k, v in saved.items() if k not in ("preview", "terms_id")})
    activated = client.post("/api/activate", json=dict(draft=drafts[0][0], revision=1,
                                                       review=preview.json()["activation_review"]))
    yield "activated", activated
    public = activated.json()
    current = client.get("/api/run", params=public)
    yield "public", current
    yield "paused", client.post("/api/pause", json=dict(public, control_version=current.json()["control_version"]))

    replay = dict(shared_account_id=str(uuid4()))
    allocation = dict(drafts=drafts, cash="4.04")
    event = trade(1, "BUY", leader, START + 100, "5")
    started = post_reviewed(client, "/api/joint-start", json=dict(replay, **allocation, start_ms=START, tape=json.dumps([event])))
    yield "started", started
    version = started.json()["current"]["version"]
    for compact in (True, False):
        step = client.post("/api/joint-step", json=dict(replay, step_id=str(uuid4()), version=version, compact=compact))
        yield "compact" if compact else "matched", step
        version = step.json()["current"]["version"]
    yield "replay", client.get("/api/joint-report", params=replay)
    yield "sharedPeriod", client.get("/api/joint-period", params=replay | DATES)
    yield "future", client.get("/api/joint-period", params=replay | {"from": "2099-01-01", "through": "2099-01-01"})

    account = uuid4()
    forward = dict(shared_account_id=str(account))
    started = post_reviewed(client, "/api/joint-forward-start", json=dict(forward, **allocation, asset_cap_usd="4.04"))
    yield "forwardStart", started
    current = started.json()["current"]
    subscribed = client.post("/api/joint-supervise", json=dict(forward, version=current["version"]))
    yield "subscribed", subscribed
    try:
        current = subscribed.json()["current"]
        for member, _ in drafts:
            reply = client.post("/api/joint-resume", json=dict(forward, member=member, version=current["version"]))
            reply.raise_for_status()
            current = reply.json()["current"]
        when = shadow_store.now_ms() + 1000
        batch = [trade(2, "BUY", leader, when, "5")]
        with patch("polysia.shadow_public.fetch", return_value=(batch, False, when, {})), \
                patch("polysia.joint_forward.now_ms", return_value=when):
            joint_forward.poll(account, current["state"]["generation"])
        yield "forward", client.get("/api/joint-report", params=forward)
    finally:
        joint_forward.subscribe(account, False)

    # The requested IOC can exceed available depth. Both the request and its partial fill are evidence.
    limit = "1000000.00"
    buy = trade(3, "BUY", leader, START + 100, "15")
    buy["price"] = buy["book"]["ask"] = buy["book"]["tick"] = "0.0001"
    buy["book"]["ask_size"] = "15.00000000"
    with foundation.connect() as db:
        maximum = shadow_store.create(
            db, leader=leader, budget=Decimal(limit), entry=Decimal(limit),
            policy="exit_on_later_sale", source="replay", start_ms=START,
        )
    sale = trade(4, "SELL", leader, START + 200, "15")
    shadow.replay(maximum, [buy, sale])
    yield "oneSided", client.get("/api/run-export", params={"run": str(maximum)})
    yield "salePeriod", client.get("/api/run-export", params={"run": str(maximum)} | DATES)

    large = [[str(uuid4()), 1] for _ in range(2)]
    for draft, _ in large:
        save_draft(dict(id=draft, revision=0, address=leader, name="Depth fixture",
                        budget_usd=limit, entry_usd=limit, policy="exit_on_later_sale"))
    account = dict(shared_account_id=str(uuid4()))
    start = post_reviewed(client, "/api/joint-start", json=dict(account, cash=limit, drafts=large, start_ms=START,
                                                      tape=json.dumps([buy])))
    start.raise_for_status()
    version = start.json()["current"]["version"]
    for name in ("requested", "partial"):
        step = client.post("/api/joint-step", json=dict(account, step_id=str(uuid4()), version=version))
        yield name, step
        version = step.json()["current"]["version"]
    yield "largePeriod", client.get("/api/joint-period", params=account | DATES)

    # A sale is actionable even when another strategy holds shares of the same leader.
    same = [str(uuid4()), 1]
    save_draft(dict(id=same[0], revision=0, address=leader, name="Same leader",
                    budget_usd="20.00", entry_usd="2.02", policy="hold_to_resolution"))
    shared = dict(shared_account_id=str(uuid4()))
    start = post_reviewed(client, "/api/joint-start", json=dict(shared, cash="4.04", drafts=[drafts[0], same],
                                                      start_ms=START, tape=json.dumps([sale])))
    start.raise_for_status()
    yield "sameLeader", client.get("/api/joint-report", params=shared)

    # A shared replay can mix an actionable sale with an ignored signal for another leader.
    other = "0x" + uuid4().hex + "abcdef12"
    save_selection(dict(name="Hold fixture", address=other))
    hold = [str(uuid4()), 1]
    save_draft(dict(id=hold[0], revision=0, address=other, name="Hold fixture",
                    budget_usd="20.00", entry_usd="2.02", policy="hold_to_resolution"))
    notice = trade(5, "SELL", other, START + 300, "5")
    del notice["price"], notice["shares"]
    mixed = dict(shared_account_id=str(uuid4()))
    start = post_reviewed(client, "/api/joint-start", json=dict(mixed, cash="4.04", drafts=[drafts[0], hold],
                                                      start_ms=START, tape=json.dumps([event, sale, notice])))
    start.raise_for_status()
    current = start.json()["current"]
    for _ in range(5):
        step = client.post("/api/joint-step", json=dict(mixed, step_id=str(uuid4()), version=current["version"]))
        step.raise_for_status()
        current = step.json()["current"]
    yield "mixed", client.get("/api/joint-report", params=mixed)
    yield "mixedPeriod", client.get("/api/joint-period", params=mixed | DATES)


if __name__ == "__main__":
    if not database_enabled("POLYSIA_SHADOW_TEST_DB"):
        raise SystemExit("Require the isolated PostgreSQL suite.")
    client = TestClient(web.application(), base_url=ORIGIN, headers={"origin": ORIGIN})
    try:
        for name, response in examples(client):
            response.raise_for_status()
            print(json.dumps([name, response.request.url.path, response.request.method.lower(), response.json()]))
    finally:
        client.close()
        joint_workspace.shutdown()
