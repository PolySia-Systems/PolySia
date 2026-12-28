"""Import the owner's public-only wallet bookmark through the laptop SSH tunnel."""

import argparse
from getpass import getpass
from http.client import HTTPConnection, HTTPException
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
            or not isinstance(cfg["label"], str) or not 1 <= len(cfg["label"].strip()) <= 60 or not cfg["label"].isprintable()
            or re.search(r"(?i)(?:private[_ -]?key|passphrase|api[_ -]?secret|bearer\s+|[0-9a-f]{48})", cfg["label"])):
        raise ValueError("Expected trading_wallet and label fields.")

    access = {}

    def call(method, route, payload=None):
        connection = HTTPConnection("127.0.0.1", args.port, timeout=10)
        try:
            headers = {"Origin": f"http://127.0.0.1:{args.port}", "Content-Type":"application/json", **access}
            connection.request(method, route, json.dumps(payload) if payload else None, headers)
            response = connection.getresponse()
            if response.status != 200:
                raise ValueError("Workspace request failed.")
            data = json.load(response)
            if route == "/health":
                return data, response.getheader("X-PolySia-Installation")
            return data
        finally:
            connection.close()

    health, target = call("GET", "/health")
    if (health.get("application") != "polysia" or health.get("environment") != args.project
            or health.get("mode") != "shadow" or health.get("ready") is not True or health.get("live_enabled") is not False):
        raise ValueError("Unexpected installation or readiness.")
    if not target or not re.fullmatch("[0-9a-f]{32}", target) or not sys.stdin.isatty():
        raise ValueError("Use the protected console for this installation.")
    code = getpass(f"Match workspace {target[-8:]} and enter a new one-time owner code: ")
    if not re.fullmatch("[0-9a-f]{16}", code):
        raise ValueError("Invalid owner code.")
    session = call("POST", "/api/sign-in", dict(installation=target, code=code))
    if (not isinstance(session, dict) or session.get("installation") != target
            or not isinstance(session.get("bearer"), str) or not re.fullmatch("[a-f0-9]{64}", session["bearer"])):
        raise ValueError("Unverified owner session.")
    access.update({"Authorization": "Bearer " + session["bearer"], "X-PolySia-Installation": target})
    address, label = cfg["trading_wallet"].lower(), cfg["label"].strip()

    def lookup():
        directory = call("GET", "/api/watched")
        rows = directory.get("wallets") if isinstance(directory, dict) else None
        if not isinstance(rows, list) or not all(isinstance(w, dict) and "address" in w for w in rows):
            raise ValueError("Invalid wallet directory.")
        return next((w for w in rows if w["address"] == address), None)

    existing = lookup()
    if existing:
        if existing.get("label") != label:
            raise ValueError("Review and rename the existing bookmark explicitly.")
        print("Public wallet bookmark already exists. No change was made.")
        return

    command = dict(id=str(uuid4()), address=address, label=label)
    expected = dict(command, revision=1)

    def matches(row):
        return row == expected and type(row["revision"]) is int

    try:
        result = call("POST", "/api/watch", command)
    except (OSError, HTTPException, ValueError):
        result = None
    if matches(result):
        print("Public wallet bookmark created.")
    elif matches(lookup()):
        print("Readback confirmed the requested bookmark. The original response was unverified. No retry was sent.")
    else:
        raise ValueError("The original import could not be confirmed.")


if __name__ == "__main__":
    try:
        main()
    except (OSError, HTTPException, ValueError, EOFError):
        sys.exit("Import unconfirmed. Check owner access and the saved directory before retrying. Rename existing bookmarks explicitly.")
