"""Render the complete inactive strategy before and after saving."""

import json
from hashlib import sha256

from polysia import pricing
from polysia.foundation import instance_stamp
from polysia.shadow_capacity import sale_capacity
from polysia.strategy_policy import EXIT_ON_LATER_SALE, HOLD_TO_RESOLUTION


EXIT_RULES = {
    HOLD_TO_RESOLUTION: "Hold eligible positions through resolution.",
    EXIT_ON_LATER_SALE: (
        "On a strictly later, fresh sale by this trader in the same outcome, request an exit "
        "of the remaining copied shares. Partial fills leave the rest exposed. "
        "Tied timestamps, missing evidence or an ineligible price cannot trigger a fill."
    ),
}


RULE_VERSION = "predictions-shadow-v1"


def rules(policy):
    return dict(
        rule=RULE_VERSION, unit="simulated USD", allocation="independent",
        policy=policy,
        fee_rate=str(pricing.FEE_RATE), fee_increment=str(pricing.MICRO),
        share_increment=str(pricing.CENT), max_delay_ms=pricing.MAX_DELAY_MS,
        adverse_deviation="0", max_intents=pricing.MAX_INTENTS,
        sale_limits=sale_capacity() if policy == EXIT_ON_LATER_SALE else None,
    )


def terms(draft):
    sizing = draft.get("sizing")
    extension = {"sizing": sizing, "sizing_version": 1} if sizing else {}
    if draft.get("rules"):
        extension["rules"] = draft["rules"]
    return dict(extension, **rules(draft["policy"]), name=draft["name"], address=draft["address"],
                budget_usd=draft["budget_usd"], entry_usd=draft["entry_usd"])


def _digest(facts):
    return sha256(json.dumps(facts, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def terms_id(draft):
    return _digest(terms(draft))


def review_stamp(instance, action, draft, digest):
    return instance_stamp(instance, action, draft["id"], [draft["revision"], digest])


def save_reference(review):
    return sha256(("draft-save-v1:" + review).encode("ascii")).hexdigest()


def example_decision(plan, row, buy, price, price_issue):
    """First opportunity for this buy in a fresh modeled account. No market lookup."""
    from decimal import Decimal as D
    from polysia import strategy_policy as policy
    rules = plan.get("rules",{})
    when,condition = buy["source_ms"],buy["condition"]
    levels = {}
    if not row["skip"] and not price_issue:
        # This illustration always has a finite decimal per-share basis.
        for name,level in policy.trigger_levels(rules,D(row["target_cost"]),D(row["target"])).items():
            value = D(level.numerator)/level.denominator
            if value!=level:
                raise ValueError("An exact illustration requires a finite per-share basis")
            levels[name] = format(value,"f")
    def answer(status,reason,debit,cause=None):
        return dict(basis=plan,leader_shares=buy["shares"],status=status,cause=cause,
                    reason=reason,debit=debit,source_ms=when,dispatch_ms=when,
                    stop_bid=levels.get("stop_loss"),profit_bid=levels.get("take_profit"))
    def skip(reason,cause="rule"):
        return answer("skip",reason,"0",cause)

    # A decisive price or size cannot be repaired by an unknown tag or clock.
    entry_issue = policy.entry_issue({key:rules[key] for key in ("price_min","price_max","source_min_usd")
                                      if key in rules},buy,when,when)
    if entry_issue:
        if entry_issue=="leader price outside inclusive entry band":
            if price > D(rules.get("price_max","1")):
                return skip(f"Trader price {price} exceeds {rules['price_max']} USD/share","above_limit")
            return skip(f"Trader price {price} below {rules['price_min']} USD/share","below_limit")
        if entry_issue == "leader principal below source minimum":
            return skip(entry_issue,"source_floor")
        return skip(entry_issue)
    if price_issue:
        return skip(price_issue)
    if row["skip"]:
        cause = {"rounded size below market minimum": "below_minimum",
                 "target exceeds all-in entry ceiling": "entry_cap"}.get(row["skip"],"rule")
        return skip(row["skip"],cause)
    # The illustrative clock is verified, the example has no provider market mapping.
    scope = {"tags","conditions","outcomes","exclude_tags","exclude_conditions","exclude_outcomes"}
    missing = "No verified market or tag mapping for this example" if scope.intersection(rules) else None
    decision = policy.entry_issue({k:v for k,v in rules.items() if k not in scope},buy,when,when)
    if decision=="source clock unavailable for this rule":
        missing = "No verified execution time for this recorded buy"
    elif decision:
        return skip(decision)
    debit = D(row["target_cost"])
    issue, field = policy.capacity_blocker(rules,condition,"1",debit,0,[],spent=D(0))
    if issue:
        return skip(issue,"order_floor" if field == "order_min_usd" else field or "rule")
    issue = policy.protection_issue(rules,debit,D(row["target"]),D("0.01"))
    if issue:
        return skip(issue)
    if missing:
        return answer("unknown",missing,None)
    return answer("copy","First eligible buy in an empty account",row["debit"])


def illustrate(plan):
    """Use the same modeled book and decision for both illustrative buys."""
    from datetime import UTC, datetime, timedelta
    from decimal import Decimal as D
    from polysia.strategy_policy import intervals
    start = datetime(2026, 12, 15, 6, 10, tzinfo=UTC)
    start_ms = int(start.timestamp())*1000
    price, minimum = D("0.50"), D("5")
    shares = "11"
    when = start_ms+240000
    condition = "0x"+"01"*32
    evidence = dict(condition=condition,cycle="illustration",revision="fixed-1",
                    start_ms=start_ms,end_ms=start_ms+300000,known_ms=start_ms,
                    basis="fixed",status="open",verified=True)
    buy = dict(side="BUY",condition=condition,asset="1",outcome_index=0,price=str(price),
               shares=shares,source_ms=when,received_ms=when,complete=True,
               clock="recorded",market=evidence)
    book = dict(bid="0.49",ask=str(price),tick="0.01",minimum=str(minimum),
                ask_size="1000000",bid_size="1000000",source_ms=when,received_ms=when)
    limit, issue = pricing.executable_price(buy,book,one_sided=True,rules=plan.get("rules"))
    # An excluded quote can still illustrate size, never an executable debit.
    basis = price if issue else limit
    rows = []
    for amount in ("9",shares):
        target, debit, reason = pricing.entry_target(
            plan["sizing"], D(plan["entry_usd"]), basis, minimum, amount, D(plan["budget_usd"]))
        row = dict(leader_shares=amount, leader_gross=str(D(amount) * price),
                         target=format(target, "f"), fee=format(pricing.fee(target * basis), "f"),
                         target_cost=format(debit,"f"), debit="0" if reason else format(debit,"f"), skip=reason)
        row["decision"] = example_decision(plan,row,dict(buy,shares=amount),price,issue)
        rows.append(row)

    def label(offset):
        return (start + timedelta(microseconds=int(offset*10))).isoformat()

    spans = [dict(start=label(left), end=label(right), seconds=format((right-left)/100000, "f"))
             for left, right in intervals(plan.get("rules", {}), 300000)]
    return dict(plan=plan, price=str(price), limit=str(limit) if limit is not None else None, minimum=str(minimum), examples=tuple(rows), windows=spans)


def with_preview(draft):
    facts = terms(draft)
    policy = facts["policy"]
    sizing = draft.get("sizing") or {"mode":"fixed"}
    size_rule = {
        "fixed": "Use a fixed all-in allowance even when it exceeds the leader's spend.",
        "minimum": "Target the market minimum.",
        "percentage": f"Target {sizing.get('percent')}% of verified leader shares, rounded down.",
        "mirror": "Target exactly the leader's shares. Actual fills may differ.",
    }[sizing["mode"]]
    options = draft.get("rules",{})
    frequency = "eligible" if options.get("repeat") else "first eligible"
    adverse = options.get("adverse_cents","0")
    slip = options.get("slippage_cents","0")
    delay = options.get("age_seconds",facts["max_delay_ms"] // 1000)
    exit_rule = ("Request the verified fraction sold." if options.get("fraction_sold") else EXIT_RULES[policy])
    capacity = ""
    if policy == EXIT_ON_LATER_SALE:
        limits = facts["sale_limits"]
        minutes = limits["window_ms"] // 60_000
        capacity = (
            f"A new independent run supports {limits['entry_intents']} entry approvals and "
            f"{limits['sales_per_outcome_per_window']} sale approvals per holding per {minutes} minutes. "
            f"Ordinary capture allows {limits['observations_per_window']} receipts per {minutes} minutes "
            f"and {limits['ordinary_receipt_bytes'] // 1048576} MiB in total. The first omitted ordinary "
            "receipt closes entries for this run. Exits and settlement continue. "
        )
    return dict(
        draft,
        terms_id=_digest(facts),
        preview=(
            f"{draft['name']} follows {draft['address']} in Predictions. "
            f"{size_rule} Plan up to ${draft['entry_usd']} per {frequency} buy in each outcome, "
            f"within a total simulated budget of ${draft['budget_usd']} including costs. "
            f"Model a {pricing.FEE_RATE * 100:g}% fee on gross value, rounded up to {facts['fee_increment']} USD. "
            f"Allow {adverse} cents per share against the trader and {slip} cents from the executable quote. "
            f"Maximum delay {delay} seconds. Skip entries outside the remaining budget or market minimum. "
            f"{exit_rule} {capacity}The entire allocated stake is at risk. "
            "No account is attached to this draft. Saving it cannot start or change a simulation."
        ),
    )
