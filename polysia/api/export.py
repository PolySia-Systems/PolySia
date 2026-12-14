"""Export the application's local OpenAPI contract without entering lifespan."""

import argparse
import json
from pathlib import Path

from polysia import discovery_schema, pricing
from polysia.web import application


ENTRY = Path(__file__).resolve().parents[2] / "contracts" / "polysia.openapi.json"


def document():
    app = application()
    schema = app.openapi()
    schema["x-observation-text"] = discovery_schema.OBSERVATION_TEXT
    schema["x-shadow-entry"] = {
        "fee_rate": str(pricing.FEE_RATE),
        "fee_increment_usd": str(pricing.MICRO),
        "share_increment": str(pricing.CENT),
        "max_shares": str(pricing.MAX_AMOUNT),
        "trade_price_places": pricing.TRADE_PLACES,
        "book_price_places": pricing.BOOK_PLACES,
    }
    for path in schema["paths"].values():
        for operation in path.values():
            # The shared boundary translates all framework validation errors to 400.
            operation["responses"].pop("422", None)
            for response in operation["responses"].values():
                response.setdefault("headers", {})["X-PolySia-Reference"] = {
                    "required": True,
                    "schema": {"type": "string", "pattern": "^[0-9a-f]{32}$"},
                }
    models = schema["components"]["schemas"]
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
