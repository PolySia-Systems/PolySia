"""One local ASGI application for the installed workspace and detached core."""

import asyncio
import os
from contextlib import asynccontextmanager
from functools import partial
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, FastAPI, Request, Response, HTTPException as Refusal
from pydantic import Field
from starlette.exceptions import HTTPException

from polysia.backup_contract import MAX_BYTES as WEB_BACKUP_LIMIT
from polysia import (
    backup_web,
    diagnostics,
    discovery_data,
    discovery_workspace,
    foundation,
    graphical,
    perps,
    public_http,
    public_sdk,
    release_request,
)
from polysia.api import accounts, models, owner, read_controls, research, runs, shared, wallets
from polysia import shadow_match_worker
from polysia.errors import EngineUnavailable
from polysia.api.boundary import Diagnostic, ERRORS, Operation, operation, owner_commit, unmatched
from polysia.initialize import initialize_schema
from polysia.value_types import Strict


class Packages(Strict):
    engine: Annotated[str | None, Field(alias="nautilus-trader")]
    sdk: Annotated[str | None, Field(alias="polymarket-client")]


class Release(Strict):
    version: owner.Version | None = None
    source_revision: str | None
    packages: Packages


class Health(Strict):
    application: Literal["polysia"]
    environment: str | None
    mode: Literal["shadow","live"]
    live_enabled: bool
    python: str
    release: Release
    diagnostic: Diagnostic
    core_ready: bool = False
    matching: Literal["available", "unavailable"] = "unavailable"


class Ready(Health):
    ready: Literal[True]
    database: str | None
    schema_version: Annotated[int, Field(alias="schema")]


class Unready(Health):
    ready: Literal[False]
    database: str | None = None
    schema_version: Annotated[int | None, Field(alias="schema")] = None
    error: Literal[
        "runtime_package_missing", "matching_unavailable", "schema_missing", "schema_incompatible",
        "schema_mismatch", "schema_uninitialized", "database_unavailable",
    ]
    components: list[str] = None


class ReleaseRequest(Strict):
    id: Annotated[str, Field(pattern="^[a-f0-9]{32}$")]


class Channel(Strict):
    status: Literal["available", "unavailable", "current", "incompatible", "withdrawn", "rolled_back", "stale"]
    checked: int | None = None


class Unconfigured(Strict):
    channel: Channel | None = None
    phase: Literal["unconfigured"]


class ReleaseNotice(ReleaseRequest):
    version: owner.Version | None = None
    target: Annotated[str, Field(pattern="^[a-f0-9]{40}$")]
    detail: str


class Notice(ReleaseNotice):
    channel: Channel | None = None
    holds: list[Literal["shadow","execution"]]
    phase: Literal[*release_request.HOST_PHASES, "requested"]


class AcceptedRequest(ReleaseNotice):
    phase: Literal["requested", "applying", "verified"]


operations = APIRouter(route_class=Operation, responses=ERRORS, tags=["Browser"])
assets = APIRouter(route_class=Operation, include_in_schema=False)


@operations.post("/api/sign-in", **operation("signIn", "save", response_model=owner.SignedIn, limit=256))
async def sign_in(request: Request, body: owner.SignIn):
    access = request.app.state.owner
    result = access and access.sign_in(body, request.headers["host"])
    if not result:
        raise Refusal(403)
    return result


@operations.get("/api/owner-sessions", **operation("ownerSessions", response_model=owner.ActiveSessions))
async def owner_sessions(request: Request):
    if not request.app.state.installed or not request.app.state.owner:
        raise Refusal(403)
    with owner_commit(request):
        result = request.app.state.owner.active_sessions(request.headers)
        if not result:
            raise Refusal(403)
        return result


@operations.post("/api/end-session", **operation("endOwnerSession", "save",
                                                 response_model=owner.SignedOut, limit=128))
async def end_session(request: Request, body: owner.SessionTarget):
    if not request.app.state.installed or not request.app.state.owner:
        raise Refusal(403)
    pending = None
    with owner_commit(request, write=True) as state:
        entry = state.get("connection")
        if entry and entry.get("initiator") == body.reference:
            pending = accounts.host.SigningRequest.model_validate(entry["request"])
        if not request.app.state.owner.end_session(request.headers, body):
            raise Refusal(409)
        if pending:
            state.pop("connection")
        request.state.ended_current = body.current
    if pending:
        accounts.host.cancel_connection(pending)
    return owner.SignedOut(signed_out=True)


@operations.post("/api/sign-out", **operation("signOut", "save", response_model=owner.SignedOut, limit=0))
async def sign_out(request: Request):
    if not request.app.state.owner:
        raise Refusal(403)
    request.app.state.owner.sign_out()
    return owner.SignedOut(signed_out=True)


@operations.get(
    "/health", **operation("health", responses={200: {"model": Ready}, 503: {"model": Unready}})
)
async def health(response: Response):
    state = await asyncio.to_thread(foundation.status)
    shadow_match_worker.observe_supervisor(state.get("error") == "matching_unavailable")
    try:
        shadow_match_worker.capability()
        state["matching"] = "available"
    except EngineUnavailable:
        state["matching"] = "unavailable"
        if state["ready"]:
            state.update(ready=False, error="matching_unavailable")
    details = dict(state, diagnostic=diagnostics.health_observation(state))
    if not state["ready"]:
        response.status_code = 503
    model = Ready if state["ready"] else Unready
    return model(**details).model_dump(by_alias=True, exclude_unset=True)


class Restriction(Strict):
    workspace: str
    subject: Literal["server_egress"]
    source: Literal["Polymarket geoblock"]
    observed_at: models.Instant
    checked_at: models.Instant
    valid_seconds: Literal[public_http.RESTRICTION_SECONDS]
    stale: bool
    country: Annotated[str, Field(pattern="^[A-Z]{2}$")]
    region: Annotated[str, Field(pattern="^[A-Za-z0-9 -]{1,40}$")] | None
    blocked: bool


@operations.get("/api/restriction", **operation("restriction", response_model=Restriction))
def restriction(refresh: Literal["1"] = None):
    from datetime import UTC, datetime
    target = os.environ["POLYSIA_ENVIRONMENT_NAME"]
    result = discovery_data.public_read(("restriction", target), public_http.restriction,
                                        source="Polymarket geoblock", provider="restriction", freshness=public_http.RESTRICTION_SECONDS,
                                        reusable=lambda _: not refresh)
    return dict(result, workspace=target, subject="server_egress", valid_seconds=public_http.RESTRICTION_SECONDS,
                checked_at=datetime.now(UTC).isoformat())


class Incident(Strict):
    category: Literal["worker","application","storage","orders","access","maintenance","backup"]
    active: bool
    since: int
    reference: Annotated[str, Field(pattern="^[a-f0-9]{32}$")]
    result: Literal["pending","unknown","accepted","failed"]
    acknowledged: bool


class AlertStatus(Strict):
    mode: Literal["off","enabled","unverified"]
    destination: Annotated[str, Field(pattern="^[0-9]{3}$")] | None = None
    observed: int | None = None
    events: Annotated[list[Incident], Field(max_length=7)]


def alert_status(installation):
    import json
    from time import time
    try:
        with (release_request.ROOT/"state"/"alerts.json").open("rb") as stream:
            payload = json.loads(stream.read(4097))
        identity = payload.pop("installation")
        status = AlertStatus.model_validate(payload)
        if status.mode=="off" and identity is None and not status.events:
            return status
        if status.mode=="enabled" and identity==installation and 0<=time()-status.observed<180:
            return status
    except FileNotFoundError:
        return AlertStatus(mode="off",events=[])
    except (OSError,ValueError,TypeError,KeyError,AttributeError,RecursionError):
        pass
    return AlertStatus(mode="unverified",events=[])


class RecentDiagnostics(Strict):
    notification_valid_ms: Annotated[int, Field(ge=0, le=30000)]
    notifications: AlertStatus
    entries: list[Diagnostic]
    truncated: bool
    degraded: bool


@operations.get("/api/diagnostics", **operation("recentDiagnostics", response_model=RecentDiagnostics))
def recent_diagnostics(request: Request):
    if not request.app.state.installed:
        raise Refusal(403)
    from time import time
    status = alert_status(request.app.state.owner.installation)
    # Bound client display by the remaining age of the host observation.
    remaining = 30000
    if status.mode == "enabled":
        remaining = max(0, min(remaining, int((status.observed + 180 - time()) * 1000)))
    return dict(diagnostics.recent(), notifications=status, notification_valid_ms=remaining)


@operations.get("/api/host", **operation("hostObservation", response_model=owner.HostObservation))
def host_observation(request: Request):
    if not request.app.state.installed:
        raise Refusal(403)
    return owner.host_observation(request.app.state.owner.installation)


def maintenance_holds():
    with foundation.connect() as db:
        return release_request.maintenance_holds(db)


@operations.get("/api/release-status", response_model_exclude_none=True,
                **operation("releaseStatus", response_model=Notice | Unconfigured))
def release_status():
    data = release_request.notice()
    data["channel"] = release_request.channel()
    if data["phase"]=="unconfigured":
        return data
    return dict(data,holds=maintenance_holds() if data["phase"]=="staged" else [])


@operations.post("/api/check-stable", **operation("checkStable", "save", response_model=Literal["recent","requested"], limit=0))
def check_stable(request: Request):
    return release_request.check_stable(partial(owner_commit, request, fresh=True))


@operations.post("/api/release-request", **operation("requestRelease", "save", response_model=AcceptedRequest))
def request_release(body: ReleaseRequest, request: Request):
    return release_request.request(body.model_dump(), check=maintenance_holds,
                                   authorize=partial(owner_commit, request, fresh=True))


@operations.post(
    "/operations/backup",
    **operation(
        "prepareBackup",
        "transfer",
        limit=0,
        response_class=Response,
        responses={
            200: {
                "headers": {
                    "X-Backup-SHA256": {
                        "required": True,
                        "schema": {"type": "string", "pattern": "^[a-f0-9]{64}$"},
                    },
                    "Content-Length": {
                        "required": True,
                        "schema": {"type": "integer", "minimum": 1, "exclusiveMaximum": WEB_BACKUP_LIMIT},
                    },
                    "X-Backup-Capacity-Warning": {"schema": {"type": "string"}},
                    "Content-Disposition": {"required": True, "schema": {"type": "string"}},
                    "Cache-Control": {
                        "required": True,
                        "schema": {"type": "string", "const": "private, no-store"},
                    },
                },
                "content": {"application/octet-stream": {"schema": {"type": "string", "format": "binary"}}},
            }
        },
    ),
)
def backup():
    return backup_web.download()


def appearance():
    return discovery_workspace.initial_appearance


@assets.get("/")
def entry(request: Request, palette=Depends(appearance)):
    return graphical.asset_response("/", request.app.state.assets, appearance=palette)


@assets.get("/notices.txt")
@assets.get("/assets/{filename}")
def asset(request: Request, filename: str = ""):
    return graphical.asset_response(
        request.scope["path"],
        request.app.state.assets,
        appearance=None,
        if_none_match=request.headers.get("if-none-match"),
    )


def public_provider(request: Request):
    return request.app.state.provider


async def providers(request: Request, factory=Depends(public_provider)):
    connection = public_sdk.current.set(getattr(request.app.state, "public", None))
    sdk = discovery_data.sdk_factory.set(factory)
    client = perps.current.set(getattr(request.app.state, "perps", None))
    try:
        yield
    finally:
        public_sdk.current.reset(connection)
        perps.current.reset(client)
        discovery_data.sdk_factory.reset(sdk)


def installation():
    # Startup must identify the database while the updater fences all normal work.
    # Like health, this one read cannot perform a workspace operation.
    with foundation.database() as db:
        db.execute("SET TRANSACTION READ ONLY")
        return foundation.database_instance(db).replace("-", "")


def application(*, installed=False, provider=None, assets_root=graphical.ROOT, sample=False):
    @asynccontextmanager
    async def lifespan(app):
        sinks = ()
        if installed:
            from polysia.monitoring import enable

            sinks = enable("polysia-app")
            await asyncio.to_thread(initialize_schema)
            app.state.owner = owner.Owner(await asyncio.to_thread(installation))
            from polysia.lifetime import fixture_environment
            from polysia.execution_host import installed as order_host
            from polysia.execution_recovery import maintenance_receipt
            if not sample and not fixture_environment(os.environ):
                app.state.order_host = order_host()
                app.state.account_peer = accounts.access.Provider(
                    fence=accounts.execution.restrict_connection, clearance=maintenance_receipt,
                    health=app.state.owner.directory/"read-grants")
        app.state.public = (asyncio.get_running_loop(), public_sdk.public_client()) if installed else None
        app.state.perps = perps.PublicPerps() if provider is None and not sample else None
        try:
            yield
        finally:
            account_peer = getattr(app.state, "account_peer", None)
            if isinstance(account_peer, accounts.access.Provider):
                account_peer.close()
            if app.state.public:
                await app.state.public[1].close()
            if app.state.perps:
                await app.state.perps.client.aclose()
            if installed:
                shadow_match_worker.shutdown()
                diagnostics.flush_before_exit(sinks or (), timeout=3)

    app = FastAPI(
        title="PolySia",
        version="1",
        lifespan=lifespan,
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
        redirect_slashes=False,
        exception_handlers={HTTPException: unmatched},
    )
    app.state.provider = provider
    app.state.installed = installed
    app.state.owner = None
    app.state.assets = assets_root
    bindings, identities = set(), set()

    def include(router, **options):
        for route in router.routes:
            for method in route.methods:
                address = method, route.path
                if address in bindings or route.include_in_schema and route.operation_id in identities:
                    raise ValueError(f"Duplicate operation: {method} {route.path}")
                bindings.add(address)
                identities.add(route.operation_id)
        app.include_router(router, **options)

    include(assets)

    async def isolated(request: Request):
        if request.scope["endpoint"] not in (research.board, research.workspace, research.entry_example):
            raise Refusal(404)

    include(research.router, dependencies=[Depends(isolated if sample else providers)])
    if not sample:
        include(wallets.router, dependencies=[Depends(providers)])
        include(accounts.router)
        include(runs.router)
        include(shared.router)
        include(read_controls.router)
        include(operations)
    return app


def installed():
    return application(installed=True)
