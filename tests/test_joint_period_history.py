"""Compatibility and deficient-record checks requiring only the frozen saved account."""

import unittest
from copy import deepcopy
from decimal import Decimal

from polysia import joint_period, joint_shadow


DAY = 1785628800000  # 2026-08-02 00:00 UTC


def saved_account():
    members = {key:dict(name=key,budget_usd="10") for key in ("first","second")}
    request = dict(revisions={k:1 for k in members}, start_ms=DAY, starting_cash_usd="5.00")
    config = dict(mode="joint_shadow_forward", members=members)
    config["snapshot_sha256"] = joint_shadow.snapshot_digest(request,config)
    event = dict(id="observed",side="BUY",asset="held",received_ms=DAY+1)
    reservation = dict(id="original",asset="held",side="BUY",size="4")
    state = joint_shadow.initial_state(DAY, "5.00", members)
    state.update(observations=[event], disputes={"held":{"reason":"challenged"}}, cash_usd="2.98",fees_usd="0.02")
    state["members"]["first"].update(available_usd="7.98", fees_usd=".02",lots={"held":{
        "shares":"4", "cost_basis_usd":"2.02", "settlement_disputed":True}})
    state["journal"] = [
        dict(kind="approved",member="first",source_id="observed",received_ms=DAY+1,event_index=0),
        dict(kind="matched",member="first",source_id="observed",received_ms=DAY+1,reserve_usd="2.02",
             cash_before_usd="5",cash_after_usd="2.98",gross_usd="2",fee_usd=".02",order=reservation,
             result={"fills":[{"price":".5","size":"4"}]}),
        dict(kind="settlement_disputed",asset="held",restricted_return_usd="0",received_ms=DAY+2),
    ]
    return request, config, state


class SharedHistory(unittest.TestCase):
    def period(self, source):
        return joint_period.period_report("account", *source, "2026-08-02","2026-08-02", DAY+200)["period"]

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

    def test_event_reference_does_not_certify_an_unknown_legacy_posting(self):
        source = saved_account()
        row = dict(kind="missing or stale follower book timing",received_ms=DAY+3,member="second",event_index=0,source_id="observed")
        source[2]["journal"].append(row)
        self.assertEqual(self.period(source)["status"],"reconciled")
        row["kind"] = "previously undocumented balance correction"
        result = self.period(source)
        self.assertEqual(result["status"],"incomplete")
        self.assertIsNone(result["closing"])
        self.assertIn("Unsupported financial journal entry",result["limitations"][-1])
