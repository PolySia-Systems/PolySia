"""Reviewed Predictions rules shared by simulation and final admission."""

from decimal import Decimal as D
from fractions import Fraction
import re

from polysia.public_identity import condition_key, same_condition, token_id


HOLD_TO_RESOLUTION = "hold_to_resolution"
EXIT_ON_LATER_SALE = "exit_on_later_sale"
EXIT_POLICIES = (HOLD_TO_RESOLUTION, EXIT_ON_LATER_SALE)


def affordable(entry, budget):
    """Compare normalized strategy amounts without rounding either limit."""
    return D(entry) <= D(budget)


def ranges(windows):
    result = []
    for lo, hi in sorted((D(w["lower"]), D(w["upper"])) for w in windows):
        if not 0 <= lo < hi <= 100:
            raise ValueError("Choose increasing bounds between zero and 100 percent.")
        if result and result[-1][1] >= lo:
            result[-1] = (result[-1][0], max(result[-1][1], hi))
        else:
            result.append((lo, hi))
    return result


def protective(rules):
    return bool(rules and (rules.get("stop_loss") or rules.get("take_profit")))


def supplied_only(terms):
    # The current public feed cannot attest whole actions, clocks, category
    # coverage, pre-sale inventory or continuous protective monitoring.
    return (terms.get("sizing", {}).get("mode") in ("percentage","mirror")
            or bool(terms.get("rules")))


def has_entry_window(rules):
    return any(key in rules for key in ("windows", "first_seconds", "last_seconds"))


def intervals(rules, duration):
    """Selected spans relative to verified start in hundredths of a millisecond."""
    for lo, hi in ranges(rules.get("windows", [{"lower":"0","upper":"100"}])):
        left, right = lo * duration, hi * duration
        if "first_seconds" in rules:
            right = min(right, rules["first_seconds"] * 100000)
        if "last_seconds" in rules:
            left = max(left, (duration - rules["last_seconds"] * 1000) * 100)
        if left < right:
            yield left, right


def entry_window(rules, event, earliest, latest, *, schedule=None):
    """Bounds are closed uncertainty intervals, wholly inside one half-open window."""
    source = event["source_ms"]
    end_source = event.get("source_until_ms", source)
    if not source <= end_source <= earliest <= latest:
        return None, "uncertain source or dispatch order"
    if latest - source > rules.get("age_seconds", 30)*1000:
        return None, "signal expired before dispatch"
    return _selected_window(rules, event, earliest, latest, schedule)


OUTSIDE_WINDOW = "source and dispatch must fit the same entry window"


def source_window(rules, event):
    """Source only. No age or dispatch inference from a historical purchase."""
    source = event.get("source_ms")
    end = event.get("source_until_ms", source)
    if not source or not end or end < source:
        return None, "source time unknown"
    return _selected_window(rules, event, end, end, None)


def _selected_window(rules, event, earliest, latest, schedule):
    facts = event.get("market", {})
    source = event["source_ms"]
    end_source = event.get("source_until_ms", source)
    if not has_entry_window(rules):
        return None, None
    basis = rules["clock"]
    if event.get("clock") != basis:
        return None, "source clock unavailable for this rule"
    if basis == "recorded" and (source % 1000 or end_source % 1000):
        return None, "recorded buy time requires whole block seconds"
    if (not facts or not facts.get("verified") or not facts.get("cycle")
            or not same_condition(facts.get("condition"),event.get("condition")) or not facts.get("revision")
            or facts.get("known_ms", latest+1) > earliest
            or facts.get("status") != "open" or schedule is not None and (
                not same_condition(facts.get("condition"),schedule.get("condition"))
                or dict(facts,condition=None)!=dict(schedule,condition=None))):
        return None, "market clock missing, suspended or changed"
    start, end = facts.get("start_ms"), facts.get("end_ms")
    if not start or not end or start >= end or facts.get("basis") != "fixed":
        return None, "no verified fixed interval for this market"
    duration = end - start
    for left, right in intervals(rules, duration):
        if left <= 100*(source-start) and 100*(latest-start) < right:
            return dict(clock=basis, cycle=facts["cycle"], revision=facts["revision"],
                        start_ms=start, end_ms=end, lower_ms_x100=str(left), upper_ms_x100=str(right)), None
    return None, OUTSIDE_WINDOW


def account_ceiling(strategies, inherited=None):
    amounts = [D(s["rules"]["account_usd"]) for s in strategies if "account_usd" in s.get("rules", {})]
    if inherited is not None:
        amounts.append(inherited)
    return min(amounts, default=None)


def fragment_ids(event):
    return {f["id"] for f in event.get("fragments", ())}


def action_keys(event):
    """Source IDs and fragment IDs have separate namespaces within a leader."""
    leader = event["leader"]
    return {(leader, "action", event["id"])} | {
        (leader, "fragment", key) for key in fragment_ids(event)}


def source_terms(event):
    """One complete action. A repeated fragment cannot create additional size."""
    if event.get("unsupported") or event.get("book_issue"):
        raise ValueError("Unsupported source evidence")
    if not event["source_ms"] <= event.get("source_until_ms",event["source_ms"]) <= event["received_ms"]:
        raise ValueError("Invalid source receipt order")
    if not event.get("complete", True) or not event.get("shares") or not event.get("price"):
        raise ValueError("Incomplete source action")
    fragments = event.get("fragments")
    if not fragments:
        shares = D(event["shares"])
        return shares, shares * D(event["price"])
    seen = {}
    for part in fragments:
        if seen.setdefault(part["id"], part) != part:
            raise ValueError("Conflicting source fragment")
    times = [part["source_ms"] for part in seen.values()]
    shares = sum(D(part["shares"]) for part in seen.values())
    gross = sum(D(part["shares"]) * D(part["price"]) for part in seen.values())
    if (shares != D(event["shares"]) or min(times) != event["source_ms"]
            or max(times) != event.get("source_until_ms", event["source_ms"])):
        raise ValueError("Source quantity or time differs from fragments")
    return shares, gross


def scope_issue(rules, event):
    for field, value in (("tags",event.get("tags")), ("conditions",[condition_key(event.get("condition"))]),
                         ("outcomes",[event.get("asset")])):
        include, exclude = rules.get(field), rules.get("exclude_"+field)
        if not (include or exclude):
            continue
        if (not value or None in value or field == "tags" and not event.get("tags_complete")):
            return "missing verified " + field
        if field=="tags" and (len(value)!=len(set(value)) or any(not re.fullmatch("[1-9][0-9]{0,30}",v) for v in value)):
            return "invalid verified tags"
        if field=="outcomes" and not token_id(event.get("asset")):
            return "invalid verified outcome token"
        if exclude and set(exclude).intersection(value):
            return "excluded " + field
        if include and not set(include).intersection(value):
            return "outside selected " + field


def entry_issue(rules, event, earliest, latest, *, schedule=None):
    if not rules:
        return None
    if event.get("market") and event["market"].get("status") != "open":
        return "market not open for increases"
    issue = scope_issue(rules, event)
    if issue:
        return issue
    _, issue = entry_window(rules, event, earliest, latest, schedule=schedule)
    if issue:
        return issue
    try:
        shares, gross = source_terms(event)
    except ValueError as exc:
        return str(exc)
    if gross < D(rules.get("source_min_usd", "0")):
        return "leader principal below source minimum"
    if not D(rules.get("price_min","0"))*shares <= gross <= D(rules.get("price_max","1"))*shares:
        return "leader price outside inclusive entry band"


def price_bound(rules, event, reference, tick, *, trigger_bid=None, copied=True):
    """Keep the original executable reference through refresh and final normalization."""
    buy = event["side"] == "BUY"
    slip = D(rules.get("slippage_cents","0")) / 100
    adverse = D(rules.get("adverse_cents","0")) / 100
    limit = min(D(rules.get("price_max","1")), reference+slip) if buy else max(
        D(rules.get("sell_floor","0")), reference-slip)
    if trigger_bid is not None:
        # A partial sale is still the original request. A later bid can tighten
        # its floor, never widen slippage from the bid that first triggered it.
        limit = max(limit, D(trigger_bid)-slip)
    if copied:
        shares, gross = source_terms(event)
        leader = Fraction(gross)/Fraction(shares)
        limit = min(Fraction(limit), leader+Fraction(adverse)) if buy else max(
            Fraction(limit), leader-Fraction(adverse))
    n = Fraction(limit)/Fraction(tick)
    steps = n.numerator // n.denominator if buy else -(-n.numerator // n.denominator)
    return tick * steps


def capacity_blocker(rules, condition, asset, debit, entries, exposure, *, spent):
    """Exposure entries carry condition, outcome and remaining committed cost in USD."""
    if not rules:
        return None, None
    condition = condition_key(condition)
    held = [(condition_key(key), token, Fraction(value)) for key,token,value in exposure if value > 0]
    if "max_entries" in rules and entries >= rules["max_entries"]:
        return "run entry limit reached", "max_entries"
    if "max_markets" in rules or "condition_usd" in rules:
        if not condition or any(not key for key,_,_ in held):
            return "condition exposure unknown", None
        if len({condition, *(key for key,_,_ in held)}) > rules.get("max_markets", 10**9):
            return "active market limit reached", "max_markets"
    for name, used in (("outcome_usd",sum(v for _,a,v in held if a == asset)),
                       ("condition_usd",sum(v for c,_,v in held if c == condition)),
                       ("run_usd",spent), ("account_usd",sum(v for _,_,v in held))):
        if name in rules and Fraction(debit) + Fraction(used) > D(rules[name]):
            return name.replace("_usd","") + " money limit reached", name
    if debit < D(rules.get("order_min_usd", "0")):
        return "copy below personal order floor", "order_min_usd"
    return None, None


def capacity_issue(rules, condition, asset, debit, entries, exposure, *, spent):
    reason, _ = capacity_blocker(rules, condition, asset, debit, entries, exposure, spent=spent)
    return reason


def reduction_target(original, sales, step):
    """Aggregate a fractional reduction before rounding, retaining exact rational residue."""
    remaining = Fraction(original)
    expected = None
    for sold, before in sales:
        if before is None or not 0 < sold <= before or expected is not None and before != expected:
            raise ValueError("Missing or discontinuous leader inventory")
        remaining *= Fraction(before - sold) / Fraction(before)
        expected = before - sold
    return ((Fraction(original)-remaining)//Fraction(step))*step


def trigger_levels(rules, cost, shares):
    """Exact gross bids at the entry cost basis, before exit costs."""
    if shares <= 0 or cost <= 0:
        return {}
    base = Fraction(cost) / Fraction(shares)
    return {name:base*(100 + sign*Fraction(rules[name]))/100
            for name,sign in (("stop_loss",-1),("take_profit",1)) if name in rules}


def protection_issue(rules, reserve, size, tick):
    for name,value in trigger_levels(rules,reserve,size).items():
        steps = value / Fraction(tick)
        # A legal bid must be able to activate protection within the reviewed floor.
        index = steps.numerator//steps.denominator if name=="stop_loss" else -(-steps.numerator//steps.denominator)
        bid = tick*index
        if not D(rules["sell_floor"]) <= bid < 1:
            return "protective threshold cannot be reached within approved prices"


def trigger(rules, cost, shares, bid):
    levels = trigger_levels(rules,cost,shares)
    if "stop_loss" in levels and bid <= levels["stop_loss"]:
        return "stop loss"
    if "take_profit" in levels and bid >= levels["take_profit"]:
        return "take profit"


def weighted_budgets(cash, members, weights):
    if (set(weights) != set(members) or len({m["leader"] for m in members.values()}) != len(members)
            or any(D(w) <= 0 for w in weights.values()) or sum(map(D,weights.values())) != 100):
        raise ValueError("Choose distinct leaders and positive weights totaling 100%.")
    return {key: (D(cash)*D(w)/100).quantize(D("0.01"), rounding="ROUND_DOWN") for key,w in weights.items()}
