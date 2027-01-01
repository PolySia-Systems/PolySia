"""Enforce framing and map safe failures once for each matched operation."""

import asyncio
from contextlib import contextmanager
from http import HTTPStatus
import re
from time import monotonic
from typing import Annotated, Literal
from urllib.parse import parse_qsl

from fastapi import HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, PlainTextResponse
from fastapi.routing import APIRoute
import psycopg
from pydantic import Field
from starlette.requests import ClientDisconnect

from polysia import diagnostics
from polysia.errors import EngineUnavailable, MatchConflict, MatchInterrupted, MatchCapacity, Failure, WorkspaceError, decode, unique_pairs
from polysia.value_types import Identifier, Strict
from polysia.errors import RunMissing
from polysia.errors import SharedAccountMissing


class Diagnostic(Strict):
    scope: Annotated[str, Field(pattern="^[a-zA-Z][a-zA-Z0-9_-]{0,62}$")]
    reason: Literal[*diagnostics.ACTIONS.keys()]
    observed_at: Annotated[str, Field(json_schema_extra={"format": "date-time"})]
    reference: Annotated[str, Field(pattern="^[0-9a-f]{32}$")]
    release: Annotated[str, Field(pattern="^[0-9a-f]{40}$")] = None
    next_action: Annotated[str, Field(min_length=1, max_length=256)]
    telemetry: Literal["degraded"] = None


class Problem(Strict):
    error: Annotated[str, Field(min_length=1, max_length=1024)]
    diagnostic: Diagnostic
    outcome: Literal["refused", "unknown"]
    existing_connection: Identifier = None


STATUS = {
    Failure.INVALID: 400,
    Failure.CONFLICT: 409,
    Failure.ABSENT: 404,
    Failure.UNAVAILABLE: 503,
    Failure.INCOMPATIBLE: 502,
    Failure.UNCERTAIN: 503,
}
HOST = re.compile(r"(?:localhost|127\.0\.0\.1|\[::1\])(?::([0-9]{1,5}))?", re.I | re.ASCII)


def problem(status, message, reason=None, *, unknown=False, existing_connection=None):
    data = Problem(
        error=message,
        diagnostic=diagnostics.failure(status, reason),
        outcome="unknown" if unknown else "refused",
        **({"existing_connection": existing_connection} if existing_connection else {}),
    )
    return JSONResponse(data.model_dump(exclude_unset=True), status_code=status)


def finish(response, started):
    diagnostics.http_result(response.status_code)
    response.headers["Server-Timing"] = f"app;dur={(monotonic() - started) * 1000:.3f}"
    response.headers["X-PolySia-Reference"] = diagnostics.reference()
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers.setdefault("Cache-Control", "no-store")
    return response


async def unmatched(request, error):
    with diagnostics.operation("request", "other"):
        if error.status_code == 404 and not request.scope["path"].startswith("/api/"):
            return finish(PlainTextResponse("Page not found.", 404), monotonic())
        return finish(problem(error.status_code, HTTPStatus(error.status_code).phrase), monotonic())


class CheckedRequest(Request):
    """Give the framework the same object admitted by the bounded wire check."""

    async def json(self):
        return self.document


_PRIVATE_TEXT = re.compile(r"(?:0x)?[0-9a-f]{64}|(?:private[_ -]?key|passphrase|api[_ -]?secret)\s*[:=]", re.I)


def check_public_fields(fields):
    # Validate submitted free text only. Typed transaction hashes, cursors,
    # proof references and protected credential inputs follow different contracts.
    for field in ("term", "name", "label", "note", "notes", "address", "reason", "search"):
        value = fields.get(field)
        if isinstance(value, str) and _PRIVATE_TEXT.search(value):
            raise HTTPException(400)


async def guard(request: CheckedRequest, limit):
    headers = request.headers
    hosts = headers.getlist("host")
    host = hosts[0].lower() if len(hosts) == 1 else ""
    match = HOST.fullmatch(host)
    if not match or match[1] and not 1 <= int(match[1]) <= 65535:
        raise HTTPException(403)
    for name in (
        "origin",
        "content-type",
        "content-length",
        "x-polysia-tab",
        "x-polysia-position-identity",
        "x-polysia-entry-illustrations",
    ):
        if len(headers.getlist(name)) > 1:
            raise HTTPException(400)
    if "transfer-encoding" in headers or "content-encoding" in headers:
        raise HTTPException(400)
    query = request.scope["query_string"]
    if len(request.scope["raw_path"]) + len(query) + bool(query) > 8192:
        raise HTTPException(414)
    if request.scope["path"] == "/" and request.method == "GET":
        # Browser history includes the active tool in addition to ranking page state.
        query = b""
    try:
        if re.search(rb"%(?![0-9a-fA-F]{2})", query):
            raise ValueError
        fields = unique_pairs(
            parse_qsl(query.decode("ascii"), keep_blank_values=True, errors="strict", max_num_fields=5)
        )
    except ValueError:
        raise HTTPException(400) from None
    length = headers.get("content-length")
    if request.method == "GET":
        if length not in (None, "0"):
            raise HTTPException(400)
        check_public_fields(fields)
        return fields
    if headers.get("origin", "").lower() != "http://" + host:
        raise HTTPException(403)
    if query or not re.fullmatch("[0-9]{1,6}", length or ""):
        raise HTTPException(400)
    if limit == 0:
        if length != "0":
            raise HTTPException(400)
        return {}
    if not re.fullmatch(
        r'application/json(?:\s*;\s*charset="?utf-8"?)?', headers.get("content-type", ""), re.I
    ):
        raise HTTPException(415)
    if not 1 <= int(length) <= limit:
        raise HTTPException(413)
    try:
        body = await request.body()
        if len(body) != int(length):
            raise ValueError
        obj = decode(body.decode("utf-8"))
        if not isinstance(obj, dict):
            raise ValueError
        check_public_fields(obj)
        request.document = obj
    except ValueError, RecursionError, ClientDisconnect:
        raise HTTPException(400) from None
    return {}


class Operation(APIRoute):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        meta = self.openapi_extra or {}
        self.limit = meta.get("x-body-limit", 4096)
        self.response_model_exclude_unset = True

    def get_route_handler(self):
        self.response_model_exclude_unset = True
        handle = super().get_route_handler()
        scope = self.operation_id or "other"
        diagnostics.register_scope(scope)

        async def route(request: Request):
            started = monotonic()
            with diagnostics.operation("request", scope):

                async def receive():
                    try:
                        async with asyncio.timeout(4):
                            return await request.receive()
                    except TimeoutError:
                        raise HTTPException(408) from None

                bounded = CheckedRequest(request.scope, receive)
                try:
                    query = await guard(bounded, self.limit)
                    if query and not self.dependant.query_params:
                        raise HTTPException(400)
                    access = request.app.state.owner
                    protected = self.include_in_schema and scope not in ("health", "signIn")
                    if request.app.state.installed and protected:
                        fresh = scope in ("prepareBackup", "requestRelease", "connectAccount", "orderApprove",
                                          "confirmAllocation","requestLiveConnection","finishLiveConnection")
                        if not access or not access.verify(request.headers, fresh=fresh):
                            response = problem(403, "Sign in to the intended workspace with a new owner code.")
                            if access:
                                response.headers["X-PolySia-Installation"] = access.installation
                            return finish(response, started)
                        request.state.owner_active = lambda: access.verify(request.headers, fresh=fresh)
                    response = await handle(bounded)
                    self_exit = (scope == "endOwnerSession" and response.status_code == 200
                                 and getattr(request.state, "ended_current", False))
                    if (request.app.state.installed and protected and scope != "signOut"
                            and not self_exit and not request.state.owner_active()):
                        if scope == "prepareBackup" and hasattr(response, "resources"):
                            response.resources.close()
                        response = problem(403, "Owner access ended. Check the original workspace.", unknown=True)
                        response.headers["X-PolySia-Installation"] = access.installation
                    if scope == "health" and access:
                        response.headers["X-PolySia-Installation"] = access.installation
                except HTTPException as error:
                    if error.status_code == 404 and not self.include_in_schema:
                        response = PlainTextResponse("Page not found.", 404)
                    else:
                        response = problem(error.status_code, HTTPStatus(error.status_code).phrase)
                        if error.status_code == 403 and getattr(request.state,"owner_denied",False):
                            response.headers["X-PolySia-Installation"] = request.app.state.owner.installation
                except RequestValidationError:
                    response = problem(400, "Check the request fields and values.")
                except RunMissing, SharedAccountMissing:
                    response = problem(404, "The selected run or account was not found.")
                except EngineUnavailable as error:
                    response = problem(503, str(error), "matching_unavailable", unknown=True)
                except (MatchConflict, MatchInterrupted, MatchCapacity):
                    response = problem(503, "Simulation held. Read back the original reservation and reconcile.", unknown=True)
                except WorkspaceError as error:
                    response = problem(
                        STATUS[error.kind], str(error), error.reason, unknown=error.kind is Failure.UNCERTAIN
                    )
                except psycopg.Error:
                    response = problem(
                        503,
                        "Workspace storage unavailable. Read back saved state.",
                        "database_unavailable",
                        unknown=True,
                    )
                except Exception:
                    response = problem(
                        500, "Request interrupted. Read back saved state before retrying.", unknown=True
                    )
                return finish(response, started)

        return route


@contextmanager
def owner_commit(request, *, fresh=False, write=False):
    """Serialize a short final commit with sign-out and protected host revocation."""
    if request.app.state.installed:
        from polysia.api.owner import locked
        access = request.app.state.owner
        with locked(access.directory, write=write) as state:
            if not access.verify(request.headers, fresh=fresh):
                request.state.owner_denied = True
                raise HTTPException(403)
            yield state
    else:
        yield


def operation(identity, effect="read", *, limit=None, response_model=None, **extra):
    metadata = {
        "x-effect": effect,
        "x-access": "loopback" if effect in ("read", "capture") else "same-origin",
    }
    if limit is not None:
        metadata.update({"x-body-limit": limit})
    return dict(
        operation_id=identity,
        openapi_extra=metadata,
        response_model=response_model,
        response_model_exclude_unset=True,
        **extra,
    )


ERRORS = {
    code: {"model": Problem, "description": HTTPStatus(code).phrase}
    for code in (400, 403, 404, 405, 408, 409, 413, 414, 415, 500, 502, 503)
}


def external(*resources):
    schemas = [{"$ref": resource} for resource in resources]
    schema = schemas[0] if len(schemas) == 1 else {"anyOf": schemas}
    return {200: {"content": {"application/json": {"schema": schema}}}}
