"""Loopback JSON API for the PolySia workspace."""

import json
import re
from urllib.parse import parse_qsl, urlsplit

import psycopg

from polysia import discovery_data as data, discovery_schema as store
from polysia import diagnostics, explore, joint_workspace, release_request, selection_review, shadow_workspace, wallet_positions, watch_accounts
from polysia.workspace_http import WorkspaceError, local_host, same_workspace_origin, unique_pairs


ROUTES = {"selection-review": "GET", "leaderboard": "GET", "trader": "GET", "workspace": "GET", "selection": "POST",
          "research-shortlist":"POST", "selection-edit":"POST", "selection-budget":"POST", "draft": "POST", "preview": "POST", "settings": "POST"}


WATCH_ROUTES = {"resolve-wallet":"GET", "watched":"GET", "watch-view":"GET", "watch-positions":"GET",
                "watch":"POST", "unwatch":"POST"}
ROUTES.update({"release-status":"GET", "release-request":"POST"})
ROUTES["market-rules"] = "GET"
ROUTES.update(WATCH_ROUTES)
ROUTES.update(joint_workspace.ROUTES)
ROUTES.update(shadow_workspace.ROUTES)
ROUTES.update(explore.ROUTES)


def initial_appearance():
    """Read only the palette before the browser requests the full workspace."""
    try:
        with store.connect() as db:
            row = db.execute("SELECT preferences->>'appearance' FROM discovery_settings WHERE singleton").fetchone()
            return row[0] if row else None
    except (psycopg.Error, OSError):
        # Keep the error and retry UI available during database maintenance.
        return None


def _fields(values, allowed, required=()):
    if set(values).difference(allowed) or set(required).difference(values):
        raise WorkspaceError(400, "This request contains missing or unsupported fields.")


def _body(handler, maximum=4096):
    if handler.headers.get_content_type() != "application/json":
        raise WorkspaceError(415, "Send a JSON request.")
    lengths = handler.headers.get_all("Content-Length", [])
    if handler.headers.get("Transfer-Encoding") or len(lengths) != 1 or not re.fullmatch(r"[0-9]{1,6}", lengths[0]):
        raise WorkspaceError(400, "A valid JSON body length is required.")
    size = int(lengths[0])
    if not 1 <= size <= maximum:
        raise WorkspaceError(413, "The request exceeds the supported size.")
    previous_timeout = handler.connection.gettimeout()
    try:
        handler.connection.settimeout(4)
        raw = handler.rfile.read(size)
    except TimeoutError:
        raise WorkspaceError(408, "The request body timed out.")
    finally:
        handler.connection.settimeout(previous_timeout)
    try:
        payload = json.loads(raw.decode("utf-8"), object_pairs_hook=unique_pairs)
    except (ValueError, RecursionError):
        raise WorkspaceError(400, "The request must contain valid UTF-8 JSON.")
    if len(raw) != size or not isinstance(payload, dict):
        raise WorkspaceError(400, "Send one complete JSON object.")
    return payload


def _dispatch(handler, method, name):
    if name not in ROUTES:
        raise WorkspaceError(404, "Unknown API route.")
    if method != ROUTES[name]:
        raise WorkspaceError(405, "This method is unsupported for the requested resource.")
    host = local_host(handler.headers)
    if host is None:
        raise WorkspaceError(403, "Use the local PolySia SSH tunnel to reach the workspace.")
    if len(handler.path) > 8192:
        raise WorkspaceError(414, "The query is too long.")
    try:
        query = unique_pairs(parse_qsl(urlsplit(handler.path).query, keep_blank_values=True, max_num_fields=5))
    except ValueError:
        raise WorkspaceError(400, "The query is invalid.")
    if method == "POST":
        if not same_workspace_origin(handler.headers, host):
            raise WorkspaceError(403, "Send this request from the same PolySia origin.")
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
            return store.save_observation(body)
        if name == "selection-budget":
            return store.save_budget_review(body)
        if name == "selection-edit":
            return store.edit_selection(body)
        if name == "research-shortlist":
            return explore.shortlist(body, illustrations=handler.headers.get("X-PolySia-Entry-Illustrations") == "1")
        return store.update_settings(body)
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
        return explore.dispatch(name, query, position_identity=handler.headers.get("X-PolySia-Position-Identity") == "1")
    if name == "market-rules":
        return wallet_positions.market_rules(query)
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
    if cursor is not None and not data.valid_cursor(cursor):
        raise WorkspaceError(400, "The continuation cursor is invalid. Reload the first page.")
    return data.leaderboard(period, cursor)


def handle(handler, method, path):
    if not path.startswith("/api/"):
        return False
    try:
        result = _dispatch(handler, method, path[5:])
        status = 200
    except WorkspaceError as error:
        result, status = {"error": str(error), "diagnostic": diagnostics.failure(error.status,error.reason)}, error.status
    except psycopg.Error:
        result, status = {"error": "Workspace storage is unavailable. Check /health and read back durable state before retrying.",
                          "diagnostic": diagnostics.failure(503,"database_unavailable")}, 503
    handler.reply(status, "application/json; charset=utf-8", json.dumps(result, allow_nan=False).encode())
    return True
