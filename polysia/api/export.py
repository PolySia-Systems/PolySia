"""Export the application's local OpenAPI contract without entering lifespan."""

import argparse
import json
from pathlib import Path

from polysia import diagnostics, discovery_models, discovery_schema, pricing, preview, shadow_store, strategy_terms
from polysia.operating import POLL_INTERVAL_MS
from polysia import search_contract as grants
from polysia.shadow_evidence import MAX_TAPE_BYTES
from polysia.value_types import MAX_MONEY, MIN_MONEY, MONEY_PLACES
from polysia.api.boundary import ERRORS, Problem
from polysia.web import application


ENTRY = Path(__file__).resolve().parents[2] / "contracts" / "polysia.openapi.json"


def document():
    app = application()
    schema = app.openapi()
    schema["x-input-limits"] = {
        "money": {"minimum_cents": int(MIN_MONEY.scaleb(MONEY_PLACES)),
                  "maximum_cents": int(MAX_MONEY.scaleb(MONEY_PLACES)), "places": MONEY_PLACES},
        "tape_bytes": MAX_TAPE_BYTES,
        "search": {
            "attempts_per_check": grants.ATTEMPTS_PER_CHECK,
            "minutes_per_additional_check": grants.MINUTES_PER_ADDITIONAL_CHECK,
            "scheduled_cycles": grants.SCHEDULED_CYCLES,
            "trial_requires": list(grants.TRIAL_REQUIRES),
            "spare_attempt": list(grants.SPARE_ATTEMPT),
        },
    }
    schema["x-workspace-defaults"] = dict(discovery_schema.DEFAULT_PREFERENCES,period=discovery_schema.DEFAULT_PERIOD)
    schema["x-observation-text"] = discovery_models.OBSERVATION_TEXT
    schema["x-operator-signals"] = {
        "actions": diagnostics.ACTIONS,
        "scan_interval_ms": POLL_INTERVAL_MS,
    }
    initial = {key: discovery_schema.DEFAULT_PREFERENCES[key] for key in ("budget_usd", "entry_usd", "policy")}
    schema["x-shadow-entry"] = {
        "initial_example": preview.illustrate(dict(initial, sizing={"mode": "fixed"})),
        "reviews": {key: strategy_terms.rules(key) for key in preview.EXIT_RULES},
        "independent_fee_model": shadow_store.FEE_MODEL,
        "independent_settlement_model": shadow_store.SETTLEMENT_MODEL,
        "fee_rate": str(pricing.FEE_RATE),
        "fee_increment_usd": str(pricing.MICRO),
        "share_increment": str(pricing.CENT),
        "max_shares": str(pricing.MAX_AMOUNT),
        "trade_price_places": pricing.TRADE_PLACES,
        "book_price_places": pricing.BOOK_PLACES,
    }
    components = schema["components"]
    components["headers"] = {
        "Reference": {"required": True, "schema": {"type": "string", "pattern": "^[0-9a-f]{32}$"}}
    }
    shared = components["responses"] = {}
    for path in schema["paths"].values():
        for operation in path.values():
            # The shared boundary translates all framework validation errors to 400.
            operation["responses"].pop("422", None)
            for status, response in operation["responses"].items():
                response.setdefault("headers", {})["X-PolySia-Reference"] = {"$ref": "#/components/headers/Reference"}
                # Health 503 has its own body. Never classify a response by status alone.
                if status.isdecimal() and int(status) in ERRORS and response.get("content") == {
                    "application/json": {"schema": {"$ref": f"#/components/schemas/{Problem.__name__}"}}
                }:
                    name = f"Problem{status}"
                    if shared.setdefault(name, response) == response:
                        operation["responses"][status] = {"$ref": f"#/components/responses/{name}"}
    models = components["schemas"]
    for name in ("HTTPValidationError", "ValidationError"):
        models.pop(name, None)
    return schema


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--stdout", action="store_true")
    args = parser.parse_args()
    content = json.dumps(document(), indent=2, ensure_ascii=False, sort_keys=True) + "\n"
    if args.stdout:
        print(content, end="")
    elif args.check:
        if ENTRY.read_text(encoding="utf-8") != content:
            raise SystemExit("Regenerate the API with python -m polysia.api.export")
    else:
        ENTRY.write_text(content, encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()
