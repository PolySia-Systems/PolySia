"""Bounded observation history for public shared accounts, including pre-summary archives."""


def count_receipt(summary, receipt):
    if receipt.get("complete", True):
        summary["completed"] += 1
    else:
        summary["partial"] += 1
    for wallet, reason in receipt["issues"].items():
        received = receipt["readers"].get(wallet, {}).get("received_ms", receipt["received_ms"])
        counts = summary["wallets"].setdefault(wallet, dict(affected_receipts=0, first_ms=received,
                                                           last_ms=received, last_reason=reason))
        counts["affected_receipts"] += 1
        counts["first_ms"] = min(counts["first_ms"], received)
        if received >= counts["last_ms"]:
            counts.update(last_ms=received, last_reason=reason)


def empty_summary():
    return dict(completed=0, partial=0, wallets={})


def retain_receipt(state, receipt):
    recent = state["receipts"]
    if recent and recent[-1].get("token") == receipt["token"]:
        recent[-1] = receipt
        return
    if len(recent) == 32:
        count_receipt(state.setdefault("earlier_receipts", empty_summary()), recent.pop(0))
    recent.append(receipt)


def report(state):
    previous = state.get("earlier_receipts") or empty_summary()
    summary = dict(previous, wallets={key:dict(value) for key,value in previous["wallets"].items()})
    for receipt in state["receipts"]:
        count_receipt(summary, receipt)
    return dict(wallets=summary["wallets"], recent_receipts=len(state["receipts"]),
                partial_receipts=summary["partial"],
                earlier_unknown=max(0, state["poll_count"] - summary["completed"]))
