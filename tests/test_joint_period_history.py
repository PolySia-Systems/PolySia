"""Shared journal projection and deficient-record checks for a frozen account."""

import json
import unittest
from uuid import uuid4
from copy import deepcopy
from decimal import Decimal

from polysia import joint_period, joint_shadow


DAY = 1785628800000  # 2026-08-02 00:00 UTC


def saved_account():
    members = {key:dict(name=key,budget_usd="10",revision=1,leader="0x"+"1"*40) for key in ("first","second")}
    request = dict(revisions={k:1 for k in members}, start_ms=DAY, starting_cash_usd="5.00")
    config = dict(mode="joint_shadow_forward", source="public", evidence_model=joint_shadow.DEPTH_EVIDENCE, members=members)
    config["snapshot_sha256"] = joint_shadow.snapshot_digest(request,config)
    event = dict(id="observed",leader=members["first"]["leader"],side="BUY",asset="held",received_ms=DAY+1)
    reservation = dict(id="original",asset="held",side="BUY",size="4")
    state = joint_shadow.initial_state(DAY, "5.00", members)
    state.update(observations=[event], disputes={"held":{"reason":"challenged"}}, cash_usd="2.98",fees_usd="0.02")
    state["members"]["first"].update(available_usd="7.98", fees_usd=".02",lots={"held":{
        "shares":"4", "acquired_shares":"4", "cost_basis_usd":"2.02", "settlement_disputed":True}})
    state["journal"] = [
        dict(kind="approved",member="first",source_id="observed",received_ms=DAY+1,event_index=0,
             booked_ms=DAY+1,financial_effect="reserve",intent_id="original",asset="held",side="BUY",
             size="4",reserve_usd="2.02"),
        dict(kind="matched",member="first",source_id="observed",received_ms=DAY+1,reserve_usd="2.02",
             financial_effect="match",booked_ms=DAY+1,
             cash_before_usd="5",cash_after_usd="2.98",gross_usd="2",fee_usd=".02",order=reservation,
             result={"fills":[{"price":".5","size":"4"}]}),
        dict(kind="settlement_disputed",asset="held",member=None,restricted_return_usd="0",
             received_ms=DAY+2,booked_ms=DAY+2,financial_effect="dispute"),
    ]
    return request, config, state


def replay_account(*actions, **rules):
    from tests.test_joint_forward import A, B, trade
    from tests.test_strategy_policy import RULE
    run = uuid4()
    members = {wallet:dict(name=wallet, leader=wallet, revision=1, budget_usd="100", entry_usd="10",
                           policy="exit_on_later_sale", sizing=dict(mode="mirror"), rules=dict(RULE, **rules))
               for wallet in (A, B)}
    request = dict(revisions={k:1 for k in members}, start_ms=DAY, starting_cash_usd="100", events=[])
    config = dict(mode="joint_shadow_replay", source="replay", sale_notices_allowed=False, members=members)
    state = joint_shadow.initial_state(DAY, "100", members)
    state["remaining_bids"] = {}
    for i, (side, quantity, price) in enumerate(actions):
        when = DAY + 100*(i+1)
        event = trade(i+1, side, A, when, quantity)
        event.update(shares=quantity, price=price)
        event["book"]["ask" if side == "BUY" else "bid"] = price
        request["events"].append(event)
        state["clock_ms"] = when
        kind = joint_shadow._claim(run, config, state, A, event, event["book"], request)
        joint_shadow.record_decision(state, kind, event, i, A, when)
        if kind == "approved":
            # Round-trip durable evidence before consuming a controlled top-of-book fill.
            state = json.loads(json.dumps(state))
            joint_shadow._post(state, dict(fills=[dict(size=quantity, price=price)]))
    config["snapshot_sha256"] = joint_shadow.snapshot_digest(request, config)
    return request, config, state


class SharedHistory(unittest.TestCase):
    def period(self, source):
        return joint_period.period_report("account", *source, "2026-08-02","2026-08-02", DAY+200)["period"]

    def test_reopening_uses_new_basis_and_preserves_cumulative_spend(self):
        from tests.test_joint_forward import A
        source = replay_account(("BUY","12","0.50"), ("SELL","12","0.49"), ("BUY","6","0.50"),
                                ("BUY","2","0.50"), repeat=True, run_usd="10.00")
        result = self.period(source)
        self.assertEqual(result["status"], "reconciled", result["limitations"])
        closing = result["closing"]
        self.assertEqual(Decimal(closing["cash_usd"]), Decimal("96.731200"))
        self.assertEqual(Decimal(closing["buy_gross_usd"]), 9)
        self.assertEqual(Decimal(closing["fees_usd"]), Decimal(".1488"))
        asset = closing["members"][A]["assets"]["11"]
        self.assertEqual((Decimal(asset["purchase_cost_usd"]), Decimal(asset["open_units"])),
                         (Decimal("3.03"), 6))
        self.assertIn("run money limit", result["decisions"][-1]["kind"])
        source[2]["members"][A]["lots"]["11"]["acquired_shares"] = "18"
        self.assertEqual(self.period(source)["status"], "incomplete")

    def test_protective_order_requires_its_trigger_position_and_execution_quote(self):
        from tests.test_joint_forward import A
        source = replay_account(("BUY","12","0.50"), ("TICK","12","0.44"),
                                stop_loss="10", sell_floor="0.35")
        result = self.period(source)
        self.assertEqual(result["status"], "reconciled", result["limitations"])
        self.assertEqual(Decimal(result["closing"]["cash_usd"]), Decimal("99.167200"))
        self.assertEqual([d["kind"] for d in result["decisions"]], ["approved","matched"]*2)
        for fault in ("side", "source", "missing", "bid", "shares", "reason", "floor", "basis", "limit",
                      "quote", "time", "outcome", "threshold", "trigger_time", "depth", "entry_time"):
            with self.subTest(fault=fault):
                request, cfg, state = deepcopy(source)
                approval, receipt = state["journal"][-2:]
                trigger = approval["protection"]
                if fault == "side":
                    approval["side"] = "BUY"
                elif fault == "source":
                    trigger["source_id"] = "other"
                elif fault == "missing":
                    del approval["protection"]
                elif fault == "basis":
                    del state["members"][A]["lots"]["11"]["cost_basis_usd"]
                elif fault == "quote":
                    receipt["order"]["book"]["bid"] = "0.45"
                elif fault == "limit":
                    receipt["order"]["limit"] = "0.43"
                elif fault == "time":
                    receipt["received_ms"] += 1
                elif fault == "outcome":
                    receipt["outcome_index"] = 1
                elif fault == "depth":
                    receipt["bid_after"] = "1"
                elif fault == "entry_time":
                    state["members"][A]["lots"]["11"]["source_entry_ms"] += 1
                elif fault == "threshold":
                    cfg["members"][A]["rules"]["stop_loss"] = "20"
                    cfg["snapshot_sha256"] = joint_shadow.snapshot_digest(request, cfg)
                elif fault == "trigger_time":
                    trigger["triggered_ms"] += 1
                else:
                    trigger[fault] = "take profit" if fault == "reason" else "0.42"
                self.assertEqual(self.period((request, cfg, state))["status"], "incomplete")

    def test_protective_remainder_keeps_original_trigger_and_floor(self):
        source = replay_account(("BUY","12","0.50"), ("TICK","2","0.44"),
                                ("TICK","10","0.43"), ("TICK","10","0.49"),
                                stop_loss="10", sell_floor="0.35")
        result = self.period(source)
        self.assertEqual(result["status"], "reconciled", result["limitations"])
        self.assertEqual([d["source_id"] for d in result["decisions"] if d["kind"]=="matched"],
                         ["trade-1", "trade-2", "trade-4"])
        source[2]["journal"][-2]["protection"]["source_id"] = "trade-4"
        self.assertEqual(self.period(source)["status"], "incomplete")

    def test_link_must_follow_the_member_and_original_receipt(self):
        for changes in ({"event_index":-1}, {"received_ms":DAY+2}, {"source_id":"different"}):
            source = saved_account()
            source[2]["journal"][0].update(changes)
            self.assertEqual(self.period(source)["status"], "incomplete")
        source = saved_account()
        source[2]["observations"][0]["leader"] = "0x"+"2"*40
        self.assertEqual(self.period(source)["status"], "incomplete")

    def test_fill_total_must_fit_the_approved_quantity(self):
        for approved, sizes, status in (
            ("1", ("4",), "incomplete"),
            ("3", ("2", "2"), "incomplete"),
            ("4", ("2", "2"), "reconciled"),
            ("5", ("2", "2"), "reconciled"),
        ):
            with self.subTest(approved=approved, fills=sizes):
                source = saved_account()
                approval, match, _ = source[2]["journal"]
                approval["size"] = match["order"]["size"] = approved
                match["result"]["fills"] = [{"price": ".5", "size": size} for size in sizes]
                result = self.period(source)
                self.assertEqual(result["status"], status, result["limitations"])
                if status == "incomplete":
                    self.assertIsNone(result["closing"])
                    self.assertIn("Filled quantity exceeds approved quantity", result["limitations"][-1])
                else:
                    self.assertEqual(result["closing"]["members"]["first"]["assets"]["held"]["open_units"], "4")

    def test_uninvolved_member_keeps_own_budget_and_zero_exposure_on_account_hold(self):
        source = saved_account()
        good = self.period(source)
        self.assertEqual(good["status"],"reconciled",good["limitations"])
        self.assertEqual(Decimal(good["closing"]["spendable_usd"]),0)
        self.assertEqual(Decimal(good["closing"]["cash_usd"]),Decimal("2.98"))
        untouched = good["closing"]["members"]["second"]
        self.assertEqual(Decimal(untouched["available_usd"]),10)
        self.assertEqual(Decimal(untouched["fees_usd"]),0)
        self.assertEqual(untouched["assets"],{})
        self.assertEqual(untouched["commitments"],{})
        first = good["closing"]["members"]["first"]
        self.assertEqual(Decimal(first["available_usd"]),Decimal("7.98"))
        self.assertEqual(first["assets"]["held"]["settlement"],"disputed")
        self.assertEqual(Decimal(first["assets"]["held"]["open_units"]),4)
        self.assertEqual(Decimal(good["activity"]["members"]["second"]["fees_usd"]),0)
        for field in ("available_usd","fees_usd"):
            broken = deepcopy(source)
            broken[2]["members"]["second"][field] = "11"
            self.assertIsNone(self.period(broken)["closing"])

    def test_event_reference_does_not_certify_an_unknown_financial_effect(self):
        source = saved_account()
        row = dict(kind="missing or stale follower book timing",received_ms=DAY+1,member="second",event_index=0,source_id="observed",
                   booked_ms=DAY+3,financial_effect="none")
        source[2]["journal"].append(row)
        self.assertEqual(self.period(source)["status"],"reconciled")
        row.update(kind="provider balance correction", financial_effect="credit")
        result = self.period(source)
        self.assertEqual(result["status"],"incomplete")
        self.assertIsNone(result["closing"])
        self.assertIn("Unsupported financial journal entry",result["limitations"][-1])

    def test_exact_fractional_receivable_and_return(self):
        request, config, state = saved_account()
        member = state["members"]["first"]
        order = state["journal"][1]["order"]
        order["size"] = "0.01"
        state["journal"][0].update(size="0.01", reserve_usd="2.02")
        state["journal"][1].update(gross_usd="0.005", fee_usd="0.00005", cash_after_usd="4.99495",
                                   result={"fills":[{"price":"0.5","size":"0.01"}]})
        state["journal"].pop()  # No dispute in this history.
        state["disputes"] = {}
        event = dict(id="outcome", asset="held", side="RESOLVE", payout="0.000001", received_ms=DAY+2)
        state["observations"].append(event)
        state["journal"].append(dict(kind="modeled resolution", source_id="outcome", member=None, event_index=1,
                                     received_ms=DAY+2, booked_ms=DAY+2, financial_effect="resolve"))
        state.update(cash_usd="4.99495", fees_usd="0.00005", terminal={"held":{"payout":"0.000001"}})
        lot = dict(shares="0", acquired_shares="0.01", cost_basis_usd="0.00505", receivable_usd="1E-8",
                   settlement_shares="0.01", payout=event["payout"])
        member.update(available_usd="9.99495", fees_usd="0.00005", lots={"held":lot})
        source = request, config, state
        first = self.period(source)
        self.assertEqual(first["status"],"reconciled",first["limitations"])
        self.assertEqual(first["closing"]["receivable_usd"],"0.00000001")
        state["journal"].append(dict(kind="capital_return", member="first", asset="held", returned_usd="1E-8",
                                     received_ms=DAY+3, booked_ms=DAY+3, financial_effect="return"))
        state["cash_usd"] = "4.99495001"
        member["available_usd"] = "9.99495001"
        lot.update(receivable_usd="0", returned_ms=DAY+3)
        last = self.period(source)
        self.assertEqual(last["status"],"reconciled",last["limitations"])
        allocation = last["closing"]["members"]["first"]
        for facts in [last["closing"], allocation, allocation["assets"]["held"],
                      last["activity"], last["activity"]["members"]["first"]]:
            self.assertEqual(facts["returned_usd"],"0.00000001")
        self.assertEqual(last["decisions"][-1]["evidence"]["returned_usd"],"1E-8")

    def test_saved_account_members_must_match_the_frozen_revisions(self):
        for changed in ("extra_state", "extra_revision", "different_revision"):
            with self.subTest(changed=changed):
                source = saved_account()
                request, config, state = source
                if changed == "extra_state":
                    state["members"]["extra"] = state["members"]["second"]
                elif changed == "extra_revision":
                    request["revisions"]["extra"] = 1
                else:
                    config["members"]["second"]["revision"] = 2
                config["snapshot_sha256"] = joint_shadow.snapshot_digest(request,config)
                period = self.period(source)
                self.assertEqual(period["status"],"incomplete")
                self.assertIsNone(period["closing"])
                self.assertIn("frozen revisions",period["limitations"][-1])
