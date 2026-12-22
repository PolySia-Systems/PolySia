"""Synthetic, explicitly supplied Predictions research. No network or engine."""
from copy import deepcopy
from fractions import Fraction
import json
from pathlib import Path
from unittest import TestCase

from polysia.discovery_measures import Study, project


USD = 1_000_000
START = 1767225600000
SUBJECT = f"0x{27:040x}"


def condition(i):
    return f"0x{i:064x}"


def example(address=SUBJECT):
    basis = dict(start_ms=START, end_ms=START + 86400000, terms="fixed-100", capital=100*USD,
                 currency="USD", fees="net")

    def fill(i, asset, side, principal):
        return dict(id=f"leg-{i}", asset=asset, side=side, at_ms=START + 1000*i, order=i,
                    quantity=50*USD, principal=principal*USD, fee=0, rebate=0,
                    transfers=[principal*USD*(-1 if side == "BUY" else 1)])

    market = dict(condition=condition(1), outcomes=["1", "2"], opening=[0, 0], closing=[0, 0],
                  complete=True, fills=[fill(1, "1", "BUY", 30), fill(2, "2", "BUY", 30),
                                        fill(3, "1", "SELL", 35), fill(4, "2", "SELL", 35)])
    opportunities = [dict(condition=condition(i), decision=f"d{i}", first_ms=START+i, order=i)
                     for i in [1, 2]]

    def account(identity, values):
        return dict(id=identity, address=address, basis=basis.copy(), full_opening=True, recent_opening=True,
                    entries=[dict(decision=f"d{i}", condition=condition(i), net=v*USD,
                                  execution=0, missed=USD if v == 0 else 0)
                             for i, v in enumerate(values, 1)])

    pair = dict(opportunities=opportunities, reference=account("leader", [9, 1]),
                follower=account("copy", [9, 0]), error_bound=2)
    subjects = [dict(address=address if i == 0 else f"0x{100+i:040x}", markets=[],
                     peer=dict(events=[dict(event="a", excess=30000), dict(event="b", excess=20000)],
                               lower=lower), comparison=None)
                for i, lower in enumerate([10000, 0, 5000, 10000, 15000])]
    subjects[0].update(markets=[market], comparison=pair)
    return dict(method="predictions-replay.v1", context="sport", basis=basis,
                known_ms=basis["end_ms"], subjects=subjects)


def results(raw):
    return project(Study.model_validate_json(json.dumps(raw)), START + 86400000, {SUBJECT})[SUBJECT]


def value(rate):
    return Fraction(int(rate["numerator"]), int(rate["denominator"])) if rate else None


class DiscoveryMeasuresTests(TestCase):
    def test_browser_example_uses_the_same_projection(self):
        fixture = Path(__file__).with_name("study.json")
        address = "0x" + "1"*10 + "b" + "1"*29
        raw = example(address)
        study = Study.model_validate_json(json.dumps(raw))
        self.assertEqual(project(study, raw["known_ms"], {address})[address], json.loads(fixture.read_text()))

    def test_local_damage_is_scoped_but_shared_clocks_are_binding(self):
        raw = example()
        other = raw["subjects"][1]
        subject = raw["subjects"][0]
        expected = results(raw)
        other["markets"] = deepcopy(subject["markets"])
        other["markets"][0]["condition"] = condition(1)[:-1]
        intact = results(raw)
        for key in ["priority", "inventory", "full", "recent"]:
            self.assertEqual(intact[key], expected[key])
        subject["markets"] = other["markets"]
        damaged = results(raw)
        self.assertIsNone(damaged["inventory"])
        self.assertEqual(damaged["full"], expected["full"])
        self.assertEqual(damaged["priority"], expected["priority"])
        subject["comparison"]["reference"]["basis"]["currency"] = "USDC"
        gap = results(raw)["recent"]
        self.assertEqual(gap["follower"], "9000000")
        self.assertIsNone(gap["rate"])
        raw["known_ms"] += 1
        self.assertFalse(project(Study.model_validate_json(json.dumps(raw)), START+86400000, {SUBJECT}))

    def test_priority_freezes_true_ties_before_filter_and_identity(self):
        raw = example()
        peers = raw["subjects"]
        self.assertEqual(value(results(raw)["priority"]["score"]), Fraction(125, 2))
        peers.reverse()
        both = project(Study.model_validate_json(json.dumps(raw)), raw["known_ms"],
                       {SUBJECT, peers[1]["address"]})
        self.assertEqual([value(r["priority"]["score"]) for r in both.values()], [62.5, 62.5])
        for p in peers:
            p["peer"]["lower"] = 0
        self.assertEqual(value(results(raw)["priority"]["score"]), 50)
        peers[-1]["peer"]["events"][1]["excess"] = 0
        self.assertEqual(value(results(raw)["priority"]["score"]), 0)
        del peers[:-1]
        self.assertIsNone(results(raw)["priority"])
        self.assertFalse(project(Study.model_validate_json(json.dumps(raw)), raw["known_ms"]-1, {SUBJECT}))

    def test_gaps_preserve_cash_without_dividing_by_noise(self):
        raw = example()
        pair = raw["subjects"][0]["comparison"]
        ref, copy = pair["reference"], pair["follower"]
        for c, expected in [(9, 10), (8, 20), (12, -20), (-2, 120)]:
            copy["entries"][0]["net"] = c*USD
            row = results(raw)
            self.assertEqual(row["full"], row["recent"])
            self.assertEqual(value(row["recent"]["rate"]), expected)
            self.assertEqual((row["full"]["execution"], row["full"]["missed"]), ("0", str(USD)))
        for amount, bound in [(0, 1), (-1, 2), (1, 0), (2, 2), (100, None)]:
            ref["entries"][0]["net"] = amount-USD
            pair["error_bound"] = bound
            reading = results(raw)["full"]
            self.assertEqual(reading["difference"], str(amount + 2*USD))
            self.assertIsNone(reading["rate"])
        ref["basis"]["capital"] += 1
        reading = results(raw)["full"]
        self.assertEqual((reading["reference"], reading["follower"]), ("100", "-2000000"))
        self.assertIsNone(reading["difference"])
        ref["basis"]["capital"] -= 1
        ref["id"] = copy["id"]
        self.assertIsNone(results(raw)["full"]["difference"])
        ref["id"] = "leader"
        ref["entries"][0]["net"] = USD
        x, y = ref["entries"]
        x["condition"], y["condition"] = y["condition"], x["condition"]
        self.assertEqual(results(raw)["full"]["paired"], 0)
        self.assertEqual(results(raw)["full"]["follower"], "-2000000")
        self.assertIsNone(results(raw)["full"]["difference"])

    def test_recent_excludes_old_rebuy_without_restarting_cash(self):
        raw = example()
        pair = raw["subjects"][0]["comparison"]
        for i in range(3, 23):
            market = condition(i if i <= 21 else 1)
            pair["opportunities"].append(dict(decision=str(i), condition=market, first_ms=START+i, order=i))
            for key in ["reference", "follower"]:
                pair[key]["entries"].append(dict(decision=str(i), condition=market,
                                                net=USD if i == 22 else 0, execution=0, missed=0))
            if i == 8:
                row = results(raw)
                self.assertEqual(row["recent"], row["full"])
        row = results(raw)
        self.assertEqual(row["full"]["reference"], "11000000")
        self.assertEqual(value(row["recent"]["rate"]), 100)
        self.assertEqual(row["recent"]["total"], 20)
        entries = pair["reference"]["entries"]
        for change in (dict(condition=condition(1)[:-1]), dict(net="bad"), dict(extra=1)):
            original = entries[0]
            entries[0] = dict(original, **change)
            partial = results(raw)
            self.assertEqual(partial["recent"], row["recent"])
            self.assertEqual(partial["full"]["paired"], 20)
            self.assertIsNone(partial["full"]["rate"])
            self.assertEqual(partial["full"]["follower"], row["full"]["follower"])
            entries[0] = original
        entries.append(dict(entries[1], condition=condition(2)[:-1]))
        self.assertEqual(results(raw)["recent"]["paired"], 19)
        self.assertIsNone(results(raw)["recent"]["rate"])
        entries[-1] = dict(entries[1], decision="unknown", net=None)
        self.assertIsNone(results(raw)["recent"]["rate"])
        entries.pop()
        entries.append(dict(entries[0], net=0))
        duplicate = results(raw)
        self.assertEqual(duplicate["recent"], row["recent"])
        self.assertEqual(duplicate["full"]["status"], "coverage")
        entries[-1] = dict(entries[1], net=0)
        self.assertIsNone(results(raw)["recent"]["rate"])
        entries.pop()
        entries.pop()
        row = results(raw)
        self.assertEqual(row["recent"]["reference"], "1000000")
        self.assertIsNone(row["full"]["rate"])
        self.assertEqual(row["full"]["paired"], 20)
        pair["reference"]["recent_opening"] = False
        self.assertEqual(results(raw)["recent"]["status"], "opening")
        self.assertIsNone(results(raw)["recent"]["difference"])

    def test_canonical_complementary_tokens_are_required(self):
        for other in ["01", "1", str(2**256)]:
            raw = example()
            market = raw["subjects"][0]["markets"][0]
            market["outcomes"][1] = other
            for fill in market["fills"]:
                if fill["asset"] == "2":
                    fill["asset"] = other
            row = results(raw)
            self.assertIsNone(row["inventory"]["efficiency"])
            self.assertIsNone(row["inventory"]["exposure"])
            self.assertEqual(value(row["full"]["rate"]), 10)

    def test_exact_cash_is_independent_of_inventory_evidence(self):
        raw = example()
        fills = raw["subjects"][0]["markets"][0]["fills"]
        positive = results(raw)["inventory"]
        self.assertEqual(value(positive["efficiency"]), Fraction(100, 13))
        self.assertEqual((positive["net"], positive["turnover"]), ("10000000", "130000000"))
        buy = fills[0]
        buy.update(principal=1170000, fee=29835, transfers=[-1170000, -29835])
        split = results(raw)["inventory"]
        buy["transfers"] = [-1199835]
        self.assertEqual(results(raw)["inventory"], split)
        self.assertEqual(split["net"], "38800165")
        for extra in [1, -29835]:
            buy["transfers"] = [-1199835 + extra]
            row = results(raw)["inventory"]
            self.assertIsNone(row["efficiency"])
            self.assertEqual(value(row["exposure"]), 100)
        buy.update(rebate=29835, transfers=[-1170000])
        self.assertEqual(results(raw)["inventory"]["net"], "38830000")
        for mutation in [dict(id="leg-2"), dict(side="SELL"), dict(at_ms=START+3000)]:
            fills[0] = dict(buy, **mutation)
            row = results(raw)["inventory"]
            self.assertIsNone(row["efficiency"])
            self.assertIsNone(row["exposure"])
        fills[0] = buy
        for fill in fills:
            fill.update(principal=0, fee=0, rebate=0, transfers=[0])
        self.assertIsNone(results(raw)["inventory"]["efficiency"])

    def test_overlap_needs_positive_time_and_covered_inventory(self):
        raw = example()
        markets = raw["subjects"][0]["markets"]
        for i in [2, 3]:
            m = deepcopy(markets[0])
            m.update(condition=condition(i), outcomes=[str(i*2), str(i*2+1)])
            for j, fill in enumerate(m["fills"]):
                fill.update(id=f"{i}-{j}", asset=m["outcomes"][j%2])
            markets.append(m)
        markets[1]["fills"][2]["at_ms"] -= 1000
        markets[2]["opening"] = None
        row = results(raw)["inventory"]
        self.assertEqual((row["overlapping"], row["classified"], row["total"]), (1, 2, 3))
        self.assertEqual(row["duration_ms"], 1000)
        self.assertEqual(value(row["exposure"]), 50)
        self.assertEqual(value(row["minimum"]), Fraction(100, 3))
        self.assertEqual(value(row["maximum"]), Fraction(200, 3))
        self.assertIsNone(row["efficiency"])
        markets[1]["fills"][1:3] = reversed(markets[1]["fills"][1:3])
        self.assertEqual(results(raw)["inventory"]["classified"], 1)
