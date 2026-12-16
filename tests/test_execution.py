"""Isolated native IOC and independently held order evidence. No external transport."""
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal as D
from unittest import TestCase, skipUnless
from uuid import uuid4
from threading import Event

from polysia import account_access as access, execution as run
from polysia.foundation import connect
from tests.account_peer import Peer
from tests.qa_database import database_enabled
from tests.research_fixture import save_draft, save_selection
from tests.test_strategy_policy import RULE, START, action, window


def ref():
    return str(uuid4())


class Receiver(Peer):
    lost = False
    coverage = True
    generation = 1

    def __init__(self):
        super().__init__()
        self.actor = ref()
        self.accounts[0].wallet = "0x11111111"+uuid4().hex
        self.orders_seen = {}
        self.admissions = []
        self.after = lambda:None

    def balance(self,row,check):
        return dict(super().balance(row,check),cash="5.00")

    def section(self,row,section,check):
        return dict(super().section(row,section,check),complete=self.coverage)

    def mandate(self,subject):
        return self.grant

    def owns(self,grant):
        return self.allowed and self.grant.reference==grant.reference

    def controls(self,subject):
        return self.allowed and subject.wallet==self.accounts[0].wallet

    def opportunity(self,subject,draft):
        assert self.controls(subject) and draft in self.grant.strategies
        return self.venue

    def after_wait(self,_):
        self.after()
        return self.venue

    def accepts(self,subject,identity,venue,receive):
        if not self.controls(subject) or self.generation!=venue.generation or identity in self.admissions:
            return False
        receive()
        self.admissions.append(identity)
        return True

    def observe_native(self,subject,identity,result):
        assert self.admissions.count(identity)==1 and identity not in self.orders_seen
        assert result["events"].count("OrderSubmitted")==1
        self.orders_seen[identity] = dict(identity=identity,wallet=subject.wallet,session=subject.session,
            venue_order=ref(),asset=self.venue.signal.asset,condition=self.venue.signal.condition,
            currency="pUSD",terminal=False,complete=True,authoritative=True,
            cumulative=str(sum(D(f["size"]) for f in result["fills"])),
            fills=[dict(trade=f["trade_id"],price=f["price"],size=f["size"],fee=f["fee"],
                        state="matched",balance_verified=False) for f in result["fills"]])
        if self.lost:
            raise TimeoutError

    def readback(self,subject,identity):
        return self.orders_seen[identity]


def prepare(peer, drafts, *, asset="77"):
    account = peer.accounts[0]
    with connect() as db:
        lifetime = access.lifetime(db)
    subject = access.Subject(wallet=account.wallet,lifetime=lifetime,session=account.session,revision=0)
    selection = access.decide(peer,access.Decision(**subject.model_dump(),action="connect",operation=ref()))
    subject.revision = selection.revision
    peer.grant = run.Mandate(environment="isolated",wallet=account.wallet,network="Polygon",
        session=account.session,signer=account.signer,reference=ref(),expires_ms=START+300000,
        generation=1,route=ref(),entries=4,per_order="4.60",maximum="4.60",fees="0.50",
        loss="4.60",turnover="4.60",assets=[asset],actions=["increase","reconcile"],
        strategies={row["id"]:row["terms_id"] for row in drafts})
    run.provision(peer,subject)
    return subject


def observation(peer,leader,**changes):
    now = START+240000
    signal = dict(action(now),id=ref(),leader=leader,price="0.50",shares="11",outcome_index=0)
    fields = dict(environment="isolated",route=peer.grant.route,generation=1,eligible=True,
                  status="open",fee_rate="0.02",cash_min="1",signal=signal,
                  earliest_ms=now+100,latest_ms=now+105,expires_ms=now+5000,route_expires_ms=now+60000,
                  quantity_bound=True, book=dict(ask="0.50",ask_size="2",bid="0.49",bid_size="20",
                        minimum="5",tick="0.01",source_ms=now+20,received_ms=now+30))
    return run.Venue.model_validate(fields | changes)


@skipUnless(database_enabled("POLYSIA_TEST_DATABASE"),"isolated account and order records")
class Execution(TestCase):
    def setUp(self):
        self.leader = "0x77777777"+uuid4().hex
        save_selection(dict(address=self.leader,name="Synthetic leader"))
        self.drafts = [save_draft(dict(id=ref(),revision=0,name="Timed follower",address=self.leader,
            budget_usd="5.00",entry_usd="4.50",policy="hold_to_resolution",
            sizing=dict(mode="percentage",percent="50"),
            rules=dict(RULE,windows=[window(80,100)]))) for _ in range(2)]
        self.key = self.drafts[0]["id"]
        self.peer = Receiver()
        self.subject = prepare(self.peer,self.drafts)
        self.addCleanup(self.cleanup,self.peer)

    def cleanup(self,peer):
        with connect() as db:
            for table in ("execution_events","execution_intents","execution_accounts"):
                db.execute("DELETE FROM "+table+" WHERE wallet=%s",(peer.accounts[0].wallet,))
            db.execute("DELETE FROM account_access WHERE actor=%s",(peer.actor,))

    def reserve(self):
        self.peer.venue = observation(self.peer,self.leader)
        return run.reserve(self.peer,self.subject,self.key,self.peer.venue)

    def test_same_revision_rehearsal_requires_separate_authority_and_original_costs(self):
        from fastapi.testclient import TestClient
        from polysia.web import application
        app = application()
        p,s = self.peer,self.subject
        p.venue = observation(p,self.leader)
        app.state.account_peer = p
        proposal = dict(subject=s.model_dump(),draft=self.key,revision=1,operation=ref(),
                        terms_id=self.drafts[0]["terms_id"])
        with TestClient(app,base_url="http://localhost",headers={"origin":"http://localhost"}) as client:
            def post(name,data,status=200):
                response = client.post("/api/account-"+name,json=data)
                self.assertEqual(response.status_code,status,response.text[:350])
                return response.json()
            post("proposal",proposal,403)
            app.state.execution_peer = p
            quote = post("proposal",proposal)
            self.assertEqual(quote["amount"],"2.777500")
            command = dict(proposal,review=quote["review"],action="dispatch")
            post("command",dict(command,revision=2),409)
            p.venue.fee_rate = "0"
            post("command",command,409)
            self.assertFalse(p.admissions)
            p.venue.fee_rate = "0.02"
            p.lost = True
            post("command",command,503)
            read = post("activity",s.model_dump())
            self.assertEqual((read["committed"],read["orders"][0]["status"]),("2.777500","uncertain"))
            stop = dict(subject=s.model_dump(),control=1,action="stop",operation=ref())
            for _ in range(2):
                result = post("command",stop)
                self.assertTrue(result["stopped"])
                self.assertEqual(result["last_control"],stop["operation"])
                self.assertEqual(result["control"],2)
            repair = dict(subject=s.model_dump(),action="reconcile",intent=proposal["operation"],operation=ref())
            current = post("command",repair)
            self.assertEqual(current,post("activity",s.model_dump()))
            self.assertEqual(current["orders"][0]["last_recheck"],repair["operation"])
            self.assertEqual(current,post("command",repair))
            self.assertEqual(current["orders"][0]["reserve"],"1.767500")
            self.assertEqual(p.admissions,[proposal["operation"]])
            p.allowed = False
            post("activity",s.model_dump(),403)

    def test_controls_win_before_recipient_acceptance(self):
        for action in ("stop","pause","tighten","handover"):
            with self.subTest(action=action), ThreadPoolExecutor(2) as pool:
                peer = Receiver()
                subject = prepare(peer,self.drafts)
                self.addCleanup(self.cleanup,peer)
                peer.venue = observation(peer,self.leader)
                identity = run.reserve(peer,subject,self.key,peer.venue)
                waiting,release = Event(),Event()
                accept = peer.accepts
                def before(*args):
                    waiting.set()
                    self.assertTrue(release.wait(10))
                    return accept(*args)
                peer.accepts = before
                def intervene():
                    try:
                        self.assertTrue(waiting.wait(10))
                        self.assertEqual(peer.admissions,[])
                        response = run.control(peer,subject,ref(),1,action,
                                               maximum="2.00" if action=="tighten" else None)
                        self.assertEqual(response["revision"],2)
                        self.assertEqual(peer.admissions,[])
                    finally:
                        release.set()
                pending = pool.submit(intervene)
                # Keep the native engine on its owning thread across all interleavings.
                with self.assertRaises(run.Withheld):
                    run.dispatch(peer,subject,identity)
                pending.result(10)
                self.assertEqual((peer.admissions,peer.orders_seen),([],{}))
                self.assertEqual(D(run.inspect(peer,subject)["committed"]),0)

    def test_joint_ceiling_applies_before_either_strategy(self):
        for ceiling in ("3.00","4.00"):
            other = "0x88888888"+uuid4().hex
            save_selection(dict(address=other,name="Other leader"))
            limited = save_draft(dict(id=ref(),revision=0,name="Account limit",address=other,
                budget_usd="5.00",entry_usd="4.50",policy="hold_to_resolution",
                sizing=dict(mode="percentage",percent="50"),rules=dict(RULE,account_usd=ceiling)))
            for first,second in ((limited,self.drafts[0]),(self.drafts[0],limited)):
                with self.subTest(ceiling=ceiling,first=first["id"]):
                    peer = Receiver()
                    subject = prepare(peer,[first,second])
                    self.addCleanup(self.cleanup,peer)
                    peer.venue = observation(peer,first["address"])
                    identity = run.reserve(peer,subject,first["id"],peer.venue)
                    run.dispatch(peer,subject,identity)
                    peer.orders_seen[identity]["terminal"] = True
                    run.reconcile(peer,subject,identity)
                    self.assertEqual(D(run.inspect(peer,subject)["committed"]),D("1.010000"))
                    peer.venue = observation(peer,second["address"])
                    if ceiling=="3.00":
                        with self.assertRaises(run.Withheld):
                            run.reserve(peer,subject,second["id"],peer.venue)
                        self.assertEqual(peer.admissions,[identity])
                    else:
                        other_id = run.reserve(peer,subject,second["id"],peer.venue)
                        self.assertEqual(D(run.inspect(peer,subject)["committed"]),D("3.787500"))
                        run.dispatch(peer,subject,other_id)
                        self.assertEqual(peer.admissions,[identity,other_id])

    def test_signal_identity_survives_redelivery_and_restart(self):
        repeated = save_draft(dict(id=ref(),revision=0,name="Repeat fills",address=self.leader,
            budget_usd="10.00",entry_usd="4.50",policy="hold_to_resolution",
            sizing=dict(mode="percentage",percent="50"),rules=dict(RULE,repeat=True)))
        peer = Receiver()
        subject = prepare(peer,[repeated])
        self.addCleanup(self.cleanup,peer)
        base = observation(peer,self.leader).signal.model_dump(exclude_unset=True)
        for changes in (dict(unsupported="not a completed buy"),dict(complete=False),
                        dict(received_ms=base["source_ms"]-2000)):
            with self.subTest(changes=changes),self.assertRaises(run.Withheld):
                run.reserve(peer,subject,repeated["id"],observation(peer,self.leader,signal=dict(base,id=ref())|changes))
        self.assertEqual(run.inspect(peer,subject)["orders"],[])
        part = dict(id="fill-one",shares="11",price="0.50",source_ms=base["source_ms"])
        def reserve_fragment(*parts):
            signal = dict(base,fragments=list(parts),id=ref(),complete=True)
            peer.venue = observation(peer,self.leader,signal=signal)
            peer.venue.book.received_ms += len(peer.admissions)
            return run.reserve(peer,subject,repeated["id"],peer.venue)
        identity = reserve_fragment(part)
        run.dispatch(peer,subject,identity)
        peer.orders_seen[identity]["terminal"] = True
        run.reconcile(peer,subject,identity)
        for parts in ([part],[dict(part,price="0.49")],[dict(part,shares="5"),dict(part,id="new",shares="6")]):
            with self.assertRaises(run.Withheld):
                reserve_fragment(*parts)
        next_id = reserve_fragment(dict(part,id="fill-two"))
        run.dispatch(peer,subject,next_id)
        self.assertEqual(peer.admissions,[identity,next_id])
        self.assertEqual(D(run.inspect(peer,subject)["committed"]),D("3.787500"))

    def test_final_scope_economics_and_receiver_fences(self):
        p,s = self.peer,self.subject
        for key,value in (("status","suspended"),("status","closed"),("status","cancel_only"),
                          ("status","post_only"),("status","unknown"),("fee_rate",None),("fee_rate","0.03"),
                          ("eligible",False),("route",ref()),("latest_ms",START+245000),("quantity_bound",False),
                          ("tick","0.02"),("minimum","6"),("coverage",False),("allowed",False),("generation",2)):
            with self.subTest(key=key):
                identity = self.reserve()
                def change():
                    if key in ("allowed","coverage","generation"):
                        setattr(p,key,value)
                    elif key in ("tick","minimum"):
                        setattr(p.venue.book,key,value)
                    else:
                        setattr(p.venue,key,value)
                p.after = change
                with self.assertRaises(run.Withheld):
                    run.dispatch(p,s,identity)
                p.allowed = p.coverage = True
                p.generation = 1
                self.assertEqual(p.admissions,[])
                self.assertEqual(run.inspect(p,s)["orders"],[])
        p.after = lambda:None
        identity = self.reserve()
        reply = run.dispatch(p,s,identity)
        self.assertEqual(reply["status"],"partial")
        self.assertEqual(p.admissions,[identity])
        self.assertEqual(p.orders_seen[identity]["fills"][0]["fee"],"0.010000")

    def test_scoped_conflict_survives_refusal_and_requires_authoritative_resolution(self):
        p,s = self.peer,self.subject
        identity = self.reserve()
        run.dispatch(p,s,identity)
        reply = p.orders_seen[identity]
        reply["terminal"] = True
        fill = reply["fills"][0]
        fill.update(state="confirmed",balance_verified=True)
        run.reconcile(p,s,identity)
        for change in (dict(fills=[dict(fill,price="0.4900")]),dict(cumulative="0",fills=[])):
            p.orders_seen[identity] = reply | change
            with self.assertRaises(run.Withheld):
                run.reconcile(p,s,identity)
            order = run.inspect(p,s,activity=True).orders[0]
            self.assertEqual((order.status,D(order.fills[0].price)),("disputed",D("0.50")))
            self.assertTrue(order.conflict)
            p.venue = observation(p,self.leader)
            with self.assertRaisesRegex(run.Withheld,"Unresolved"):
                run.reserve(p,s,self.drafts[1]["id"],p.venue)
            p.orders_seen[identity] = reply
            with self.assertRaises(run.Withheld):
                run.reconcile(p,s,identity)
            reply.update(resolves=order.conflict)
            fill.update(fee="0.01",price="0.5000")
            self.assertEqual(run.reconcile(p,s,identity)["status"],"closed")
            self.assertEqual(run.inspect(p,s)["committed"],"1.010000")
            self.assertEqual(p.admissions,[identity])
            del reply["resolves"]
        second = run.reserve(p,s,self.drafts[1]["id"],p.venue)
        p.lost = True
        with self.assertRaises(TimeoutError):
            run.dispatch(p,s,second)
        other = p.orders_seen[second]
        distinct = other["venue_order"]
        other.update(venue_order=reply["venue_order"])
        other["fills"][0].update(trade="different")
        with self.assertRaisesRegex(run.Withheld,"owned"):
            run.reconcile(p,s,second)
        held = run.inspect(p,s,activity=True).orders[0]
        self.assertEqual((held.status,held.fills),("disputed",[]))
        other.update(venue_order=distinct,resolves=held.conflict)
        self.assertEqual(run.reconcile(p,s,second)["status"],"partial")
        self.assertEqual(p.admissions,[identity,second])

    def test_unrepresentable_amount_keeps_original_reservation_and_evidence(self):
        p,s = self.peer,self.subject
        identity = self.reserve()
        p.lost = True
        with self.assertRaises(TimeoutError):
            run.dispatch(p,s,identity)
        reply = p.orders_seen[identity]
        fill = reply["fills"][0]
        reply.update(cumulative="2.000001",fills=[dict(fill,size="2.000001")])
        with self.assertRaisesRegex(run.Withheld,"precision"):
            run.reconcile(p,s,identity)
        held = run.inspect(p,s,activity=True)
        self.assertEqual((held.committed,held.orders[0].fills),("2.777500",[]))
        with connect() as db:
            value, = db.execute("""SELECT evidence->'reported'->>'cumulative' FROM execution_events
                WHERE intent=%s AND evidence->>'kind'='conflict'""",(identity,)).fetchone()
        self.assertEqual(value,"2.000001")
        reply.update(cumulative="2",resolves=held.orders[0].conflict,
                     fills=[dict(fill,size="1",fee="0.005"),dict(fill,trade="more",size="1",fee="0.005000")])
        run.reconcile(p,s,identity)
        self.assertEqual(len(run.inspect(p,s,activity=True).orders[0].fills),2)
        self.assertEqual(run.reconcile(p,s,identity)["reserved"],"1.767500")

    def test_lost_partial_pause_restart_and_terminal_void(self):
        p,s = self.peer,self.subject
        identity = self.reserve()
        p.lost = True
        with self.assertRaises(TimeoutError):
            run.dispatch(p,s,identity)
        first = run.inspect(p,s)
        self.assertEqual((first["orders"][0]["status"],first["committed"]),("uncertain","2.777500"))
        with self.assertRaises(run.Withheld):
            run.dispatch(p,s,identity)
        with self.assertRaises(run.Withheld):
            self.reserve()
        command = ref()
        paused = run.control(p,s,command,1,"pause")
        self.assertEqual(paused,run.control(p,s,command,1,"pause"))
        reply = p.orders_seen[identity]
        reply["complete"] = False
        with self.assertRaises(run.Withheld):
            run.reconcile(p,s,identity)
        reply["complete"] = True
        partial = run.reconcile(p,s,identity)
        self.assertEqual(D(partial["reserved"]),D("1.767500"))
        self.assertEqual(run.reconcile(p,s,identity),partial)
        self.assertFalse(run.inspect(p,s)["confirmed"])
        reply["authoritative"] = False
        reply["fills"][0]["state"] = "failed"
        with self.assertRaises(run.Withheld):
            run.reconcile(p,s,identity)
        self.assertEqual(run.inspect(p,s)["committed"],"2.777500")
        reply["authoritative"] = True
        run.reconcile(p,s,identity)
        self.assertEqual(D(run.inspect(p,s)["committed"]),D("1.767500"))
        reply["terminal"] = True
        for _ in range(2):
            run.reconcile(p,s,identity)
        final = run.inspect(p,s)
        self.assertTrue(final["paused"])
        self.assertEqual(D(final["committed"]),0)
        self.assertEqual(p.admissions,[identity])
        with connect() as db:
            kinds = [r[0] for r in db.execute("SELECT evidence->>'kind' FROM execution_events WHERE intent=%s",(identity,))]
        self.assertEqual((kinds.count("fill"),kinds.count("void"),kinds.count("dispatch")),(1,1,1))

    def test_concurrent_claim_and_other_wallet_remain_independent(self):
        p,s = self.peer,self.subject
        p.venue = observation(p,self.leader)
        def claim(draft):
            try:
                return run.reserve(p,s,draft["id"],p.venue)
            except run.Withheld:
                return None
        with ThreadPoolExecutor(2) as pool:
            claims = list(filter(None,pool.map(claim,self.drafts)))
        self.assertEqual(len(claims),1)
        other = Receiver()
        account = prepare(other,self.drafts)
        self.addCleanup(self.cleanup,other)
        other.venue = observation(other,self.leader,fee_rate="0")
        with self.assertRaises(run.Withheld):
            run.dispatch(other,account,claims[0])
        key = run.reserve(other,account,self.key,other.venue)
        p.after = lambda:run.control(p,s,ref(),1,"tighten",maximum="2.00")
        with self.assertRaises(run.Withheld):
            run.dispatch(p,s,claims[0])
        self.assertFalse(p.admissions)
        run.dispatch(other,account,key)
        reply = other.orders_seen[key]
        reply["terminal"] = True
        for state in ("mined","retrying","confirmed"):
            reply["fills"][0]["state"] = state
            run.reconcile(other,account,key)
            self.assertFalse(run.inspect(other,account)["confirmed"])
        reply["fills"][0]["balance_verified"] = True
        run.reconcile(other,account,key)
        self.assertEqual(D(run.inspect(other,account)["confirmed"]["77"]),D(2))
        self.assertEqual(D(run.inspect(other,account)["committed"]),1)
        self.assertEqual(other.admissions,[key])
        self.assertEqual(D(run.inspect(p,s)["remaining"]),2)
