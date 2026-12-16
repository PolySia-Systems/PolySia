"""Isolated native IOC and independently held order evidence. No external transport."""
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal as D
from unittest import TestCase, skipUnless
from uuid import uuid4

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

    def accepts(self,subject,identity,venue):
        if not self.controls(subject) or self.generation!=venue.generation or identity in self.admissions:
            return False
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
            repair = dict(subject=s.model_dump(),action="reconcile",intent=proposal["operation"])
            current = post("command",repair)
            self.assertEqual(current,post("activity",s.model_dump()))
            self.assertEqual(current["orders"][0]["reserve"],"1.767500")
            self.assertEqual(p.admissions,[proposal["operation"]])
            p.allowed = False
            post("activity",s.model_dump(),403)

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
