"""Operating envelope for new independent later-sale runs, saved at activation."""

import json
from hashlib import sha256

from polysia.public_identity import public_trade_key


def sale_capacity():
    return dict(leaders=1, pending_orders=1, admission="position-exits-v1",
                window_ms=600_000, observations_per_window=512, ordinary_receipt_bytes=2 * 1024 * 1024,
                entry_intents=64, sales_per_outcome_per_window=4)


def sale_identity(event):
    key = public_trade_key(event)
    if key:
        return sha256(json.dumps(key).encode()).hexdigest()
    return event["id"]


def remember_omitted_sale(lot, event, max_age_ms):
    """Prevent re-pricing a rejected delivery for its remaining actionable life."""
    oldest = event["received_ms"] - max_age_ms
    recent = {key: when for key, when in lot.get("omitted_sales", {}).items() if when >= oldest}
    observed = event["source_ms"]
    if oldest <= observed <= event["received_ms"]:
        if len(recent) < 64 or sale_identity(event) in recent:
            recent[sale_identity(event)] = observed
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
