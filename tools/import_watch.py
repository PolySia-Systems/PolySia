"""Import the owner's public-only wallet bookmark through the laptop SSH tunnel."""

import argparse
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import re
import sys
from uuid import uuid4


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--file", type=Path, help="Local public-address JSON file.")
    parser.add_argument("--port", type=int, default=18765, help="Loopback port of the intended PolySia installation.")
    parser.add_argument("--project", default="polysia-dev", help="Expected Compose project identity.")
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("Choose a valid loopback port.")
    path = args.file
    if path is None:
        if not os.getenv("LOCALAPPDATA"):
            parser.error("Supply --file or run from the Windows development laptop.")
        path = Path(os.environ["LOCALAPPDATA"]) / "PolySia" / "private" / "account.json"
    with path.open("rb") as stream:
        raw = stream.read(4097)
    if len(raw) > 4096:
        raise ValueError("Invalid public wallet configuration.")
    cfg = json.loads(raw.decode("utf-8-sig"))
    if (not isinstance(cfg, dict) or set(cfg) != {"trading_wallet", "label"}
            or not isinstance(cfg["trading_wallet"], str) or not re.fullmatch("0x[0-9a-fA-F]{40}", cfg["trading_wallet"])
            or not isinstance(cfg["label"], str) or not 1 <= len(cfg["label"].strip()) <= 60 or not cfg["label"].isprintable()):
        raise ValueError("Expected trading_wallet and label fields.")

    def call(method, route, payload=None):
        connection = HTTPConnection("127.0.0.1", args.port, timeout=10)
        try:
            headers = {"Origin": f"http://127.0.0.1:{args.port}", "Content-Type":"application/json"}
            connection.request(method, route, json.dumps(payload) if payload else None, headers)
            response = connection.getresponse()
            if response.status != 200:
                raise ValueError("Workspace request failed.")
            return json.load(response)
        finally:
            connection.close()

    health = call("GET", "/health")
    if (health.get("application") != "polysia" or health.get("environment") != args.project
            or health.get("mode") != "shadow" or health.get("ready") is not True or health.get("live_enabled") is not False):
        raise ValueError("Unexpected installation or readiness.")
    address = cfg["trading_wallet"].lower()
    existing = next((w for w in call("GET", "/api/watched")["wallets"] if w["address"] == address), None)
    if existing and existing["label"] != cfg["label"].strip():
        raise ValueError("Review and rename the existing bookmark explicitly.")
    result = existing or call("POST", "/api/watch", {"id":str(uuid4()), "address":address, "label":cfg["label"]})
    if result.get("address") != cfg["trading_wallet"].lower() or result.get("label") != cfg["label"].strip():
        raise ValueError("Wallet bookmark response mismatch.")
    print("Public wallet bookmark saved. Read its provider report through the documented workspace API.")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, UnicodeError):
        sys.exit("Import unconfirmed. Inspect the saved directory before retrying. Rename existing bookmarks explicitly.")
