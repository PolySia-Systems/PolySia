"""Loopback HTTP boundary for the public research journey and private draft workspace."""

import json
import re
from urllib.parse import parse_qsl, urlsplit

import psycopg

from polysia import discovery_data as data, discovery_schema as store
from polysia.discovery_data import DiscoveryError
from polysia import explore, joint_workspace, release_request, selection_review, shadow_workspace, watch_accounts


ROUTES = {"selection-review": "GET", "leaderboard": "GET", "trader": "GET", "workspace": "GET", "selection": "POST",
          "draft": "POST", "preview": "POST", "settings": "POST"}


WATCH_ROUTES = {"resolve-wallet":"GET", "watched":"GET", "watch-view":"GET", "watch-positions":"GET",
                "watch":"POST", "unwatch":"POST"}
ROUTES.update({"release-status":"GET", "release-request":"POST"})
ROUTES.update(WATCH_ROUTES)
ROUTES.update(joint_workspace.ROUTES)
ROUTES.update(shadow_workspace.ROUTES)
ROUTES.update(explore.ROUTES)


def _pairs(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise DiscoveryError(400, "A request field occurs more than once.")
        result[key] = value
    return result


def _fields(values, allowed, required=()):
    if set(values).difference(allowed) or set(required).difference(values):
        raise DiscoveryError(400, "This request contains missing or unsupported fields.")


def _body(handler, maximum=4096):
    if handler.headers.get_content_type() != "application/json":
        raise DiscoveryError(415, "Send a JSON request.")
    lengths = handler.headers.get_all("Content-Length", [])
    if handler.headers.get("Transfer-Encoding") or len(lengths) != 1 or not re.fullmatch(r"[0-9]{1,6}", lengths[0]):
        raise DiscoveryError(400, "A valid JSON body length is required.")
    size = int(lengths[0])
    if not 1 <= size <= maximum:
        raise DiscoveryError(413, "The request exceeds the supported size.")
    previous_timeout = handler.connection.gettimeout()
    try:
        handler.connection.settimeout(4)
        raw = handler.rfile.read(size)
    except TimeoutError:
        raise DiscoveryError(408, "The request body timed out.")
    finally:
        handler.connection.settimeout(previous_timeout)
    try:
        payload = json.loads(raw.decode("utf-8"), object_pairs_hook=_pairs)
    except (ValueError, RecursionError):
        raise DiscoveryError(400, "The request must contain valid UTF-8 JSON.")
    if len(raw) != size or not isinstance(payload, dict):
        raise DiscoveryError(400, "Send one complete JSON object.")
    return payload


def _dispatch(handler, method, name):
    if name not in ROUTES:
        raise DiscoveryError(404, "Unknown API route.")
    if method != ROUTES[name]:
        raise DiscoveryError(405, "This method is unsupported for the requested resource.")
    hosts = handler.headers.get_all("Host", [])
    if len(hosts) != 1 or not re.fullmatch(r"(?:localhost|127\.0\.0\.1|\[::1\])(?::[0-9]{1,5})?", hosts[0], re.I):
        raise DiscoveryError(403, "Use the local PolySia SSH tunnel to reach the workspace.")
    if len(handler.path) > 8192:
        raise DiscoveryError(414, "The query is too long.")
    try:
        query = _pairs(parse_qsl(urlsplit(handler.path).query, keep_blank_values=True, max_num_fields=4))
    except ValueError:
        raise DiscoveryError(400, "The query is invalid.")
    if method == "POST":
        origins = handler.headers.get_all("Origin", [])
        if len(origins) != 1 or origins[0].lower() != "http://" + hosts[0].lower():
            raise DiscoveryError(403, "Save changes from the same PolySia workspace tab.")
        _fields(query, ())
        body = _body(handler, 790528 if name == "joint-start" else 4096)
        if name in joint_workspace.ROUTES:
            return joint_workspace.dispatch(name, body)
        if name == "release-request":
            return release_request.request(body)
        if name in WATCH_ROUTES:
            return watch_accounts.dispatch(name, body)
        if name in shadow_workspace.ROUTES:
            return shadow_workspace.dispatch(name, body)
        if name in ("draft", "preview"):
            draft = store.draft_definition(body)
            return store.save_draft(draft) if name == "draft" else {"preview": store.with_preview(draft)["preview"]}
        if name == "selection":
            _fields(body, ("address", "period"), ("address", "period"))
            return store.save_selection(data.trader(store.address_value(body["address"]), store.period_value(body["period"])))
        _fields(body, ("period", "revision"), ("period", "revision"))
        return store.save_settings(store.period_value(body["period"]), store.revision_value(body["revision"]))
    if name in joint_workspace.ROUTES:
        return joint_workspace.dispatch(name, query)
    if name == "resolve-wallet":
        result = watch_accounts.resolve_wallet(query)
        return dict(result, requested_address=query["address"].strip().lower())
    if name in WATCH_ROUTES:
        return watch_accounts.dispatch(name, query)
    if name in shadow_workspace.ROUTES:
        return shadow_workspace.dispatch(name, query)
    if name == "release-status":
        _fields(query, ())
        return release_request.notice()
    if name in explore.ROUTES:
        return explore.dispatch(name, query)
    if name == "selection-review":
        _fields(query, ("address",), ("address",))
        return selection_review.review(store.address_value(query["address"]))
    if name == "workspace":
        _fields(query, ())
        return store.workspace()
    period = store.period_value(query.get("period", "week"))
    if name == "trader":
        _fields(query, ("period", "address"), ("address",))
        return data.trader(store.address_value(query["address"]), period)
    _fields(query, ("period", "cursor"))
    cursor = query.get("cursor")
    if cursor is not None and (not 1 <= len(cursor) <= 4096 or not cursor.isascii() or not cursor.isprintable()):
        raise DiscoveryError(400, "The continuation cursor is invalid. Reload the first page.")
    return data.leaderboard(period, cursor)


def handle(handler, method, path):
    if not path.startswith("/api/"):
        return False
    try:
        result = _dispatch(handler, method, path[5:])
        status = 200
    except DiscoveryError as error:
        result, status = {"error": str(error)}, error.status
    except psycopg.Error:
        result, status = {"error": "Workspace storage is unavailable. Check Operations and try again."}, 503
    handler.reply(status, "application/json; charset=utf-8", json.dumps(result, allow_nan=False).encode())
    return True
