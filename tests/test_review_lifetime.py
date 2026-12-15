"""Reused numbers after a restore must not transfer reviewed authority."""

from decimal import Decimal
import json
import unittest
from uuid import uuid4

from fastapi.testclient import TestClient

from polysia import foundation, joint_source, shadow_cycle, shadow_store, web
from tests.qa_database import database_enabled
from tests.research_fixture import save_draft, save_selection
from tests.test_joint_shadow import START, observation


@unittest.skipUnless(database_enabled("POLYSIA_SHADOW_TEST_DB"), "isolated PostgreSQL required")
class ReviewLifetime(unittest.TestCase):
    def test_reused_revision_and_existing_results(self):
        client = TestClient(web.application(), base_url="http://localhost", headers={"origin": "http://localhost"})
        self.addCleanup(client.close)
        leader = "0x" + uuid4().hex + "00112233"
        save_selection(dict(name="Paired", address=leader))
        with foundation.connect() as db:
            source = shadow_store.create(db, leader=leader, budget=Decimal("20"), entry=Decimal("2"),
                                         source="replay", policy="hold_to_resolution", start_ms=START)
        event = observation(leader=leader, book=None)
        shadow_cycle.observe(source, event)
        window = joint_source.preview(source)["windows"][0]["digest"]

        def preview(path, body):
            response = client.post("/api/" + path, json=body)
            self.assertEqual(response.status_code, 200, response.text)
            return response.json()

        drafts = []
        for n in range(2):
            draft = dict(id=str(uuid4()), revision=0, name="Paired", address=leader, budget_usd="10.00",
                         entry_usd="2.00", policy="exit_on_later_sale")
            save_draft(draft)
            save_draft(dict(draft, revision=1))
            drafts.append(dict(draft, revision=2))

        def prepare():
            commands = []
            for draft in drafts:
                review = preview("preview", draft)
                commands.append(("activate", dict(draft=draft["id"], revision=2, review=review["activation_review"])))
            for path, extra in [
                ("joint-forward-start", dict(asset_cap_usd="5.00")),
                ("joint-start", dict(start_ms=START, tape=json.dumps([event]))),
                ("joint-start", dict(source=str(source), window=window)),
            ]:
                request = dict(shared_account_id=ids[len(commands)-2], cash="6.00",
                               drafts=[[d["id"], 2] for d in drafts], **extra)
                proof = preview("joint-review", request)["review"]
                commands.append((path, dict(request, review=proof)))
            return commands

        ids = [str(uuid4()) for _ in range(3)]
        old = prepare()
        edit = dict(drafts[0], name="New")
        old_edit = dict(edit, review=preview("preview", edit)["review"])

        def snapshot():
            with foundation.connect() as db:
                return (
                    db.execute("SELECT id,revision,name,entry_usd FROM discovery_drafts WHERE address=%s ORDER BY id",
                               (leader,)).fetchall(),
                    db.execute("SELECT id,config,state FROM shadow_runs WHERE config->>'leader'=%s ORDER BY id",
                               (leader,)).fetchall(),
                    db.execute("SELECT * FROM shadow_shared_accounts WHERE id=ANY(%s::uuid[]) ORDER BY id",
                               (ids,)).fetchall(),
                )

        def rotate():
            with foundation.connect() as db:
                db.execute("UPDATE public.schema_metadata SET instance_id=gen_random_uuid()")

        def reject(commands, expected=409):
            before = snapshot()
            for path, command in commands:
                response = client.post("/api/" + path, json=command)
                self.assertEqual(response.status_code, expected, (path, response.text[:200]))
            self.assertEqual(before, snapshot())

        reject([(path, {k: v for k, v in body.items() if k != "review"}) for path, body in old], 400)
        rotate()
        reject(old)
        reject([("draft", old_edit)], 400)
        for draft in reversed(drafts):
            pending = prepare()
            with foundation.connect() as db:
                db.execute("UPDATE discovery_drafts SET revision=1 WHERE id=%s", (draft["id"],))
            draft["entry_usd"] = "3.00"
            save_draft(dict(draft, revision=1))
            reject([pending[drafts.index(draft)], *pending[2:]])
        current = prepare()
        save_draft(dict(drafts[0], revision=0, id=str(uuid4())))
        for path, body in current:
            preview(path, body)
        committed = snapshot()
        self.assertEqual([len(rows) for rows in committed], [3, 3, 3])
        for path, body in current:
            preview(path, body)
        self.assertEqual(snapshot(), committed)
        reject([(path, dict(body, cash="7.00")) for path, body in current[2:]])
        rotate()
        reject(current)
        for path, body in prepare():
            preview(path, body)
        self.assertEqual(snapshot(), committed)
