"""Exact boundaries shared by reviewed simulations and isolated admission."""
from decimal import Decimal as D
from itertools import product
from unittest import TestCase

from polysia import pricing, strategy_policy as policy
from polysia.strategy_models import CopyRules, CopySize

START = 1797336000000
END = START + 300000
CONDITION = "0x" + "1"*64
RULE = dict(version=1, scope="all", clock="recorded")
MARKET = dict(condition=CONDITION, cycle="12UTC", revision="r1", start_ms=START, end_ms=END,
              status="open", basis="fixed", verified=True, known_ms=START-1)


def action(t=START+240000, **fields):
    return dict(dict(source_ms=t, received_ms=t, market=MARKET, condition=CONDITION, clock="recorded",
                     side="BUY", asset="77", price="0.40", shares="11.02"), **fields)


def window(a,b):
    return dict(lower=str(a),upper=str(b))


class Strategy(TestCase):
    def test_explicit_windows_and_normalized_limits(self):
        self.assertFalse(policy.has_entry_window({}))
        for invalid in (dict(windows=[]), dict(first_seconds=0), dict(last_seconds=None)):
            self.assertTrue(policy.has_entry_window(invalid))
            with self.assertRaises(ValueError):
                CopyRules(**(RULE | invalid))
        values = ("0.01", "0.02", "0.10", "0.50", "1.00", "1.01", "9.99", "10.00", "1000000.00")
        for entry, budget in product(values, repeat=2):
            self.assertEqual(policy.affordable(entry, budget), int(entry.replace(".", "")) <= int(budget.replace(".", "")))

    def test_arrival_samples_keep_observation_and_submission_distinct(self):
        from polysia.discovery_copy import arrival_sample
        self.assertIsNone(arrival_sample([-1, None, False]))
        pair = arrival_sample([1, 2, -3])
        self.assertEqual((pair.count, pair.median_ms, pair.p95_ms), (2, "1.5", None))
        self.assertIsNone(arrival_sample(range(19)).p95_ms)
        self.assertEqual(arrival_sample(range(1, 21)).p95_ms, 19)
        self.assertEqual(arrival_sample(range(1, 22)).p95_ms, 20)

    def test_retained_timing_preserves_the_economic_denominator(self):
        from polysia.discovery_timing import counts
        leaders = ["0x" + str(i)*40 for i in range(10)]
        late = dict(RULE, windows=[window(80,100)])
        rows = [action(START+(250000 if i < 23 else 220000), id=str(i),
                       leader=leaders[i%10], outcome_index=1, complete=True)
                for i in range(100)]
        for row in rows[-5:]:
            del row["source_ms"]
        rows[0]["received_ms"] = END
        part = dict(id="fill", source_ms=START+250000, shares="11.02", price="0.40")
        rows[1]["fragments"] = [part, part.copy()]
        original = counts(late, leaders, rows + rows[::-1])
        self.assertEqual(original, dict(inside=23, outside=72, unknown=5, total=100, unlinked=0,
                                        expired_on_arrival=1))
        revised = [*rows]
        revised[2] = action(START+1000, id="2", leader=leaders[2], outcome_index=1, complete=True)
        self.assertEqual(counts(late, leaders, revised), dict(original, inside=22, outside=73))
        self.assertEqual(counts(late, leaders, rows), original)
        self.assertEqual(counts(dict(late, clock="execution"), leaders, rows)["unknown"], 100)
        self.assertEqual(counts(dict(late, outcomes=["78"]), leaders, rows)["total"], 0)
        alias = dict(rows[1], id="alias")
        self.assertEqual(counts(late, leaders, rows+[alias]),
                         dict(original, total=99, inside=22, unlinked=2))

    def test_total_quote_and_signal_age_at_decision(self):
        for one_sided in (False, True):
            for source, age in product(("quote", "signal"), (29999, 30000, 30001, 32999, 34000, 59000)):
                with self.subTest(one_sided=one_sided, source=source, age=age):
                    received = START - age // 2
                    event = dict(action(START), source_ms=START-age if source == "signal" else received)
                    book = dict(source_ms=START-age if source == "quote" else received,
                                received_ms=received, ask="0.40", bid="0.39",
                                bid_size="10", ask_size="10", tick="0.01")
                    price, issue = pricing.executable_price(event, book, one_sided=one_sided)
                    if age <= 30000:
                        self.assertEqual((price, issue), (D("0.40"), None))
                    else:
                        self.assertIsNone(price)
                        self.assertEqual(issue, pricing.PriceIssue.STALE)

    def test_example_prices_both_rows_at_the_executable_limit(self):
        from polysia.preview import illustrate
        def demo(mode,cap,adverse="2",slip="2",**rules):
            return illustrate(dict(sizing=dict(mode=mode),budget_usd="50",entry_usd=cap,
                              rules=dict(RULE,slippage_cents=slip,adverse_cents=adverse,**rules)))
        mirror = demo("mirror","5.60")
        small,large = mirror["examples"]
        self.assertEqual((small["debit"],large["target_cost"],large["debit"]),("4.726800","5.777200","0"))
        self.assertEqual((mirror["limit"],mirror["examples"][1]["decision"]["status"],mirror["examples"][1]["decision"]["debit"]),("0.52","skip","0"))
        minimum = demo("minimum","2.55")
        self.assertEqual([row["debit"] for row in minimum["examples"]],["0","0"])
        self.assertEqual(minimum["examples"][1]["decision"]["status"],"skip")
        for mode,cap,debit in (("mirror","5.60","5.555000"),("minimum","2.55","2.525000"),("fixed","5","4.999500")):
            answer = demo(mode,cap,"0","0")["examples"][1]["decision"]
            self.assertEqual((answer["status"],answer["debit"]),("copy",debit))
        self.assertEqual([row["target"] for row in demo("fixed","5")["examples"]],["9.52","9.52"])
        for overrides in (dict(adverse="1"),dict(slip="1"),dict(price_max="0.51")):
            answer = demo("mirror","5.67",**overrides)
            self.assertEqual((answer["limit"],answer["examples"][1]["decision"]["debit"]),("0.51","5.666100"))
        for cap,status in (("5.77","skip"),("5.78","copy")):
            self.assertEqual(demo("mirror","6",account_usd=cap)["examples"][1]["decision"]["status"],status)

    def test_sizing_is_not_a_complete_approval(self):
        from polysia.preview import illustrate
        def demo(maximum,**fields):
            answer = illustrate(dict(sizing=dict(mode="fixed"),budget_usd="50",entry_usd="5",
                rules=dict(RULE,price_max=maximum,**fields)))
            self.assertEqual(answer["examples"][1]["target_cost"],"4.999500")
            return answer["examples"][1]["decision"]
        for limit in ("0.50","0.60"):
            valid = demo(limit)
            self.assertEqual((valid["status"],valid["debit"]),("copy","4.999500"))
        for options in ({},dict(exclude_tags=["1"])):
            held = demo("0.40",**options)
            self.assertEqual((held["status"],held["debit"]),("skip","0"))
            self.assertIn("0.50 exceeds 0.40",held["reason"])
        levels = demo("0.50",stop_loss="10",take_profit="20",sell_floor="0.45")
        self.assertEqual((levels["status"],levels["stop_bid"],levels["profit_bid"]),("copy","0.4545","0.606"))
        self.assertEqual(demo("0.50",stop_loss="10",sell_floor="0.450001")["status"],"skip")
        self.assertEqual(demo("0.50",take_profit="96",sell_floor="0.35")["status"],"copy")
        self.assertEqual(demo("0.50",take_profit="97",sell_floor="0.35")["status"],"skip")
        missing = demo("0.50",exclude_tags=["1"])
        self.assertEqual((missing["status"],missing["debit"]),("unknown",None))
        self.assertEqual(demo("0.50",windows=[window(0,20)])["status"],"skip")
        self.assertEqual(demo("0.50",windows=[window(80,100)])["status"],"copy")
        self.assertEqual(demo("0.50",account_usd="4.99")["status"],"skip")

    def test_worked_interval_is_shared_and_never_rounded(self):
        from polysia.preview import illustrate
        plan = dict(policy="hold_to_resolution", sizing=dict(mode="minimum"), budget_usd="50", entry_usd="5")
        skip,copy = illustrate(dict(plan,sizing=dict(mode="percentage",percent="50")))["examples"]
        self.assertEqual((skip["target"],skip["target_cost"],skip["debit"]),("4.50","2.272500","0"))
        self.assertEqual((copy["target"],copy["debit"],copy["fee"]),("5.50","2.777500","0.027500"))
        from polysia.strategy_models import EntryExample
        subject = dict(plan, policy="hold_to_resolution", id="baba0000-3030-4060-8000-012345678900",
                       revision=1, address="0x"+"ab"*20)
        payload = EntryExample(**subject).model_dump(exclude_unset=True)
        self.assertEqual(illustrate(payload)["plan"],payload)
        for missing in ("address","revision","id"):
            with self.assertRaises(ValueError):
                EntryExample(**{k:v for k,v in subject.items() if k != missing})
        self.assertEqual((skip["decision"]["cause"],copy["decision"]["status"]), ("below_minimum","copy"))
        refused = illustrate(dict(plan,sizing=dict(mode="percentage",percent="50"),
                                  rules=dict(RULE,price_max="0.40")))["examples"][1]
        self.assertEqual((refused["decision"]["cause"],refused["decision"]["debit"],
                          refused["target_cost"],refused["fee"]), ("above_limit","0","2.777500","0.027500"))
        pair = illustrate(dict(plan,sizing=dict(mode="percentage",percent="60"),
                               rules=dict(RULE,source_min_usd="5")))["examples"]
        self.assertEqual([(row["leader_gross"],row["target"],row["decision"]["status"]) for row in pair],
                         [("4.50","5.40","skip"),("5.50","6.60","copy")])
        mixed = illustrate(dict(plan,sizing=dict(mode="percentage",percent="50"),
                                 rules=dict(RULE,source_min_usd="5.00",price_max="0.40")))
        self.assertEqual([r["decision"]["cause"] for r in mixed["examples"]], ["source_floor","above_limit"])
        from polysia.api.models import WorkedEntry
        blocked = illustrate(dict(plan,sizing=dict(mode="percentage",percent="50"),
                                   rules=dict(RULE,order_min_usd="3.00")))["examples"][1]
        self.assertEqual(WorkedEntry(**blocked).decision.cause,"order_floor")
        with self.assertRaises(ValueError):
            WorkedEntry(**dict(blocked,decision=dict(blocked["decision"],status="copy",cause=None,
                                                       debit=blocked["debit"])))
        for key in ("outcome_usd", "condition_usd", "run_usd", "account_usd"):
            for limit, status in (("2.50", "skip"), ("2.78", "copy")):
                limited = dict(plan, sizing=dict(mode="percentage",percent="50"),
                               rules=dict(RULE, **{key:limit}))
                row = illustrate(limited)["examples"][1]
                self.assertEqual(row["decision"]["basis"], limited)
                self.assertEqual(row["decision"]["leader_shares"], "11")
                self.assertEqual(row["decision"]["status"], status)
                self.assertEqual(row["decision"]["cause"], key if status=="skip" else None)
        def spans(*windows, **durations):
            return illustrate(dict(plan,rules=dict(RULE,windows=windows,**durations)))["windows"]
        self.assertEqual(spans(window(80,100)), [dict(start="2026-12-15T06:14:00+00:00",
                                                    end="2026-12-15T06:15:00+00:00",seconds="60")])
        self.assertEqual(spans(window(80,100), first_seconds=240), [])
        self.assertEqual(spans(window("80.000001",100))[0]["seconds"],"59.999997")

    def test_exact_bounds_and_fragments(self):
        def target(mode, shares, *, cap="5", minimum="5", cash="50"):
            value = CopySize(mode=mode, **({"percent":"50"} if mode == "percentage" else {}))
            return pricing.entry_target(value.model_dump(exclude_unset=True),D(cap),D(".50"),D(minimum),shares,D(cash))
        for shares in ("9","11"):
            self.assertEqual(target("fixed",shares),(D("9.90"),D("4.999500"),None))
            self.assertEqual(target("minimum",shares),(D(5),D("2.525000"),None))
        self.assertEqual(D("9.91")*D("0.50") + pricing.fee(D("4.955")),D("5.004550"))
        self.assertTrue(target("fixed","9",cash="4.50")[2])
        self.assertEqual(target("minimum","9",minimum="10")[1],D("5.050000"))
        self.assertTrue(target("minimum","9",minimum="10")[2])
        self.assertEqual(target("percentage","9")[0],D("4.50"))
        self.assertTrue(target("percentage","9")[2])
        self.assertEqual(target("percentage","11"),(D("5.50"),D("2.777500"),None))
        self.assertEqual(target("mirror","9",cap="4.545000"),(D(9),D("4.545000"),None))
        self.assertTrue(target("mirror","9",cap="4.544999")[2])
        self.assertEqual(target("mirror","11")[1],D("5.555000"))
        self.assertTrue(target("mirror","11")[2])
        self.assertTrue(target("mirror","9.005")[2])
        for equivalent in ("9","9.0","9.000000"):
            self.assertEqual(str(target("mirror",equivalent)[0]),"9.00")
        for invalid in ("0","100","-5","0.0000001","NaN",""):
            with self.assertRaises(ValueError):
                CopySize(mode="percentage",percent=invalid)
        parts = [dict(id=str(n),shares=q,price="0.40",source_ms=START)
                 for n,q in enumerate(("2.01","4.01","5.00"))]
        signal = action(START,fragments=parts+[parts[0]])
        self.assertEqual(policy.source_terms(signal),policy.source_terms(action(START)))
        self.assertEqual(target("percentage",signal["shares"])[0],D("5.51"))
        self.assertIsNone(policy.entry_issue(dict(RULE,source_min_usd="4.40"),signal,START,START))
        with self.assertRaises(ValueError):
            policy.source_terms(dict(signal,fragments=parts+[dict(parts[0],shares="6")]))

    def test_half_open_source_and_dispatch_with_schedule_uncertainty(self):
        def accepted(offset, windows, delay=0, **changes):
            rules = dict(RULE,clock="execution",windows=windows)
            signal = action(START+offset, clock="execution", **changes)
            return policy.entry_window(rules,signal,START+offset,START+offset+delay)[1] is None
        late = [window(80,100)]
        for t,expected in ((239999,False),(240000,True),(299999,True),(300000,False)):
            self.assertEqual(accepted(t,late),expected)
        self.assertFalse(accepted(239999,late,5))
        self.assertFalse(accepted(299999,late,1))
        self.assertTrue(accepted(59999,[window(0,20)]))
        self.assertFalse(accepted(60000,[window(0,20)]))
        for t,v in ((254999,False),(255000,True),(284999,True),(285000,False)):
            self.assertEqual(accepted(t,[window(85,95)]),v)
        self.assertFalse(accepted(239999,late,market=dict(MARKET,end_ms=END+1)))
        self.assertTrue(accepted(240001,late,market=dict(MARKET,end_ms=END+1)))
        self.assertFalse(accepted(119999,[window(35,40),window(41,50)],4000))
        self.assertTrue(accepted(119999,[window(35,40),window(40,50)],4000))
        self.assertFalse(accepted(240000,late,31000))
        self.assertFalse(accepted(240000,late,source_until_ms=END))
        for change in (dict(start_ms=END),dict(end_ms=START-1),dict(verified=False),dict(status="suspended"),
                       dict(status="closed"),dict(basis="variable"),dict(start_ms=START+10000)):
            self.assertFalse(accepted(240000,late,market=dict(MARKET,**change)))
        for key in ("cycle","revision"):
            self.assertIsNotNone(policy.entry_window(dict(RULE,windows=late),action(),START+240000,START+240000,
                                  schedule=dict(MARKET,**{key:"other"}))[1])
        self.assertTrue(policy.entry_window(dict(RULE,last_seconds=59),action(),START+240000,START+240000)[1])
        self.assertIsNone(policy.entry_window(dict(RULE,last_seconds=60),action(),START+240000,START+240000)[1])
        self.assertIsNone(policy.entry_window(RULE,action(END),END,END)[1])
        self.assertFalse(accepted(300000,[window(0,100)]))
        for invalid in ([],[window(80,80)],[window(5,2)],[window(0,101)]):
            with self.assertRaises(ValueError):
                CopyRules(**RULE,windows=invalid)

    def test_scope_and_two_independent_reference_prices(self):
        rules = dict(RULE,scope="selected",tags=["1"],conditions=[CONDITION],price_min="0.30",
                     price_max="0.60",adverse_cents="2",slippage_cents="1")
        e = action(tags=["1","64"],tags_complete=True)
        def issue(signal,**extra):
            return policy.entry_issue(dict(rules,**extra),signal,e["source_ms"],e["source_ms"])
        self.assertIsNone(issue(e))
        self.assertTrue(issue(e,exclude_tags=["64"]))
        self.assertTrue(issue(dict(e,tags_complete=False),exclude_tags=["64"]))
        self.assertTrue(issue(dict(e,condition="0x"+"2"*64)))
        for price,refusal in (("0.30",False),("0.60",False),("0.2999",True),("0.6001",True)):
            self.assertEqual(bool(issue(dict(e,price=price))),refusal)
        def bound(ref, tick="0.01", side="BUY", **edit):
            return policy.price_bound(dict(rules,**edit),dict(e,side=side),D(ref),D(tick))
        self.assertEqual(bound(".41"),D(".42"))
        self.assertEqual(bound(".40"),D(".41"))
        self.assertEqual(bound(".41","0.05"),D(".40"))
        self.assertEqual(bound(".41",adverse_cents="0"),D(".40"))
        self.assertEqual(bound(".39",side="SELL"),D(".38"))
        self.assertEqual(bound(".39","0.05","SELL"),D(".40"))

    def test_noncanonical_ids_do_not_bypass_exclusions(self):
        for name,value in (("tags","01"),("outcomes","077"),("outcomes",str(2**256))):
            with self.assertRaises(ValueError):
                CopyRules.model_validate(dict(RULE,scope="selected",**{name:[value]}))
        e = action(tags=["1","64"],tags_complete=True)
        for changes in (dict(tags=["1","064"]),dict(tags=["1","1"]),dict(asset="077")):
            self.assertTrue(policy.entry_issue(dict(RULE,exclude_tags=["2"],exclude_outcomes=["78"]),
                                               e|changes,e["received_ms"],e["received_ms"]))

    def test_proportional_cost_cannot_round_a_cap_down(self):
        from fractions import Fraction
        from polysia.pricing import open_cost
        third = open_cost(dict(cost_basis_usd="1.00",acquired_shares="3",shares="1"))
        self.assertEqual(third,Fraction(1,3))
        for residue in (Fraction(0),Fraction(1,10**30)):
            held = [(CONDITION,"77",third),(CONDITION,"77",2*third+residue)]
            issue = policy.capacity_issue(dict(condition_usd="5.00"),CONDITION,"77",D("4"),1,held,spent=D(1))
            self.assertEqual(bool(issue),bool(residue))

    def test_exact_reductions_and_independent_caps(self):
        for history, expected in (([(25,100)],3),([(10,100),(15,90)],3),([(25,50)],6)):
            self.assertEqual(policy.reduction_target(D(12),history,D(1)),expected)
        for history in ([(25,None)],[(10,100),(15,80)],[(25,0)]):
            with self.assertRaises(ValueError):
                policy.reduction_target(D(12),history,D(1))
        for bid,expected in ((".36","stop loss"),(".3601",None),(".48","take profit"),(".4799",None)):
            self.assertEqual(policy.trigger(dict(stop_loss="10",take_profit="20"),D("4.8"),D(12),D(bid)),expected)
        members = dict(a=dict(leader="x"),b=dict(leader="y"))
        self.assertEqual(policy.weighted_budgets("50",members,dict(a="60",b="40")),dict(a=D(30),b=D(20)))
        exposure = [(CONDITION,"77",D("4"))]
        for key in ("outcome_usd","condition_usd","run_usd","account_usd"):
            for value,held in (("5",False),("4.99",True)):
                self.assertEqual(bool(policy.capacity_issue({key:value},CONDITION,"77",D(1),1,exposure,spent=D(4))),held)
        self.assertTrue(policy.capacity_issue(dict(max_markets=1),"else","78",D(1),1,exposure,spent=D(4)))
        self.assertTrue(policy.capacity_issue(dict(max_entries=1),CONDITION,"77",D(1),1,exposure,spent=D(4)))
        self.assertIsNone(policy.capacity_issue(dict(max_markets=1),CONDITION,"78",D(1),1,exposure,spent=D(4)))
