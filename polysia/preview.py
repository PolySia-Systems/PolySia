"""Render the complete inactive strategy before and after saving."""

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


def with_preview(draft):
    policy = draft["policy"]
    capacity = ""
    if policy == EXIT_ON_LATER_SALE:
        limits = sale_capacity()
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
        preview=(
            f"{draft['name']} follows {draft['address']} in Predictions. "
            f"Plan up to ${draft['entry_usd']} per first eligible buy in each outcome, "
            f"within a total simulated budget of ${draft['budget_usd']} including costs. "
            "Skip repeats and entries that cannot fit the remaining budget or market minimum. "
            f"{EXIT_RULES[policy]} {capacity}The entire allocated stake is at risk. "
            "Draft only. No account is attached and no run or redemption is active."
        ),
    )
