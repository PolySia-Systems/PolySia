"""Canonical strategy identity, independent of display, transport and database access."""

from hashlib import sha256
import json

from polysia import pricing
from polysia.lifetime import instance_stamp
from polysia.shadow_capacity import sale_capacity
from polysia.strategy_policy import EXIT_ON_LATER_SALE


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


def terms_digest(facts):
    return sha256(json.dumps(facts, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def terms_id(draft):
    return terms_digest(terms(draft))


def review_stamp(instance, action, draft, digest):
    return instance_stamp(instance, action, draft["id"], [draft["revision"], digest])


def save_reference(review):
    return sha256(("draft-save-v1:" + review).encode("ascii")).hexdigest()
