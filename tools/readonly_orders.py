"""Observe open deposit-wallet orders using a dedicated read-only key on the Windows laptop."""

import argparse
from datetime import datetime, timezone
from http.client import HTTPConnection, HTTPException, HTTPSConnection
import json
import re
import ssl
import sys
from time import monotonic
from urllib.parse import urlencode

import readonly_store


HOST = "clob.polymarket.com"
ROUTE = "/data/wallet-open-orders"
MAX_PAGES = 4
MAX_PAGE_BYTES = 2 * 1024 * 1024
ADDRESS = re.compile(r"0x[0-9A-Fa-f]{40}")


class ObservationError(Exception):
    def __init__(self, reason, status=None):
        self.reason, self.status = reason, status


def read_reference(root):
    def config(name):
        with (root / name).open("rb") as stream:
            raw = stream.read(4097)
        if len(raw) > 4096:
            raise ValueError("Invalid local reference.")
        return json.loads(raw.decode("utf-8-sig"))

    account, owner = config("account.json"), config("owner-signer.json")
    if (not isinstance(account, dict) or set(account) != {"trading_wallet","label"}
            or not isinstance(owner, dict) or set(owner) != {"signer"}
            or not isinstance(account["label"],str) or not 1 <= len(account["label"].strip()) <= 60
            or not account["label"].isprintable()):
        raise ValueError("Invalid local account references.")
    signer, wallet = owner["signer"], account["trading_wallet"]
    if any(not isinstance(value,str) or not ADDRESS.fullmatch(value) for value in (signer,wallet)):
        raise ValueError("Invalid public address.")
    if signer.lower() == wallet.lower():
        raise ValueError("Distinct owner and deposit-wallet addresses are required.")
    return signer.lower(), wallet.lower()


def request(connection, route, headers, limit):
    def unambiguous_object(pairs):
        obj = dict(pairs)
        if len(pairs) != len(obj):
            raise ValueError("Duplicate JSON field.")
        return obj

    try:
        deadline = monotonic() + 15
        connection.request("GET",route,headers=dict(headers, **{"Cache-Control":"no-store, no-cache", "Accept":"application/json"}))
        response = connection.getresponse()
        if response.status != 200:
            raise ObservationError({
                400:"invalid_request",401:"authentication_rejected",403:"access_forbidden",
                422:"request_rejected",429:"rate_limited",503:"provider_unavailable",
            }.get(response.status,"unexpected_http_status"), response.status)
        if response.headers.get_content_type() != "application/json":
            raise ObservationError("incompatible_response")
        if ("POLY_READONLY_API_KEY" in headers
                and (response.headers.get("Age","0").strip() != "0"
                     or response.headers.get("CF-Cache-Status","").upper() in {"HIT","STALE","UPDATING","REVALIDATED"})):
            raise ObservationError("cached_response")
        length = response.headers.get("Content-Length")
        if length is not None and (not length.isascii() or not length.isdecimal() or len(length) > 10 or int(length) > limit):
            raise ObservationError("response_limit")
        raw = bytearray()
        while len(raw) <= limit and monotonic() < deadline:
            chunk = response.read1(min(65536,limit + 1 - len(raw)))
            if not chunk:
                if length is not None and len(raw) != int(length):
                    raise ObservationError("incomplete_response")
                try:
                    return json.loads(raw, object_pairs_hook=unambiguous_object)
                except (ValueError, RecursionError):
                    raise ObservationError("incompatible_response") from None
            raw.extend(chunk)
        raise ObservationError("response_limit")
    except (HTTPException,OSError):
        raise ObservationError("connection_unavailable") from None
    finally:
        connection.close()


def verify_identity(signer, wallet):
    def local(route):
        return request(HTTPConnection("127.0.0.1",18765,timeout=8),route,{},16384)

    try:
        health = local("/health")
        if (not isinstance(health,dict) or health.get("application") != "polysia" or health.get("environment") != "polysia-dev"
                or health.get("mode") != "shadow" or health.get("ready") is not True or health.get("live_enabled") is not False):
            raise ObservationError("workspace_identity_unverified")
        result = local("/api/resolve-wallet?" + urlencode({"address":signer}))
    except ObservationError:
        raise ObservationError("workspace_identity_unverified") from None
    if (not isinstance(result,dict) or result.get("wallet_type") != "DEPOSIT_WALLET"
            or result.get("trading_wallet") != wallet or result.get("access") != "view_only"
            or result.get("source") != "Polymarket Gamma public profile" or result.get("stale") is not False):
        raise ObservationError("deposit_wallet_unverified")
    try:
        observed = datetime.fromisoformat(result["observed_at"])
        age = (datetime.now(timezone.utc) - observed).total_seconds()
    except (KeyError,ValueError,TypeError):
        raise ObservationError("wallet_observation_expired") from None
    if not 0 <= age < 60:
        raise ObservationError("wallet_observation_expired")
    return observed.isoformat()


def private_page(signer, key, cursor):
    # Direct connection. No proxy discovery, redirects, cookies or TLS key logging.
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    context.load_default_certs()
    connection = HTTPSConnection(HOST,443,timeout=8,context=context)
    query = "?" + urlencode({"cursor":cursor}) if cursor else ""
    return request(connection, ROUTE + query, {"POLY_ADDRESS":signer,"POLY_READONLY_API_KEY":key}, MAX_PAGE_BYTES)


def collect(signer, wallet, key):
    orders, cursors = set(), set()
    pages = 0
    cursor = ""
    try:
        while pages < MAX_PAGES:
            body = private_page(signer,key,cursor)
            if (not isinstance(body,dict) or not isinstance(body.get("data"),list)
                    or not isinstance(body.get("next_cursor"),str) or len(body["next_cursor"]) > 2048):
                raise ObservationError("incompatible_response")
            page_ids = set()
            for row in body["data"]:
                if not isinstance(row,dict) or not isinstance(row.get("id"),str) or not 1 <= len(row["id"]) <= 256:
                    raise ObservationError("incompatible_response")
                if not isinstance(row.get("maker_address"),str) or row["maker_address"].lower() != wallet:
                    # Conflicting scope invalidates all accumulated private results.
                    return {"coverage":"unverified","reason":"maker_mismatch","pages_verified":0,"unique_orders_seen":None}
                if row.get("status") != "LIVE":
                    raise ObservationError("non_live_or_missing_status")
                page_ids.add(row["id"])
            orders.update(page_ids)
            pages += 1
            cursor = body["next_cursor"]
            if cursor == "":
                return {"coverage":"complete","reason":"matching_makers" if orders else "empty",
                        "pages_verified":pages,"unique_orders_seen":len(orders)}
            if cursor in cursors:
                raise ObservationError("repeated_cursor")
            cursors.add(cursor)
        raise ObservationError("page_limit")
    except ObservationError as error:
        return {"coverage":"partial" if pages else "unverified","reason":error.reason,"http_status":error.status,
                "pages_verified":pages,"unique_orders_seen":len(orders) if pages else None}


def run(action):
    root = readonly_store.directory()
    if action == "observe" and not (root / readonly_store.KEY_FILE).exists():
        raise ObservationError("read_only_key_missing")
    readonly_store.check_private(root, with_key=action == "observe")
    signer,wallet = read_reference(root)
    binding = ("PolySia CLOB read-only v1 " + signer + " " + wallet).encode("ascii")
    if action == "store":
        readonly_store.store(root,binding)
        return {"status":"stored"}
    observed = verify_identity(signer,wallet)
    key = readonly_store.load(root,binding)
    try:
        return dict(collect(signer,wallet,key), public_identity_observed_at=observed)
    finally:
        key[:] = bytes(len(key))


def main():
    class PrivateArgumentParser(argparse.ArgumentParser):
        def error(self, message):
            # argparse's default diagnostics repeat arbitrary supplied arguments.
            self.exit(2, "Use store or observe. Enter the dedicated key only at the masked prompt.\n")

    parser = PrivateArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("store","observe"))
    args = parser.parse_args()
    try:
        result = run(args.action)
    except ObservationError as error:
        result = {"coverage":"unverified","reason":error.reason,"unique_orders_seen":None}
    except FileExistsError:
        result = {"status":"existing_key_preserved"}
    except (OSError,ValueError,EOFError,TimeoutError,RecursionError):
        result = {"status":"unavailable","reason":"check_local_profile_and_references"}
    print(json.dumps(dict(result, observed_at=datetime.now(timezone.utc).isoformat()), sort_keys=True))
    return 0 if result.get("coverage") == "complete" or result.get("status") == "stored" else 1


if __name__ == "__main__":
    sys.exit(main())
