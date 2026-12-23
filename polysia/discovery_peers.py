"""Descriptive comparisons on a fixed set of recorded independent replays."""

from collections import defaultdict
from decimal import ROUND_FLOOR, Decimal

from polysia import discovery_measures as metrics
from polysia.public_identity import condition_key, outcome_key, public_trade_key, same_condition, valid_event_id
from polysia.discovery_sample import digest
from polysia.pricing import MAX_DELAY_MS, book_prices
from polysia.shadow_period import DAY


def decisions(events):
    """One directional first buy per independent event, without looking at payouts."""
    groups = defaultdict(list)
    terminal = {}
    for event in events:
        if event["side"] == "BUY" and event.get("event_id") is not None:
            if not valid_event_id(event["event_id"]):
                return {}
            groups[event["event_id"]].append(event)
        if event["side"] == "RESOLVE":
            key = event["asset"]
            if key in terminal and terminal[key]["payout"] != event["payout"]:
                return {}
            terminal[key] = event
    out = {}
    for group, buys in groups.items():
        first = min(buys, key=lambda e: e["source_ms"])
        # A directional comparison needs known entry, side, horizon and depth.
        # A follower's execution snapshot cannot witness prior liquidity,
        # even when the two clocks happen to report the same millisecond.
        book = first.get("prior_book")
        if not book:
            continue
        market = first.get("market") or {}
        at = first["source_ms"]
        try:
            prices, issue = book_prices(book, one_sided=True)
            if issue or "ask" not in prices:
                continue
        except (ValueError, ArithmeticError, KeyError, TypeError):
            continue
        if (
            # An opaque ID gives no economic ordering within a timestamp or fragment interval.
            any(e is not first and e["source_ms"] <= first.get("source_until_ms", at) for e in buys)
            or len({(e["asset"], outcome_key(e)) for e in buys}) != 1
            or not outcome_key(first)
            or not first.get("complete")
            or not first.get("tags_complete")
            or not first.get("tags")
            or not market.get("verified")
            or market["status"] != "open"
            or market["basis"] != "fixed"
            or not same_condition(market["condition"], first["condition"])
            or market["known_ms"] > at
            or not market["start_ms"] <= at < market["end_ms"]
            or not book.get("received_ms")
            or not book["source_ms"] <= book["received_ms"] <= at
            or at - book["source_ms"] > MAX_DELAY_MS
        ):
            continue
        price = Decimal(first["price"])
        depth = Decimal(book["ask_size"])
        context = (
            tuple(sorted(first["tags"])),
            first.get("role"),
            first["outcome_index"],
            int(price * 20),
            depth.adjusted(),
            (market["end_ms"] - at) // 3600000,
            at // DAY,
        )
        resolved = terminal.get(first["asset"])
        value = None
        if (
            resolved
            and outcome_key(resolved) == outcome_key(first)
            and resolved["source_ms"] >= market["end_ms"]
        ):
            value = Decimal(resolved["payout"]) - price
        out[group] = (context, value, resolved if value is not None else None)
    return out


def identifiers(row):
    """Economic links shared by public purchases and supplied follower observations."""
    keys = {"token:" + row["asset"]}
    if condition := condition_key(row.get("condition")):
        keys.add("condition:" + condition)
    if trade := public_trade_key(row):
        keys.add("tx:" + trade[0])
    if name := (row.get("event") or "").strip():
        keys.add("slug:" + name)
    if valid_event_id(row.get("event_id")):
        keys.add("event:" + row["event_id"])
    return keys


def linkage(bundles, previous=()):
    """Close over all aliases before selecting rows, pricing or grouping peers."""
    graph = defaultdict(set)
    for keys in bundles:
        # A star connects the whole bundle without a quadratic edge set.
        root = next(iter(keys))
        graph[root].update(keys)
        for key in keys:
            graph[key].add(root)
    seen, blocked = set(), set()
    for key in graph:
        if key in seen:
            continue
        component, todo = {key}, [key]
        while todo:
            added = graph[todo.pop()] - component
            component.update(added)
            todo.extend(added)
        seen.update(component)
        if (
            not component.isdisjoint(previous)
            or sum(k.startswith("event:") for k in component) > 1
            or sum(k.startswith("slug:") for k in component) > 1
        ):
            blocked.update(component)
    return seen, blocked


def replay_links(records):
    return [keys for record in (records or {}).values() for keys in record["links"]]


def inputs(peers, *, recorded=False):
    """Keep enough facts to remove linked events before grouping a later cohort."""
    result = {}
    for address, leg in peers.items():
        basis = leg["account"]["basis"]
        buys = [e for e in leg["events"] if e["side"] == "BUY"]
        evidence = decisions(leg["events"])
        result[address] = dict(
            start=basis["start_ms"],
            end=basis["end_ms"],
            links=[sorted(identifiers(e)) for e in buys],
            complete=all(valid_event_id(e.get("event_id")) and outcome_key(e) for e in buys),
            rows={
                key: [digest(context), str(value) if value is not None else None]
                for key, (context, value, _) in evidence.items()
            },
        )
        if recorded:
            result[address]["settled"] = {
                event: [*outcome_key(row), row["source_ms"], row["payout"]]
                for event, (_, _, row) in evidence.items() if row
            }
    return result


def priorities(peers):
    return matched(inputs(peers))


def follow_up(earlier, later, sealed, blocked=None):
    if not earlier or not later or not all(item["complete"] for item in earlier.values()):
        return {}
    if blocked is None:
        previous = {k for links in replay_links(earlier) for k in links}
        _, blocked = linkage(replay_links(later), previous)
    eligible = {a: item for a, item in later.items() if item["start"] > sealed and item["complete"]}
    _, panels = matched(eligible, blocked)
    return {m["address"]: m["priority"] for group in panels.values() for m in group["members"] if m["priority"]}


def matched(observations, blocked=None, *, family=0):
    """Freeze matching first. Use one partner per independent group without replacement.

    A fixed five-cent entry band bounds two payout-minus-price contrasts
    to [-1.05, 1.05]. Use a simultaneous one-sided 5% Hoeffding bound.
    No predictive claim, no reuse of a linked event as an independent control.
    """
    if blocked is None:
        _, blocked = linkage(replay_links(observations))
    # Form the common opportunity set after excluding linked cases. A
    # context found on only one side cannot supply or suppress a comparison.
    contexts = defaultdict(set)
    eligible = {}
    for address, facts in observations.items():
        window = facts["start"], facts["end"]
        rows = {
            event: (context, Decimal(value) if value is not None else None)
            for event, (context, value) in facts["rows"].items()
            if "event:" + event not in blocked
        }
        eligible[address] = window, rows
        for context, _ in rows.values():
            contexts[window, context].add(address)
    groups = defaultdict(dict)
    for address, (window, rows) in eligible.items():
        evidence = {event: pair for event, pair in rows.items() if len(contexts[window, pair[0]]) > 1}
        shared = tuple(sorted({ctx for ctx, _ in evidence.values()}))
        groups[*window, shared][address] = evidence
    results, panels = {}, {}
    for (start, end, contexts), panel in groups.items():
        if len(panel) < 2:
            continue
        subjects = []
        matches = {}
        for address, own in sorted(panel.items()):
            controls = defaultdict(dict)
            for other, rows in sorted(panel.items()):
                if other == address:
                    continue
                for event, (context, value) in sorted(rows.items()):
                    if event not in own:
                        controls[context].setdefault(event, (other, value))
            contrasts = []
            used = set()
            links = []
            for group, (context, value) in sorted(own.items()):
                control = next((k for k in controls[context] if k not in used), None)
                if control is None:
                    continue
                used.add(control)
                other, peer = controls[context][control]
                if value is None or peer is None:
                    contrasts = []
                    break
                delta = (value - peer) * 1_000_000
                if delta != int(delta):
                    contrasts = []
                    break
                links.append(dict(event=group, wallet=other, control=control))
                contrasts.append(dict(event=group, excess=int(delta)))
            n = len(contrasts)
            if n < 2:
                continue
            matches[address] = links
            mean = Decimal(sum(c["excess"] for c in contrasts)) / n
            margin = Decimal(1_000_000) * (
                Decimal("2.205") * Decimal(20 * max(family, len(panel))).ln() / n
            ).sqrt()
            lower = int((mean - margin).to_integral_value(rounding=ROUND_FLOOR))
            subjects.append(metrics.Subject(address=address, peer=dict(events=contrasts, lower=lower)))
        ranks = metrics.rankings(subjects)
        if not ranks:
            continue
        members = [
            dict(
                address=a,
                priority=ranks[a].model_dump() if a in ranks else None,
                pairs=matches[a] if a in ranks else [],
            )
            for a in sorted(panel)
        ]
        panel_id = digest([start, end, contexts, members])
        panels[panel_id] = dict(method="matched-events.v1", start_ms=start, end_ms=end, members=members)
        for address in ranks:
            results[address] = panel_id
    return results, panels
