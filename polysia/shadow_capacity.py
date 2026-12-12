"""Operating envelope for new independent later-sale runs, saved at activation."""

import json
from decimal import Decimal
from hashlib import sha256

from polysia.public_identity import public_trade_key


# A 512-invalid-sale trial excluded 50 of 1,000 distinct controls at 31.45%
# occupancy. Flag degraded exit coverage much earlier, at one eighth full.
FUTURE_SALE_WARNING_BITS = 1024


def entry_capacity(basis, spendable, entry, remaining_approvals, hold=None):
    """Illustrate full fixed allowances before any cash returns or new commitments."""
    whole = int(Decimal(spendable) // Decimal(entry))
    return dict(basis=basis, spendable_usd=str(spendable), entry_usd=str(entry),
                cash_allowances=whole, remaining_approvals=remaining_approvals, hold=hold,
                full_allowance_entries=0 if hold else min(whole, remaining_approvals))


def sale_capacity():
    return dict(leaders=1, pending_orders=1, admission="position-exits-v1",
                window_ms=600_000, observations_per_window=512, ordinary_receipt_bytes=2 * 1024 * 1024,
                entry_intents=64, sales_per_outcome_per_window=4)


def sale_identity(event):
    key = public_trade_key(event)
    if key:
        return sha256(json.dumps(key).encode()).hexdigest()
    return event["id"]


def identity_masks(event):
    # Either the original source ID or its canonical economic alias identifies
    # a redelivery. Mutable timestamp and executable quote appear in neither.
    keys = [("source", event["id"])]
    if trade := public_trade_key(event):
        keys.append(("trade", trade))
    for key in keys:
        digest = sha256(json.dumps(key).encode()).digest()
        mask = 0
        for i in (0, 2, 4):
            mask |= 1 << (int.from_bytes(digest[i:i+2]) % 8192)
        yield mask


def quarantined_future_sale(scope, event):
    if not scope.get("future_sale_filter"):
        return False
    bits = int(scope["future_sale_filter"], 16)
    return any(bits & mask == mask for mask in identity_masks(event))


def omitted_sale(lot, event):
    observed = event["source_ms"]
    return observed <= lot.get("omitted_sale_through_ms", 0) or (
        bool(lot.get("omitted_sales")) and sale_identity(event) in lot["omitted_sales"]
    )


def remember_omitted_sale(lot, event, max_age_ms):
    """Prevent re-pricing a rejected delivery for its remaining actionable life."""
    oldest = event["received_ms"] - max_age_ms
    observed = event["source_ms"]
    if observed > event["received_ms"]:
        # A holding keeps this bounded membership filter until disposition.
        # Collisions fail closed for the matching identity. No source clock
        # value can expire another identity or advance a holding-wide floor.
        bits = int(lot.get("future_sale_filter", "0"), 16)
        for mask in identity_masks(event):
            bits |= mask
        lot["future_sale_filter"] = format(bits, "x")
        if bits.bit_count() >= FUTURE_SALE_WARNING_BITS:
            lot["future_sale_coverage_limited"] = True
        return
    recent = {key: when for key, when in lot.get("omitted_sales", {}).items() if oldest <= when <= event["received_ms"]}
    if oldest <= observed:
        identity = sale_identity(event)
        if len(recent) < 64 or identity in recent:
            recent[identity] = observed
        else:
            # At a full page of still-actionable omissions, fail closed for this
            # holding through their latest source time. Other holdings keep their slots.
            lot["omitted_sale_through_ms"] = max(lot.get("omitted_sale_through_ms", 0), observed, *recent.values())
            recent.clear()
    lot["omitted_sales"] = recent


def ordinary_room(cfg, state, event):
    """Charge the canonical uncompressed receipt, under the same row lock as insertion."""
    limits = cfg["capacity"]
    usage = state["admission"]
    bucket = max(0, (event["received_ms"] - cfg["start_ms"]) // limits["window_ms"])
    if bucket > usage["window"]:
        usage.update(window=bucket, observations=0)
    size = len(json.dumps(event, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode())
    if usage["bytes"] + size > limits["ordinary_receipt_bytes"]:
        return "ordinary receipt byte limit"
    if bucket < usage["window"] or usage["observations"] >= limits["observations_per_window"]:
        return "ordinary receipt window limit"
    usage["observations"] += 1
    usage["bytes"] += size
    return None
