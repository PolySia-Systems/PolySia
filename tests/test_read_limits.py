"""Two independent consumers on the actual PostgreSQL admission boundary."""
import asyncio
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager, nullcontext
from time import monotonic, sleep
from hashlib import sha256
from pathlib import Path
import tempfile
from unittest import TestCase, skipUnless
from unittest.mock import patch
from uuid import uuid4

import httpx
import psycopg
from fastapi.testclient import TestClient
from psycopg.types.json import Jsonb

from polysia import discovery_data, public_http, read_limits as limits, read_operator, web
from polysia.foundation import connect
from polysia.public_transport import Metered, retry_seconds
from tests.qa_database import database_enabled


class EvidenceAge(TestCase):
    def test_quota_hint_requires_one_unambiguous_interval(self):
        def hint(content):
            return retry_seconds(httpx.Response(429, content=content, headers={"content-type":"application/json"}))
        self.assertEqual(hint(b'{"retry_after_seconds":60}'), 60)
        self.assertIsNone(hint(b'{"retry_after_seconds":60,"retry_after_seconds":0}'))

    def test_server_restriction_lifetime_is_independent_of_wallet_tuning(self):
        async def venue(_):
            return dict(country="FI", region=None, blocked=False)
        with (patch.object(discovery_data, "FRESH_SECONDS", 1), patch.object(discovery_data, "_cache", OrderedDict()),
              patch.object(public_http, "restriction", side_effect=venue) as upstream,
              patch.object(discovery_data, "monotonic", return_value=0) as clock):
            async def fetch(_):
                return await upstream(None)
            with patch.object(public_http, "restriction", fetch):
                first = web.restriction()
                clock.return_value = 2
                second = web.restriction()
        self.assertEqual(first["observed_at"], second["observed_at"])
        self.assertEqual(first["valid_seconds"], 60)
        self.assertEqual(upstream.await_count, 1)


@skipUnless(database_enabled("POLYSIA_TEST_DATABASE"), "requires isolated read policy")
class Limits(TestCase):
    def setUp(self):
        self.marker = tempfile.TemporaryDirectory()
        self.addCleanup(self.marker.cleanup)
        self.enterContext(patch.object(read_operator, "MARKER", Path(self.marker.name)/"operator"))
        self.tab = str(uuid4())
        self.headers = {"X-PolySia-Tab": self.tab}
        self.client = TestClient(web.application(), base_url="http://localhost", headers={"origin":"http://localhost"})
        self.addCleanup(self.client.close)
        self.initial = self.state()
        self.assertFalse(self.initial["permitted"])
        self.assertFalse(self.initial["held"])
        with connect() as db:
            self.saved = db.execute("SELECT caps,traffic,revision FROM read_policy").fetchone()
            db.execute("UPDATE read_policy SET traffic='{}',caps=%s", (Jsonb(dict(concurrency=None,budget=None)),))
        self.addCleanup(self.restore)
        self.references = []
        self.authorize()

    def authorize(self):
        read_operator.authorize(sha256(self.tab.encode()).hexdigest(), self.initial["lifetime"])

    def test_interrupted_search_fences_admission_reuses_pages_and_reconciles(self):
        from datetime import UTC, datetime
        from functools import partial
        from polysia import discovery_search as jobs, backup_contract
        from polysia.api.models import StartSearch, ChangeSearch, LimitSearch
        from polysia.errors import Failure, WorkspaceError

        lifetime = self.initial["lifetime"]
        keys = []
        def cleanup():
            with jobs.locked() as (cur, _):
                cur.execute("DELETE FROM discovery_requests WHERE search_id=ANY(%s::uuid[])", (keys,))
                cur.execute("DELETE FROM discovery_searches WHERE id=ANY(%s::uuid[])", (keys,))
                jobs.prune(cur)
        self.addCleanup(cleanup)
        def new(units):
            reference = str(uuid4())
            keys.append(reference)
            return StartSearch(action="start",lifetime=lifetime,reference=reference,units=units,cycles=1,minutes=4)
        def stop(search, generation):
            return jobs.submit(ChangeSearch(action="stop",lifetime=lifetime,reference=str(uuid4()),
                                            search=str(search),generation=generation))
        def send(search,generation):
            token = str(uuid4())
            with limits.research_debit.set(partial(jobs.debit,search,generation)):
                outcome = limits.admit(token,"data",False)
            if outcome == 0:
                limits.finish(token,200)
            return outcome

        first, peer = new(6), new(6)
        with patch.object(jobs, "has_capacity",return_value=False), self.assertRaises(WorkspaceError):
            jobs.submit(first)
        with ThreadPoolExecutor(2) as pool:
            requests = list(pool.map(jobs.submit,[first,peer]))
        search = requests[0][0]
        self.assertEqual(requests[1][0],search)
        self.assertEqual(sum(r[1] for r in requests),1, msg="Admit a single competing request")
        for request in (first,peer):
            receipt = jobs.inspect(request.reference)
            self.assertEqual(receipt["selected"],str(search))
            # Outcome lookup is opt-in. The stored command and effect omit a disabled grant.
            self.assertEqual(receipt["request"], dict(
                action="start", lifetime=lifetime, reference=request.reference,
                units=6, cycles=1, minutes=4, enrich=False,
            ))
            self.assertNotIn("settlements", receipt["applied"])
            self.assertNotIn("settlements", receipt["history"][0])
            self.assertEqual(jobs.submit(request.model_copy(update={"settlements": False})), (search, False))
            with self.assertRaises(WorkspaceError) as changed:
                jobs.submit(request.model_copy(update={"settlements": True}))
            self.assertIs(changed.exception.kind, Failure.CONFLICT)
            after = jobs.inspect(request.reference)
            for field in ("request", "applied", "selected", "history"):
                self.assertEqual(after[field], receipt[field])
            self.assertEqual(receipt["history"][0]["minutes"],4)
            self.assertEqual(receipt["history"][0]["control"], str(search))
            self.assertNotIn("controls", receipt)
        self.assertNotIn("controls", jobs.inspect())
        with self.assertRaises(WorkspaceError):
            jobs.submit(first.model_copy(update={"units":5}))
        generation, index = jobs.claim(search)
        self.assertEqual(index,0)
        self.assertIsNone(jobs.claim(search))
        stop(search,generation)
        self.assertIs(send(search,generation),limits.Refusal.EXPIRED)
        self.assertEqual(jobs.inspect(first.reference)["history"][0]["used"],0)

        interrupted, neighbor = new(6), new(4)
        search = jobs.submit(interrupted)[0]
        other = jobs.submit(neighbor)[0]
        generation, _ = jobs.claim(search)
        for _ in range(3):
            self.assertEqual(send(search,generation),0)
        clock = datetime.now(UTC).isoformat()
        def page(period):
            return dict(observed_at=clock,rows=[dict(address="0x"+"7"*40,name="Test",rank=1,
                        volume="3.00",pnl="-1.12")],period=period,next_cursor=None,
                        source=discovery_data.SOURCE,stale=False)
        events = dict(observed_at=clock, rows=[], stale=False, more=False, rejected=0)
        self.assertTrue(jobs.checkpoint(search,generation,0,page("all")))
        changes = []
        def clamp(value,epoch):
            command = LimitSearch(action="limit", lifetime=lifetime, reference=str(uuid4()),
                                  search=str(search),generation=epoch,ceiling=value)
            self.assertEqual(jobs.submit(command),(search,False))
            receipt = jobs.inspect(command.reference)
            changes.append(receipt["applied"])
            self.assertEqual(receipt["request"],command.model_dump())
            grant = next(r for r in receipt["history"] if r["search"]==str(search))
            self.assertEqual((grant["phase"],grant["used"],grant["pages"],grant["ceiling"]),("paused",3,1,value))
            self.assertEqual("resume" in grant["actions"], value>3)
            return grant["generation"]
        blocked = clamp(0,generation)
        with self.assertRaises(WorkspaceError):
            jobs.checkpoint(search,generation,1,page("week"))
        self.assertIs(send(search,generation),limits.Refusal.EXPIRED)
        with self.assertRaises(WorkspaceError):
            clamp(7,blocked)
        raised = clamp(6,blocked)
        # A second device committed before the first received its reply.
        original = jobs.inspect(changes[0]["reference"])
        self.assertEqual(original["applied"],changes[0])
        latest = next(g for g in original["history"] if g["search"]==str(search))
        self.assertEqual(latest["control"], changes[1]["reference"])
        self.assertTrue(latest["settled"])
        self.assertEqual(jobs.inspect(changes[1]["reference"])["applied"], changes[1])
        self.assertEqual((original["applied"]["ceiling"], latest["ceiling"], latest["used"]),(0,6,3))
        self.assertIsNone(jobs.claim(search))
        resume = ChangeSearch(action="resume",lifetime=lifetime,reference=str(uuid4()),
                              search=str(search),generation=raised)
        jobs.submit(resume)
        with connect() as db:
            trail = [row[0] for row in db.execute("""SELECT request->'applied' FROM discovery_requests
                WHERE search_id=%s ORDER BY (request->'applied'->>'generation')::int""",(search,))]
        self.assertEqual(trail[1:3], changes)
        self.assertEqual([(x["phase"],x["ceiling"],x["used"]) for x in trail],
                         [("ready",6,0),("paused",0,3),("paused",6,3),("ready",6,3)])
        with connect() as db:
            db.execute(backup_contract.CHECK)
            # Changing both current and applied caps must not turn a resume
            # into an implicit limit edit or permit an exhausted grant.
            for cap in (5,1):
                with self.assertRaises(psycopg.errors.RaiseException), db.transaction():
                    db.execute("""UPDATE discovery_requests SET request=jsonb_set(request,
                        '{applied,ceiling}',%s) WHERE reference=%s""",(Jsonb(cap),resume.reference))
                    db.execute("UPDATE discovery_searches SET scope=jsonb_set(scope,'{ceiling}',%s) WHERE id=%s",
                               (Jsonb(cap),search))
                    if cap == 1:
                        db.execute("""UPDATE discovery_requests SET request=jsonb_set(jsonb_set(request,
                            '{applied,ceiling}','1'),'{command,ceiling}','1') WHERE reference=%s""",
                            (changes[1]["reference"],))
                    db.execute(backup_contract.CHECK)
            db.execute(backup_contract.CHECK)
        # A refusal before admission can pause without a debit. The same
        # pause after charging needs both a claim and a pause generation.
        for steps,spent,reason,valid in [(1,3,"storage",True),(1,4,"rate_limited",False),
                                         (2,4,"rate_limited",True),(2,5,"rate_limited",True)]:
            with connect() as db:
                db.execute("""UPDATE discovery_searches SET phase='paused',reason=%s,
                    attempts=%s,generation=generation+%s WHERE id=%s""",(reason,spent,steps,search))
                db.execute("""UPDATE discovery_requests SET request=jsonb_set(request,'{pause}',%s)
                    WHERE reference=%s""", (Jsonb([raised+1+steps,spent,0]),resume.reference))
                if valid:
                    db.execute(backup_contract.CHECK)
                else:
                    with self.assertRaises(psycopg.errors.RaiseException):
                        db.execute(backup_contract.CHECK)
                db.rollback()
        # Actual stop boundary. One claim may debit repeatedly. Once paused,
        # neither a later counter nor a synthetic directory can authorize more.
        def allowance(key):
            return next(g for g in jobs.inspect()["history"] if g["search"] == str(key))
        ready = allowance(search)
        self.assertEqual(ready["actions"], ["stop", "limit"])
        self.assertFalse(ready["settled"])
        self.assertEqual(ready["control"], resume.reference)
        self.assertEqual((ready["generation"],ready["used"]), (5,3))
        epoch, _ = jobs.claim(search)
        self.assertEqual(send(search, epoch), 0)
        with jobs.locked() as (cur, _):
            jobs.pause(cur, search, "rate_limited")
        paused = allowance(search)
        self.assertEqual((paused["generation"], paused["used"], paused["settled"]), (7, 4, True),
                         msg="Preserve the durable charge at interruption")
        self.assertEqual(paused["actions"], ["stop", "limit", "resume"])
        self.assertIsNone(jobs.claim(search))
        self.assertIs(send(search, epoch), limits.Refusal.EXPIRED)
        def attempt(epoch):
            return ChangeSearch(action="resume", lifetime=lifetime, reference=str(uuid4()),
                                search=str(search), generation=epoch)
        for epoch, used in [(8, 5), (7, 5), (8, 4)]:
            with connect() as db:
                db.execute("UPDATE discovery_searches SET generation=%s,attempts=%s WHERE id=%s",
                           (epoch, used, search))
            self.assertIsNone(allowance(search)["actions"])
            self.assertIn("limit", allowance(other)["actions"])
            with self.assertRaises(WorkspaceError):
                jobs.submit(attempt(epoch))
            with self.assertRaises(WorkspaceError):
                jobs.inspect(resume.reference)
            with connect() as db, self.assertRaises(psycopg.errors.RaiseException):
                db.execute(backup_contract.CHECK)
        # Re-labelling the paused row cannot dispatch it ahead of a healthy sibling.
        with connect() as db:
            db.execute("UPDATE discovery_searches SET phase='ready',due_ms=0 WHERE id=%s", (search,))
        self.assertEqual(jobs.next_due(), other, msg="Exclude the recovering search from dispatch")
        with self.assertRaises(WorkspaceError):
            jobs.claim(search)
        with connect() as db:
            db.execute("""UPDATE discovery_searches SET phase='paused',generation=7,attempts=4,
                due_ms=%s WHERE id=%s""", (paused["due_ms"], search))
        self.assertEqual(allowance(search), paused)
        edit = LimitSearch(action="limit", lifetime=lifetime, reference=str(uuid4()),
                           search=str(search), generation=7, ceiling=5)
        jobs.submit(edit)
        self.assertEqual((allowance(search)["generation"], allowance(search)["used"]), (8, 4))
        self.assertEqual(jobs.inspect(resume.reference)["applied"], trail[-1])
        with self.assertRaises(WorkspaceError):
            jobs.submit(attempt(7))
        jobs.submit(attempt(8))
        with patch.object(jobs, "has_capacity",return_value=False):
            self.assertIsNone(jobs.claim(search))
        capacity = allowance(search)
        self.assertEqual((capacity["generation"], capacity["used"], capacity["reason"]), (10, 4, "storage"))
        jobs.submit(attempt(10))
        with connect() as db:
            db.execute(backup_contract.CHECK)
        generation, resumed = jobs.claim(search)
        self.assertEqual(resumed,1)
        other_generation, _ = jobs.claim(other)
        self.assertTrue(jobs.checkpoint(other,other_generation,0,page("all")))
        stop(other,other_generation)
        with self.assertRaises(WorkspaceError):
            jobs.checkpoint(other,other_generation,1,page("week"))
        with connect() as db:
            db.execute("UPDATE discovery_searches SET lease_ms=0 WHERE id=%s",(search,))
        with patch.object(jobs.sample,"read_page",side_effect=[page("week"),events]) as read:
            jobs.execute(search)
            self.assertEqual([call.args[0] for call in read.call_args_list],[1,2])
            self.assertEqual(jobs.submit(interrupted),(search,False))
            jobs.execute(search)
            self.assertEqual(read.call_count,2)
        self.assertIs(send(search,generation),limits.Refusal.EXPIRED)
        status = jobs.inspect(interrupted.reference)
        grant = next(r for r in status["history"] if r["search"]==str(search))
        self.assertEqual((grant["completed"],grant["used"],grant["phase"]),(1,4,"complete"),
                         msg="Resume the next cycle without a second debit")
        self.assertEqual(status["sample"]["ranked"]["rows"][0]["pnl"],"-1.12")
        with connect() as db:
            db.execute(backup_contract.CHECK)
        # A restore fences an interrupted second cycle but its dated publication
        # still shares pages with an unexpired search.
        sibling = new(7)
        shared = jobs.submit(sibling)[0]
        with jobs.locked() as (cur, state):
            cur.execute("""UPDATE discovery_searches SET published=(SELECT published FROM
                discovery_searches WHERE id=%s),phase='complete',cycles=1,
                expires_ms=expires_ms+10000 WHERE id=%s""",(search,shared))
            cur.execute("UPDATE discovery_searches SET phase='stopped' WHERE id=%s",(search,))
            original = jobs.load(cur,search)
            pages = original["published"]
            deadline = original["expires_ms"] + 86400000
            jobs.retire_expired(cur,deadline)
            self.assertFalse(jobs.load(cur,search)["published"])
            self.assertEqual(len(jobs.pages(cur,pages)),3, msg="Keep pages still shared after restoration")
            jobs.retire_expired(cur,deadline+20000)
            self.assertEqual(jobs.load(cur,search)["generation"],original["generation"]+1)
            self.assertFalse(cur.execute("SELECT id FROM discovery_pages WHERE id=ANY(%s)",(pages,)).fetchall())
        self.assertEqual(jobs.submit(interrupted),(search,False))
        self.assertIsNone(jobs.inspect(interrupted.reference)["sample"])
        self.assertEqual(limits.admit("protected","data",True),0)
        limits.finish("protected",200)

    def restore(self):
        with connect() as db:
            db.execute("DELETE FROM read_changes WHERE reference=ANY(%s::uuid[])", (self.references,))
            db.execute("UPDATE read_policy SET caps=%s,traffic=%s,revision=%s,held=false",
                       (Jsonb(self.saved[0]),Jsonb(self.saved[1]),self.saved[2]))

    def state(self):
        return self.client.get("/api/read-limits", headers=self.headers).json()

    def request(self, **patch):
        state = self.state()
        self.references.append(str(uuid4()))
        return dict(reference=self.references[-1], revision=state["revision"], lifetime=state["lifetime"], change=patch)

    def send(self, data, status=200, action="apply"):
        result = self.client.post("/api/read-"+action, headers=self.headers, json=data)
        self.assertEqual(result.status_code, status, result.text)
        return result.json()

    def test_delegated_change_rechecks_both_owners_at_commit(self):
        data = self.request(concurrency=2)
        body = limits.ReadChange.model_validate(data)
        def ended():
            raise PermissionError
        with self.assertRaises(PermissionError):
            limits.change(body,lambda _: "host",commit=True,authorize=ended)
        with self.assertRaises(PermissionError):
            grants=iter(["host",False])
            limits.change(body,lambda _:next(grants),commit=True)
        self.assertEqual(self.state()["revision"],body.revision)
        with connect() as db:
            self.assertIsNone(db.execute("SELECT 1 FROM read_changes WHERE reference=%s",
                                         (body.reference,)).fetchone())
        winner=self.send(data)
        self.assertEqual(self.send(data),winner)
        self.assertEqual(self.state()["revision"],body.revision+1)

    def test_waiting_discovery_does_not_consume_physical_slots(self):
        def read(route, key):
            async def fetch(_):
                async def receive(request):
                    calls[route].append(monotonic())
                    if route == "data" and retry and len(calls[route]) == 1:
                        return httpx.Response(429, headers={"retry-after":"1.6"})
                    return httpx.Response(200, content=b"ok")
                meter = Metered(httpx.MockTransport(receive), route, lambda _: 1.6)
                response = await meter.handle_async_request(httpx.Request("GET", "https://example.invalid"))
                return dict(answer=response.text)
            with discovery_data.sdk_factory.set(nullcontext):
                return discovery_data.public_read((key,), fetch, provider=route)["answer"]

        for count, retry in ((3, False), (4, False), (4, True)):
            with self.subTest(count=count, retry=retry), ThreadPoolExecutor(max_workers=6) as pool:
                with connect() as db:
                    db.execute("UPDATE read_policy SET traffic='{}'")
                calls = {"data": [], "perps": []}
                if not retry:
                    self.assertEqual(limits.admit("hold","data",False),0)
                    limits.finish("hold",429,1600)
                def wait_for(n):
                    end = monotonic()+1.3
                    while monotonic()<end:
                        state = limits.inspect(lambda _: False)
                        if any(row.route=="data" and row.waiting==n for row in state.routes):
                            return state
                        sleep(.015)
                    self.fail("Data waiters did not reach admission")
                first = pool.submit(read,"data",str(uuid4()))
                if retry:
                    wait_for(1)
                waiting = [first, *(pool.submit(read,"data",str(uuid4())) for _ in range(count-1))]
                held = wait_for(count)
                until = held.routes[0].retry_at_ms
                self.assertEqual(read("perps",str(uuid4())), "ok")
                self.assertEqual(limits.admit("shadow","book",True),0)
                limits.finish("shadow",200)
                self.assertLess(limits.inspect(lambda _: False).observed_ms, until)
                self.assertEqual(len(calls["data"]),int(retry))
                self.assertEqual([task.result() for task in waiting], ["ok"]*count)
                state = limits.inspect(lambda _: False)
                data = next(row for row in state.routes if row.route=="data")
                self.assertEqual((data.attempts,data.retries,data.waiting), (count+1,int(retry),0))
                self.assertEqual((state.spent,state.protected_spent,state.outstanding), (count+2,1,0))
                self.assertEqual((len(calls["data"]),len(calls["perps"])),(count+int(retry),1))

    @contextmanager
    def transaction_faults(self, failures):
        locked = limits.locked
        writes = []

        @contextmanager
        def faulty(*, write=False):
            with locked(write=write) as state:
                yield state
                if write:
                    writes.append(len(writes)+1)
                    if failures.get(len(writes)) == "rollback":
                        raise psycopg.OperationalError("before commit")
            if write and failures.get(len(writes)) == "lost":
                raise psycopg.OperationalError("after commit")

        with patch.object(limits, "locked", faulty):
            yield writes

    def test_replacement_waits_for_each_send_and_completion_but_not_for_capacity(self):
        import fcntl
        import os
        from polysia import foundation
        from polysia.public_transport import urgent

        state = Path(self.marker.name)
        self.enterContext(patch.object(foundation, "WORKSPACE_STATE", state))
        sent, sleeps = [], []
        real_sleep, finish = asyncio.sleep, limits.finish

        def replace():
            fd = os.open(state, os.O_RDONLY | os.O_DIRECTORY)
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            finally:
                os.close(fd)

        async def receive(request):
            sent.append(request.url.path)
            with self.assertRaises(BlockingIOError):
                replace()
            if request.url.path == "/book":
                raise asyncio.CancelledError
            return httpx.Response(502 if len(sent) == 1 else 200, content=b"ok")

        async def wait(seconds):
            replace()
            sleeps.append(len(sent))
            await real_sleep(seconds)

        def complete(*args, **kwargs):
            with self.assertRaises(BlockingIOError):
                replace()
            finish(*args, **kwargs)

        async def get(route):
            meter = Metered(httpx.MockTransport(receive), route, None)
            return await meter.handle_async_request(httpx.Request("GET", "https://fixture.invalid/"+route))

        self.assertEqual(limits.admit("cool","data",False),0)
        limits.finish("cool",429,500)
        with patch.object(asyncio, "sleep", wait), patch.object(limits, "finish", complete):
            self.assertEqual(asyncio.run(get("data")).content, b"ok")
            self.assertIn(0, sleeps)
            self.assertIn(1, sleeps)
            with urgent.set(True):
                self.assertEqual(asyncio.run(get("gamma")).status_code, 200)
            self.assertEqual(asyncio.run(get("perps")).status_code, 200)
            with self.assertRaises(asyncio.CancelledError):
                asyncio.run(get("book"))
        replace()
        self.assertEqual(sent, ["/data","/data","/gamma","/perps","/book"])
        state = self.state()
        self.assertEqual((state["spent"],state["protected_spent"],state["deliveries"]), (5,1,[]))
        self.assertEqual((state["outstanding"],state["protected_active"],state["unresolved"]), (0,0,0))
        routes = {row["route"]:row for row in state["routes"]}
        self.assertEqual([(r["total_starts"], r["total_outcomes"], r["successes"]) for r in
                          (routes[k] for k in ("data","gamma","perps","book"))],
                         [(3,3,1),(1,1,1),(1,1,1),(1,1,0)])
        self.assertEqual(routes["data"]["retries"], 1)

    def test_physical_admission_and_known_result_survive_transaction_faults(self):
        calls = []
        async def receive(request):
            calls.append(request)
            return httpx.Response(200, content=b"one")
        meter = Metered(httpx.MockTransport(receive), "data", None)
        request = httpx.Request("GET","https://example.invalid")
        for boundary, failure in ((1,"rollback"),(1,"lost"),(2,"rollback"),(2,"lost"),(0,None)):
            with self.subTest(boundary=boundary, failure=failure):
                with connect() as db:
                    db.execute("UPDATE read_policy SET traffic='{}'")
                calls.clear()
                with self.transaction_faults({boundary:failure}) as writes:
                    if boundary == 1:
                        with self.assertRaises(httpx.TransportError):
                            asyncio.run(meter.handle_async_request(request))
                    else:
                        self.assertEqual(asyncio.run(meter.handle_async_request(request)).content,b"one")
                sent = int(boundary != 1)
                self.assertEqual(len(calls),sent)
                self.assertEqual(len(writes), 3 if boundary == 2 else 2)
                with limits.locked() as (_,_,_,_,traffic,_,_):
                    self.assertFalse(traffic.get("active") or traffic.get("waiting"))
                    self.assertEqual(len(traffic.get("charges",[])),int(sent or failure=="lost"))
                    data = traffic.get("routes",{}).get("data",{})
                    self.assertEqual([data.get(k,0) for k in ("successes","total_outcomes","bytes_received",
                                                              "timeouts","errors")], [sent,sent,3*sent,0,0])
                for route,protected in (("perps",False),("book",True)):
                    self.assertEqual(limits.admit(route,route,protected),0)
                    limits.finish(route,200)

    def test_failed_local_repair_holds_every_group_until_verified_completion(self):
        requests = []
        def receive(request):
            requests.append(request)
            return httpx.Response(200,content=b"one")
        meter = Metered(httpx.MockTransport(receive), "data", None)
        request = httpx.Request("GET","https://example.invalid")
        for lost in (False,True):
            with self.subTest(admission_reply_lost=lost):
                with connect() as db:
                    db.execute("UPDATE read_policy SET traffic='{}'")
                requests.clear()
                faults = {2:"rollback",3:"rollback"}
                if lost:
                    faults[1] = "lost"
                with self.transaction_faults(faults) as writes, self.assertRaisesRegex(httpx.TransportError,"database"):
                    asyncio.run(meter.handle_async_request(request))
                self.assertEqual((len(writes),len(requests)),(3,int(not lost)))
                with limits.locked(write=True) as (db,_,_,_,traffic,_,now):
                    [(token,entry)] = traffic["active"].items()
                    owner = entry[4]
                    self.assertEqual(entry[0] - entry[3], 20_000)
                    self.assertIn(token,limits.current(traffic,entry[0]-1)[0])
                    self.assertIn(token,limits.current(traffic,entry[0])[1])
                    # Age the lost attempt by its full lease on the database clock.
                    entry[0],entry[3] = now,now-20_000
                    limits.update(db,traffic)
                limits.unsent(token,"wrong-owner")
                for route in limits.GROUPS:
                    for protected in (True,False):
                        self.assertIs(limits.admit("next",route,protected),limits.Refusal.UNRESOLVED)
                self.assertEqual(self.state()["unresolved"],1)
                for _ in range(2):
                    if lost:
                        limits.unsent(token,owner)
                    else:
                        limits.finish(token,200,size=3,owner=owner)
                state = self.state()
                row = state["routes"][0]
                self.assertEqual((state["held"],state["spent"],row["total_outcomes"],row["successes"],
                                  row.get("bytes_received",0)),(False,1,int(not lost),int(not lost),0 if lost else 3))
        self.assertEqual(limits.admit("ready","gamma",True),0)
        limits.finish("ready",200)

    def test_refusals_are_not_provider_failures_or_recovery_permissions(self):
        from polysia.errors import WorkspaceError
        reason = limits.Refusal
        self.assertEqual(limits.admit("cool","book",False),0)
        self.assertIs(limits.admit("cool","book",False),reason.DUPLICATE)
        limits.finish("cool",429,60000)
        self.assertIs(limits.admit("timeout","data",False,wait_ms=limits.SEND_MS),reason.EXPIRED)
        self.assertGreater(limits.admit("holder","book",False,owner="first"),0)
        self.assertIs(limits.admit("holder","book",False,owner="other"),reason.DUPLICATE)
        async def read(client):
            client._ctx.clob._client._transport.transport = httpx.MockTransport(
                lambda _:self.fail("unexpected send"))
            await client.get_order_book(asset_id="77")
        with patch.object(limits,"MAX_WAITERS",1), self.assertRaises(WorkspaceError) as failure:
            discovery_data.public_read((str(uuid4()),),read)
        self.assertEqual(failure.exception.reason,"capacity")
        self.assertFalse(self.state()["held"])
        self.assertEqual(self.state()["routes"][0]["waiting"],1)
        limits.unsent("holder","first")
        self.assertEqual(limits.admit("healthy","perps",False),0)
        limits.finish("healthy",200)
        with limits.locked(write=True) as (db,_,_,_,traffic,_,now):
            traffic["last"] = now+60000
            limits.update(db,traffic)
        self.assertIs(limits.admit("clock","gamma",True),reason.CLOCK)
        with connect() as db:
            db.execute("UPDATE read_policy SET held=true")
        self.assertIs(limits.admit("clone","gamma",True),reason.RESTORE)
        self.assertEqual(len({r.value for r in reason}),6)

    def test_cancel_during_admission_and_deadline_while_waiting(self):
        from threading import Event
        entered, release = Event(), Event()
        original = limits.locked
        @contextmanager
        def delayed(*,write=False):
            with original(write=write) as state:
                yield state
                if not entered.is_set():
                    entered.set()
                    release.wait(2)
                    lost = True
                else:
                    lost = False
            if lost:
                raise psycopg.OperationalError("lost admission acknowledgement")
        async def run():
            meter = Metered(httpx.MockTransport(lambda _: self.fail("unexpected send")), "data", None)
            request = httpx.Request("GET","https://example.invalid")
            with patch.object(limits, "locked", delayed):
                task = asyncio.create_task(meter.handle_async_request(request))
                self.assertTrue(await asyncio.to_thread(entered.wait, 2))
                task.cancel()
                await asyncio.sleep(0)
                task.cancel()
                await asyncio.sleep(0)
                self.assertFalse(task.done(), "cleanup must outlive a second cancellation")
                release.set()
                with self.assertRaises(asyncio.CancelledError):
                    await task
            self.assertEqual(limits.admit("hold","data",False),0)
            limits.finish("hold",429,1600)
            with patch.object(limits, "SEND_MS", 750), patch.object(limits, "admit", wraps=limits.admit) as admit:
                with self.assertRaisesRegex(httpx.TransportError, "queue"):
                    await meter.handle_async_request(request)
                # The route cooldown outlasts this deadline. Only cancellation cleanup is due.
                self.assertEqual(admit.call_count, 1)
        asyncio.run(run())
        with limits.locked() as (_, _, _, _, traffic, _, _):
            self.assertFalse(traffic["active"] or traffic["waiting"])
            self.assertEqual(len(traffic["charges"]),2)
            route = traffic["routes"]["data"]
            self.assertEqual((route["total_starts"],route["total_outcomes"],route.get("timeouts",0)),(2,1,0))

    def test_resource_deadline_distinguishes_queue_from_provider_failure(self):
        from polysia import diagnostics, perps
        from polysia.errors import WorkspaceError

        for group in ("perps","restriction"):
            sent, events = [], []
            def receive(request):
                sent.append(request)
                return httpx.Response(200 if len(sent)==1 else 500,
                    json=dict(country="FI",blocked=False,ip="192.0.2.1"))
            async def fetch(_):
                meter = Metered(httpx.MockTransport(receive),group,public_http.retry_delay)
                if group=="restriction":
                    return await public_http.restriction(None,transport=meter)
                provider = perps.PublicPerps(meter)
                async with provider.client:
                    with perps.current.set(provider):
                        return await perps.public_info({},path="leaderboard")
            def read():
                return discovery_data.public_read((group,str(uuid4())),fetch,provider=group)
            def refused(reason, count):
                events.clear()
                with patch.object(diagnostics,"_enqueue",events.append), self.assertRaises(WorkspaceError) as failure:
                    read()
                self.assertEqual(len(sent),count)
                self.assertEqual(failure.exception.reason,reason)
                self.assertEqual([(e["scope"],e["reason"]) for e in events],
                                 [("public_acquisition",reason),("public_read",reason)])
            with self.subTest(group=group):
                self.assertEqual(limits.admit(group,group,False),0)
                limits.finish(group,429,60000)
                with patch.object(limits,"SEND_MS",200), patch.object(public_http,"DEADLINE",.2):
                    refused("read_wait_expired",0)
                with limits.locked(write=True) as (db,_,_,_,traffic,_,now):
                    self.assertFalse(traffic["active"] or traffic["waiting"])
                    traffic["routes"][group]["retry_at_ms"] = now-1
                    limits.update(db,traffic)
                self.assertFalse(read()["blocked"])
                self.assertEqual(len(sent),1)
                refused("provider_unavailable",2)

    def test_interrupted_physical_read_needs_exclusive_quiescence_and_retains_charge(self):
        sent = []
        request = httpx.Request("GET","https://example.invalid")

        async def receive(_):
            sent.append("retry")
            return httpx.Response(200,content=b"new")

        next_read = Metered(httpx.MockTransport(receive), "data", None)
        async def interrupted(_):
            sent.append("original")
            # Even an expired lease remains occupied while the transport can still run.
            with self.assertRaisesRegex(httpx.TransportError,"outstanding"):
                await next_read.handle_async_request(request)
            return httpx.Response(200,content=b"unrecorded")

        first = Metered(httpx.MockTransport(interrupted), "book", None)
        with (patch.object(limits,"LEASE_MS",0), patch.object(limits,"finish",side_effect=psycopg.OperationalError),
              self.assertRaisesRegex(httpx.TransportError,"database")):
            asyncio.run(first.handle_async_request(request))
        with limits.locked() as (_,source,_,_,traffic,_,_):
            [(token,entry)] = traffic["active"].items()
        self.assertEqual(sent,["original"])
        self.assertEqual(self.state()["unresolved"],1)
        self.assertIs(limits.admit("plain","data",False),limits.Refusal.UNRESOLVED)
        self.assertEqual(asyncio.run(next_read.handle_async_request(request)).content,b"new")
        limits.finish(token,200,owner=entry[4])
        with limits.locked() as (_,_,_,_,traffic,_,_):
            self.assertFalse(traffic["active"])
            self.assertEqual(len(traffic["charges"]),2)
            self.assertEqual(traffic["interrupted"]["source"],source)
            self.assertEqual(traffic["interrupted"]["count"],1)
            book = traffic["routes"]["book"]
            self.assertEqual((book["total_starts"],book["total_outcomes"],book["successes"]),(1,0,0))
            self.assertEqual(traffic["routes"]["data"]["total_outcomes"],1)
        self.assertEqual(sent,["original","retry"])

    def test_reader_fence_rejects_mixed_leases_wrong_mount_and_changed_evidence(self):
        with limits.reader_fence() as reader:
            self.assertEqual(limits.admit("open","data",False,owner="one",reader=reader),0)
        with patch.object(limits,"LEASE_MS",0), limits.reader_fence() as reader:
            self.assertEqual(limits.admit("lost","book",True,owner="two",reader=reader),0)

        def refused():
            with limits.reader_fence() as reader:
                self.assertIs(limits.admit("next","book",True,owner="new",reader=reader),limits.Refusal.UNRESOLVED)
            with limits.locked() as (_,_,_,_,traffic,_,_):
                self.assertNotIn("interrupted",traffic)
                self.assertIn("lost",traffic["active"])
        refused()
        limits.finish("open",200,owner="one")
        with patch.object(limits,"ORDER_RUNTIME",Path(self.marker.name)):
            refused()
        with limits.locked(write=True) as (db,_,_,_,traffic,_,_):
            traffic["active"]["lost"][2] = "data"
            limits.update(db,traffic)
        refused()
        self.assertEqual(self.state()["protected_spent"],1)

    def test_expired_unresolved_survives_traffic_and_requires_shutdown(self):
        from polysia import read_recovery
        self.assertEqual(limits.admit("cool","book",False),0)
        limits.finish("cool",429,60000)
        with patch.object(limits, "LEASE_MS", 0):
            self.assertEqual(limits.admit("lost","data",False),0)
        with limits.reader_fence() as reader:
            self.assertIs(limits.admit("physical","gamma",True,reader=reader),limits.Refusal.UNRESOLVED)
        for intervening in (False, True):
            with self.subTest(intervening=intervening):
                if intervening:
                    self.assertIs(limits.admit("other","gamma",False),limits.Refusal.UNRESOLVED)
                with self.assertRaises(ValueError):
                    read_recovery.seal()
                state = self.state()
                self.assertEqual((state["held"],state["reason"],state["unresolved"]), (True,"unresolved",1))
                self.assertEqual((state["spent"],state["outstanding"]),(2,0))
        with self.assertRaises(ValueError):
            read_recovery.seal(stopped=lambda *_:False)
        with limits.locked() as (_, source, _, _, traffic, _, _):
            expected = read_recovery.fingerprint(traffic["active"])
        sealed = read_recovery.seal(stopped=lambda identity, digest:(identity,digest)==(source,expected))
        self.assertEqual(sealed["traffic"]["reconciled"]["digest"],expected)
        limits.finish("lost",200)
        with limits.locked() as (_, _, _, _, traffic, held, _):
            self.assertTrue(held)
            self.assertEqual(traffic,sealed["traffic"])
            self.assertFalse(traffic["active"])
            self.assertGreater(traffic["routes"]["book"]["retry_at_ms"],sealed["sealed"])
            self.assertEqual(traffic["routes"]["data"]["successes"],0)

    def test_starts_and_outcomes_cross_windows_once(self):
        self.assertEqual(limits.admit("previous","perps",False),0)
        with limits.locked(write=True) as (db, _, _, _, traffic, _, _):
            route = traffic["routes"]["perps"]
            route["window_start_ms"] -= limits.WINDOW_MS
            traffic["active"]["previous"][3] -= limits.WINDOW_MS
            traffic["charges"][0][0] -= limits.WINDOW_MS
            limits.update(db,traffic)
        self.assertEqual(limits.admit("new","perps",False),0)
        limits.finish("previous",200)
        limits.finish("new",502)
        limits.finish("previous",200)
        state = self.state()
        row = state["routes"][0]
        self.assertEqual((row["attempts"],row["successes"],row["errors"]),(1,1,1))
        self.assertEqual((row["total_starts"],row["total_outcomes"]),(2,2))
        self.assertEqual((state["spent"],state["deliveries"]),(1,[]))

    def test_authority_is_bound_at_commit_and_survives_handoff(self):
        request = self.request(budget=9)
        self.send(dict(request, actor="host"),400)
        grant = read_operator.authorized(self.tab,request["lifetime"])
        with patch("polysia.api.read_controls.authorized", side_effect=[grant,False]):
            self.send(request,403)
        self.assertEqual(self.state()["revision"],request["revision"])
        receipt = self.send(request)
        self.assertEqual(receipt["authority"],grant)
        self.assertNotIn(self.tab,str(receipt))
        self.authorize()
        self.assertNotEqual(read_operator.authorized(self.tab,request["lifetime"]),grant)
        self.assertEqual(self.send(request,action="preview"),receipt)
        self.assertEqual(self.state()["recent"][0],receipt)
        self.assertEqual(self.state()["revision"],request["revision"]+1)
        second = limits.ReadChange(**self.request(budget=8))
        direct = limits.change(second,read_operator.host,commit=True)
        self.assertEqual(direct.authority,"host")
        self.assertEqual(self.state()["recent"][0]["authority"],"host")
        self.assertIsNone(limits.LimitReceipt.model_validate({k:v for k,v in receipt.items() if k!="authority"}).authority)

    def test_preview_expiry_replay_stale_target_and_reset(self):
        prior = self.state()["recent"]
        body = self.request(concurrency=4)
        self.assertFalse(self.send(body, action="preview")["committed"])
        self.assertEqual(self.state()["revision"],body["revision"])
        with patch.object(read_operator, "monotonic", return_value=10**14):
            self.send(body,403)
        self.assertEqual(self.client.post("/api/read-apply",json=body).status_code,403)
        for value in (0,-1,5,True,"1",1.3):
            self.send(self.request(concurrency=value),400)
        self.send(self.request(signer="unsafe"),400)
        receipt = self.send(body)
        self.assertEqual(self.send(body),receipt)
        self.assertEqual(self.send(body, action="preview"),receipt)
        self.assertEqual(self.state()["recent"],[receipt, *prior][:8])
        self.assertEqual(self.client.get("/api/read-limits").json()["recent"],[])
        self.send(dict(body,change={"budget":4}),409)
        self.send(dict(body,reference=str(uuid4())),409)
        self.assertEqual(self.state()["requested"],dict(concurrency=4,budget=None))
        self.assertNotEqual(self.state()["revision"], self.state()["applied"])
        self.send(self.request(concurrency=None))
        self.assertEqual(self.state()["revision"],body["revision"]+2)

    def test_draining_restart_urgent_reserve_and_next_admission(self):
        self.send(self.request(concurrency=1,budget=8))
        with ThreadPoolExecutor(2) as workers:
            delays = list(workers.map(lambda token:limits.admit(token,"data",False), ("a","b")))
        self.assertEqual(delays.count(0),1)
        for token in ("a","b"):
            limits.finish(token,200)
        self.assertEqual(limits.admit("c","book",False,cost=4),0)
        self.send(self.request(budget=3))
        limits.finish("c",200)
        self.assertGreater(limits.admit("retry","data",False,retry=True),0)
        self.assertEqual(limits.admit("urgent","data",True),0)
        limits.finish("urgent",200)
        self.send(self.request(budget=8))
        self.assertEqual(self.state()["spent"],5)
        self.assertEqual(limits.admit("last","gamma",False,cost=3),0)
        limits.finish("last",200)
        self.assertGreater(limits.admit("excess","gamma",False),0)
        self.assertEqual(self.state()["revision"], self.state()["applied"])
        self.assertEqual(self.state()["spent"],8)
        with connect() as db:
            db.execute("UPDATE read_policy SET held=true")
        self.assertIs(limits.admit("after-restore","data",False),limits.Refusal.RESTORE)
        self.send(self.request(budget=None),409)

    def test_delivery_is_validated_once_after_retry_and_join_with_an_independent_window(self):
        from concurrent.futures import Future
        from threading import Event
        from polysia.errors import WorkspaceError

        joined = Event()
        attempts = []
        class Joined(Future):
            def result(self, *args, **kwargs):
                joined.set()
                return super().result(*args, **kwargs)

        async def venue(request):
            attempts.append(request.url.path)
            if len(attempts) == 1:
                self.assertTrue(joined.wait(3))
                return httpx.Response(502)
            # Ignore the wire identity after the existing restriction validator checks it.
            return httpx.Response(200, json=dict(country="FI", blocked=False,
                ip="invalid" if len(attempts) == 3 else "192.0.2.1"))

        async def fetch(_):
            transport = Metered(httpx.MockTransport(venue), "restriction", public_http.retry_delay)
            return await public_http.restriction(None, transport=transport)

        def read(key):
            return discovery_data.public_read(("restriction",key),fetch,provider="restriction")

        with (patch.object(discovery_data, "_cache", OrderedDict()),
              patch.object(discovery_data, "Future", Joined), ThreadPoolExecutor(2) as pool):
            first, second = pool.map(read, ["joined", "joined"])
            self.assertEqual(first, second)
            self.assertEqual(read("joined"), first)
            self.assertEqual(len(attempts), 2)
            with self.assertRaises(WorkspaceError):
                read("bad")
            with patch.object(limits, "monotonic", side_effect=[2, 14.001]):
                read("late")
            status = self.state()
            route, = status["routes"]
            self.assertEqual((route["attempts"],route["retries"],route["successes"]),(4,1,3))
            row, = status["deliveries"]
            self.assertEqual(row, dict(workload="restriction", window_start_ms=row["window_start_ms"],
                                       deadline_ms=12000, valid_on_time=1, late=1, unverified=1))
            self.assertNotIn("192.0.2.1",str(status))
            self.assertNotIn("joined",str(status))
            self.assertEqual(limits.inspect(lambda _: True).deliveries[0].model_dump(), row)
            with connect() as db:
                db.execute("""UPDATE read_policy SET traffic=jsonb_set(traffic,
                    '{deliveries,restriction,window_start_ms}', '0')""")
            read("fresh")
            new, = self.state()["deliveries"]
            self.assertEqual((new["valid_on_time"],new["late"],new["unverified"]),(1,0,0))
            self.assertGreater(new["window_start_ms"],row["window_start_ms"])
            self.assertEqual(self.state()["spent"], 5)

    def test_shared_shadow_activity_earns_one_timely_delivery_and_no_credit_for_clipping(self):
        from polysia import public_sdk, shadow_public
        from polysia.public_transport import urgent
        from polysia.operating import POLL_INTERVAL_MS

        attempts = []
        async def venue(request):
            attempts.append(request.url.path)
            if len(attempts) == 2:
                raise httpx.RemoteProtocolError("Reused connection closed", request=request)
            clipped = len(attempts) == 3
            return httpx.Response(200, json=dict(data=[], pagination=dict(
                has_more=clipped, next_cursor="next" if clipped else None)))

        async def exercise():
            async with public_sdk.public_client() as client:
                client._ctx.data._client._transport.transport = httpx.MockTransport(venue)
                cfg = dict(leader="0x"+"1"*40, policy="hold_to_resolution")
                with urgent.set(True), public_sdk.current.set((asyncio.get_running_loop(), client)):
                    results = await asyncio.gather(*(shadow_public.fetch(cfg, 1000, {}) for _ in range(2)))
                    self.assertTrue(all(not result[1] for result in results))
                    self.assertEqual(len(attempts),1)
                    self.assertTrue((await shadow_public.fetch(cfg, 1000, {}))[1])
        asyncio.run(exercise())
        status = self.state()
        self.assertEqual((len(attempts),status["protected_spent"],status["spent"]),(3,3,0))
        window, = status["deliveries"]
        self.assertEqual((window["workload"],window["deadline_ms"],window["valid_on_time"],
                          window["late"],window["unverified"]), ("shadow",POLL_INTERVAL_MS,1,0,1))

    def test_physical_retries_pressure_and_sustained_recovery(self):
        calls = []
        async def send(request):
            calls.append(request)
            if len(calls)==1:
                return httpx.Response(429,headers={"retry-after":"0"},content=b"limited")
            return httpx.Response(200,content=b"{}")
        async def exercise():
            transport = Metered(httpx.MockTransport(send), "gamma", public_http.retry_delay)
            async with httpx.AsyncClient(transport=transport) as client:
                for _ in range(4):
                    self.assertEqual((await client.get("https://isolated.invalid/")).json(),{})
        asyncio.run(exercise())
        status = self.state()
        self.assertEqual((len(calls),status["spent"]), (5,5))
        route = status["routes"][0]
        self.assertEqual((route["retries"],route["limited"],route["cap"]),(1,1,3))
        self.assertEqual(limits.admit("bad","book",False),0)
        limits.finish("bad",503,60000)
        self.assertGreater(limits.admit("blocked","book",False),50000)
        self.assertEqual(limits.admit("healthy","data",False),0)
        limits.finish("healthy",200)

    def test_private_grant_rechecked_after_admission_and_before_retry(self):
        from polysia import public_sdk
        from tests.account_peer import sdk_wire

        calls = []
        def verify():
            if calls:
                raise public_sdk.AccountRefused("Revoked during cooldown")

        def venue(request):
            calls.append(request.url.path)
            return httpx.Response(503, headers={"retry-after":"0"})

        async def exercise():
            with sdk_wire(venue):
                async with public_sdk.account_reader(verify) as service:
                    with self.assertRaises(public_sdk.AccountRefused):
                        await service.get_json("/auth/derive-api-key")
            with sdk_wire(lambda _: httpx.Response(200, json={"ok": True})):
                async with public_sdk.account_reader(lambda: None) as service:
                    self.assertEqual(await service.get_json("/auth/derive-api-key"), {"ok": True})

        asyncio.run(exercise())
        self.assertEqual(calls, ["/auth/derive-api-key"])
        with connect() as db:
            traffic, = db.execute("SELECT traffic FROM read_policy").fetchone()
        self.assertFalse(traffic.get("active"))
        self.assertFalse(traffic.get("waiting"))

    def test_sdk_paginator_never_multiplies_retries(self):
        from polysia.public_sdk import public_client, PublicQuotaExhausted
        from polysia.public_transport import urgent
        calls = []
        async def venue(request):
            calls.append(request.url.path)
            return httpx.Response(429, json={"retry_after_seconds": 0},
                                  headers={"retry-after":"0"} if len(calls)==1 else {})
        async def read():
            async with public_client() as client:
                client._ctx.data._client._transport.transport = httpx.MockTransport(venue)
                with urgent.set(True), self.assertRaises(PublicQuotaExhausted):
                    await client.list_activity(user="0x"+"1"*40, sort_direction="DESC",
                                               page_size=64, start=1).first_page()
        with self.transaction_faults({2:"lost"}):
            asyncio.run(read())
        self.assertEqual(len(calls), 2)
        state = self.state()
        data = state["routes"][0]
        self.assertEqual((state["protected_spent"], data["attempts"], data["retries"], data["limited"]), (2,2,1,2))
        async def long_hold():
            async def delayed(request):
                return httpx.Response(503, json={"retry_after_seconds":60})
            transport = Metered(httpx.MockTransport(delayed), "book", public_http.retry_delay)
            async with httpx.AsyncClient(transport=transport) as client:
                task = asyncio.create_task(client.get("https://isolated.invalid/"))
                try:
                    async with asyncio.timeout(3):
                        while not any(r["route"]=="book" and r["errors"] for r in self.state()["routes"]):
                            await asyncio.sleep(.01)
                finally:
                    task.cancel()
                    await asyncio.gather(task, return_exceptions=True)
        asyncio.run(long_hold())
        self.assertGreater(limits.admit("next", "book", True), 50000)
        self.assertEqual(limits.admit("independent", "gamma", False), 0)
        limits.finish("independent", 200)

    def test_installed_physical_window_and_late_protected_readers(self):
        from time import monotonic
        from polysia.public_transport import urgent

        async def run():
            seen = set()
            peak = active = 0
            started = monotonic()
            full = asyncio.Event()
            async def venue(request):
                nonlocal active, peak
                self.assertNotIn(request.url.path, seen)
                seen.add(request.url.path)
                active += 1
                peak = max(active, peak)
                if active == 4:
                    full.set()
                async with asyncio.timeout(3):
                    await full.wait()
                await asyncio.sleep(.01)
                active -= 1
                return httpx.Response(200, json=dict(key=request.url.path))

            transport = Metered(httpx.MockTransport(venue), "book", public_http.retry_delay)
            async with httpx.AsyncClient(transport=transport, base_url="https://isolated.invalid") as client:
                async def task(i):
                    reply = await client.get("/"+str(i))
                    self.assertEqual(reply.json(), {"key":"/"+str(i)})
                async def protected(first):
                    with urgent.set(True):
                        for index in range(first, first+20):
                            await task(index)
                for i in range(0,60,5):
                    await asyncio.gather(*(task(j) for j in range(i,i+5)))
                self.assertEqual((peak,len(seen)),(4,60))
                self.assertGreater(limits.admit("above","book",False),0)
                late = monotonic()
                await asyncio.gather(protected(60),protected(80))
                self.assertGreater(limits.admit("over","book",True),0)
                elapsed = monotonic()-started
                self.assertLess(elapsed,10)
                self.assertEqual(len(seen),100)
                status = self.state()
                self.assertEqual((status["spent"],status["protected_spent"],status["outstanding"]),(60,40,0))
                print("Isolated HTTPX",len(seen),"peak",peak,"elapsed",round(elapsed,3),
                      "protected",round(monotonic()-late,3),"bytes",status["routes"][0]["bytes_received"])
        asyncio.run(run())


class MixedLoad(TestCase):
    """Same arrivals and costs for the fixed alternatives and actual admission logic."""

    def test_discovery_uses_the_remainder_after_interactive_reads(self):
        def replay(arrivals, share, reserve=2):
            traffic, debits, intervals = {}, [], []
            @contextmanager
            def row(*, write):
                self.assertTrue(write)
                yield None, "qa", 0, limits.ReadCaps(concurrency=None,budget=None), traffic, False, now
            def attempt(key, protected=False):
                delay = limits.admit(key,"data",protected)
                if delay == 0:
                    limits.finish(key,200,size=512)
                return delay
            def charge(db, lifetime, when, cost):
                self.assertEqual((lifetime,when,cost),("qa",now,1))
                debits.append(key)
                return True
            with (patch.object(limits,"locked",row), patch.object(limits,"update"),
                  patch.object(limits,"MAX_UNITS",12-reserve), patch.object(limits,"PROTECTED",reserve)):
                for step in range(12):
                    now = step*limits.WINDOW_MS
                    for i in range(arrivals[step%len(arrivals)]):
                        self.assertEqual(attempt(f"foreground-{step}-{i}"),0)
                    initial = len(debits)
                    with limits.research_debit.set(charge):
                        while len(debits) < 24 and len(debits)-initial < share:
                            key = f"fact-{len(debits)}"
                            if attempt(key):
                                break
                    intervals.append(len(debits)-initial)
                    # The next two protected readers are unknown at dispatch.
                    # The prior urgent pair is still in the rolling window for
                    # one millisecond. Keep both reserved slots through rollover.
                    self.assertLessEqual(sum(not c[2] for c in traffic["charges"]),10,
                                         "spent urgent reserve")
                    now += 1
                    for i in range(2):
                        self.assertEqual(attempt(f"urgent-{step}-{i}",True),0)
                    self.assertLessEqual(len(traffic["charges"]),12)
                    if len(debits)==24:
                        break
            self.assertEqual(debits,[f"fact-{i}" for i in range(24)],"unfinished work")
            return intervals

        mixed = (8,2,2,8,2,2)
        self.assertLessEqual(len(replay(mixed,24)), 5, "mixed load completion horizon")
        self.assertEqual(replay(mixed,2),[2]*12)
        for share in (2,24):
            self.assertEqual(replay((8,),share),[2]*12)
        # A stranded queue misses the deadline. Stealing one reserved slot
        # fails before the urgent arrivals even if all research would fit.
        with self.assertRaisesRegex(AssertionError,"unfinished work"):
            replay(mixed,1)
        with self.assertRaisesRegex(AssertionError,"spent urgent reserve"):
            replay(mixed,24,reserve=1)

    def replay(self, fixed=None):
        from contextlib import contextmanager
        from heapq import heappop, heappush

        # No network or sleeping. Only the PostgreSQL row and provider clock are
        # substituted. Separate tests exercise real row contention and HTTPX sends.
        traffic, due, charges, delivered, revisions = {}, [], [], {}, []
        now = 0

        @contextmanager
        def row(*, write):
            self.assertTrue(write)
            yield None, "qa", 0, limits.ReadCaps(concurrency=fixed, budget=None), traffic, False, now

        def start(key, protected=False):
            route = "data" if protected else "book"
            if limits.admit(str(key), route, protected) != 0:
                return False
            charges.append(now)
            self.assertLessEqual(sum(t > now-10000 for t in charges), 100)
            outstanding = sum(not r[1] for r in traffic["active"].values())
            self.assertLessEqual(outstanding, fixed or 4)
            # Delay without a quota signal, then a constrained upstream and recovery.
            duration = (100 if protected else 2100 if now < 2000 else
                        2400 if now < 4500 and outstanding > 2 else 200)
            heappush(due, (now + duration, key, protected))
            return True

        with patch.object(limits, "locked", row), patch.object(limits, "update"):
            self.assertEqual(len(charges), 0)
            next_key = 0
            for now in range(0, 12001, 50):
                while due and due[0][0] <= now:
                    _, key, protected = heappop(due)
                    self.assertNotIn(key, delivered)
                    delivered[key] = now
                    limits.finish(str(key), 200, size=512)
                    if not protected:
                        route = traffic["routes"]["book"]
                        if fixed:
                            # Fixed reference leaves operator, quota and reserve intact.
                            route["cap"] = fixed
                        revisions.append((now, route["cap"]))
                # Two readers each need ten pairs of attempts, arriving late.
                if 5000 <= now < 7000 and now % 100 == 0:
                    for member in range(2):
                        key = 60 + (now-5000)//50 + member
                        self.assertTrue(start(key, True))
                while next_key < 60 and start(next_key):
                    next_key += 1
                if now == 9000 and len(charges) == 100:
                    self.assertGreater(limits.admit("excess", "book", False), 0)
                    self.assertGreater(limits.admit("excess2", "data", True), 0)
            self.assertEqual(len(charges), len(set(traffic.get("active", {}))) + len(delivered))
            self.assertEqual(sum(k>=60 for k in delivered), 40)
            latency = {k: end - (0 if k < 60 else 5000 + (k-60)//2*100) for k, end in delivered.items()}
            tail = max(latency[k] for k in range(60,100))
            self.assertLessEqual(tail, 10000)
            self.assertEqual(traffic["routes"]["data"]["attempts"], 40)
            if not fixed:
                self.assertEqual(min(r[1] for r in revisions), 2)
                self.assertLessEqual(next(t for t,cap in revisions if t>4500 and cap==4) - 4500, 20000)
                self.assertEqual(revisions[-1][1], 4)
                self.assertEqual(len(charges), 100)
                self.assertEqual(delivered.keys(), set(range(100)))
            summary = dict(cap=fixed or "auto", first=min(delivered.values()), tail=tail,
                           completed_by_horizon=len(delivered), attempts=len(charges), total_ms=sum(latency.values()),
                           last=max(delivered.values()), bytes=len(delivered)*512)
            print("Isolated public replay", summary)
            return summary

    def test_auto_and_fixed_against_identical_burst_pressure_and_late_demand(self):
        actual = self.replay()
        fixed = [self.replay(n) for n in range(1,5)]
        best = min(fixed, key=lambda x:(-x["completed_by_horizon"], x["total_ms"]))
        self.assertTrue(actual["completed_by_horizon"] > best["completed_by_horizon"] or
                        (actual["completed_by_horizon"] == best["completed_by_horizon"] and actual["attempts"] <= best["attempts"]
                         and actual["total_ms"] < best["total_ms"]))
