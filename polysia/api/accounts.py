"""Private reads are denied unless the hosting application supplies a scoped peer."""
from functools import partial

from fastapi import APIRouter, HTTPException, Request

from polysia import account_access as access, execution, execution_orders as orders
from polysia.api.boundary import ERRORS, Operation, operation, owner_commit, problem
from polysia.errors import WorkspaceError
from polysia.foundation import connect


router = APIRouter(prefix="/api", route_class=Operation, responses=ERRORS, tags=["Accounts", "Browser"])


@router.get("/send-control", **operation("sendControl", response_model=execution.SendControl))
def send_control(request: Request):
    if not request.app.state.installed:
        raise HTTPException(403)
    with connect() as db:
        return execution.send_control(db)


@router.post("/send-control", **operation("changeSendControl", "save", response_model=execution.SendControl))
def change_send_control(request: Request, body: execution.ChangeSendControl):
    if not request.app.state.installed:
        raise HTTPException(403)
    with connect() as db:
        return execution.change_send_control(db, body, partial(owner_commit, request))


def authorized(request):
    peer = getattr(request.app.state, "account_peer", None)
    if peer is None or not peer.permitted():
        raise HTTPException(403)
    return peer


@router.get("/order-attention", **operation("orderAttention", response_model=access.OrderAttention))
def order_attention(request: Request):
    peer = authorized(request)
    if not request.app.state.installed or not isinstance(peer, access.Provider):
        raise HTTPException(403)
    with connect() as db:
        return peer.attention(db,getattr(request.app.state,"order_host",None))


@router.get("/connections", **operation("connections", response_model=access.Directory))
def connections(request: Request):
    if getattr(request.app.state, "account_peer", None) is None:
        return problem(403, "Private account reads are unavailable.", "account_unsupported")
    peer = authorized(request)
    with connect() as db:
        directory = access.directory(peer, db)
        if isinstance(peer, access.Provider):
            peer.obligations(db, directory)
        if venue := getattr(request.app.state, "order_host", None):
            from polysia import execution_host
            from polysia.foundation import live_profile, order_capability
            if isinstance(venue,execution_host.Host):
                writer = execution_host.writer_session(execution_host.WRITER)
                directory.execution = ("live" if writer and order_capability(db) else "unavailable") if live_profile() else (
                    "isolated" if writer else "disabled")
            directory.order_reviews = []
            directory.receipt_only = []
            for row in directory.accounts:
                if row.status!="readable" or row.paused:
                    continue
                if venue.bound(db,row):
                    directory.order_reviews.append(row.wallet)
                elif isinstance(venue,execution_host.Host) and venue.receipts(db,row):
                    directory.receipt_only.append(row.wallet)
                    directory.order_reviews.append(row.wallet)
        return directory


@router.post("/connect-account", **operation("connectAccount", "save", response_model=access.ConnectionReceipt, limit=1024))
def enroll(request: Request, body: access.ExistingAccount):
    peer = authorized(request)
    if not isinstance(peer, access.Provider) or not request.app.state.installed:
        raise HTTPException(403)
    try:
        return peer.enroll(body, request.state.owner_active, authorize=partial(owner_commit, request, fresh=True))
    except access.ExistingConnection as error:
        return problem(409, "Wallet already connected.", existing_connection=error.operation)


@router.post("/connection", **operation("changeConnection", "save", response_model=access.Access))
def change(request: Request, body: access.Decision):
    peer = authorized(request)
    active = None
    if request.app.state.installed:
        owner = request.app.state.owner
        fresh = body.action != "pause"

        def active():
            return owner.verify(request.headers, fresh=fresh)

        if not active():
            denial = problem(403, "Sign in to the intended workspace with a new owner code.")
            denial.headers["X-PolySia-Installation"] = owner.installation
            return denial
    return access.decide(peer, body, active=active,
                         authorize=partial(owner_commit,request,fresh=body.action!="pause"))


@router.post("/activity-period", **operation("activityPeriod", "private-read", response_model=access.PeriodEvidence))
def activity_period(request: Request, body: access.PeriodSelection):
    peer = authorized(request)
    if not request.app.state.installed or not isinstance(peer,access.Provider):
        raise HTTPException(403)
    subject = access.Subject(**body.model_dump(exclude={"interval"}))
    return peer.read(subject,"history",request.state.owner_active,page=body.interval)


class Panel(access.Subject):
    section: access.Section
    page: access.ledger.HistoryPage | None = None
    more: access.ledger.Continuation | None = None


@router.post("/account-section", **operation("accountSection", "private-read", response_model=access.AccountSection))
def section(request: Request, body: Panel):
    subject = access.Subject(**body.model_dump(exclude={"section","page","more"}))
    peer = authorized(request)
    active = getattr(request.state, "owner_active", None)
    if body.more:
        expected = "history" if body.more.feed=="trades" else "positions"
        if body.page or body.section!=expected or not isinstance(peer, access.Provider):
            raise HTTPException(400)
        return peer.read(subject, body.section, active, more=body.more)
    if body.page:
        if body.section != "history" or not isinstance(peer, access.Provider):
            raise HTTPException(400)
        return peer.read(subject, body.section, active, page=body.page)
    facts = access.read(peer, subject, body.section, active=active)
    if body.section=="funds" and isinstance(peer,access.Provider) and (venue:=getattr(request.app.state,"order_host",None)):
        return orders.with_order_limits(peer,venue,subject,facts,active)
    return facts


@router.post("/allocation-review", **operation("allocationReview", "private-read", response_model=orders.AllocationReview,limit=8192))
def allocation_review(request: Request, body: orders.AllocationRequest):
    peer = authorized(request)
    if not request.app.state.installed or not isinstance(peer, access.Provider):
        raise HTTPException(403)
    try:
        return orders.allocation_review(peer, body, getattr(request.app.state,"order_host",None))
    except ValueError:
        return problem(409, "Check account access, distinct leaders, limits and current saved terms.")


@router.post("/allocation-result", **operation("allocationResult","private-read",response_model=orders.AllocationResult))
def allocation_result(request: Request, body: access.Subject):
    provider = authorized(request)
    if not request.app.state.installed or not isinstance(provider,access.Provider):
        raise HTTPException(403)
    try:
        return orders.allocation_result(provider,body,request.state.owner_active)
    except ValueError:
        return problem(409,"Cannot verify the original decision. Check this account again.")


@router.post("/allocation-resolve", **operation("resolveAllocation","save",response_model=orders.AllocationOutcome))
def resolve_allocation(request: Request, body: orders.ResolveAllocation):
    provider = authorized(request)
    if not request.app.state.installed or not isinstance(provider,access.Provider):
        raise HTTPException(403)
    try:
        return orders.resolve_allocation(provider,body,request.state.owner_active,
                                         authorize=partial(owner_commit,request))
    except ValueError:
        return problem(409,"Cannot verify this request. Check the original account again.")


@router.post("/allocation-confirm", **operation("confirmAllocation","save",response_model=orders.Activated,limit=8192))
def confirm_allocation(request: Request, body: orders.ConfirmAllocation):
    provider = authorized(request)
    venue = getattr(request.app.state,"order_host",None)
    if not request.app.state.installed or not isinstance(provider,access.Provider) or not venue:
        raise HTTPException(403)
    try:
        return orders.activate(provider,venue,body,request.state.owner_active,
                               authorize=partial(owner_commit,request,fresh=True))
    except ValueError:
        return problem(409,"Verify this account, the active order worker and the current allocation.")


def eligible_wallet(provider, venue, draft, terms):
    with connect() as db:
        directory = access.directory(provider,db)
        matches = []
        for row in directory.accounts:
            if row.status!="readable" or row.paused or not venue.bound(db,row):
                continue
            subject = access.Subject(lifetime=directory.lifetime,session=row.session,
                                     wallet=row.wallet,revision=row.revision)
            peer = venue.receiver(subject)
            state, _, grant = execution.immediate_state(db,peer,subject)
            if not state[2] and not state[4] and grant.strategies.get(draft)==terms:
                matches.append(row.wallet)
        return matches[0] if len(matches)==1 else None


def order_operation(request, body, operation):
    provider = authorized(request)
    venue = getattr(request.app.state,"order_host",None)
    if not request.app.state.installed or not venue:
        raise HTTPException(403)
    subject = body if isinstance(body,access.Subject) else body.subject
    try:
        with connect() as db:
            row = access.selected(provider,db,subject)
            readback = operation is orders.report or isinstance(body,orders.ReconcileOrder)
            allowed = getattr(venue,"receipts",venue.bound) if readback else venue.bound
            if row.status!="readable" or row.paused or not allowed(db,row):
                raise HTTPException(403)
        peer = venue.receiver(subject)
        if peer.actor != provider.actor:
            raise HTTPException(403)
        if isinstance(provider,access.Provider) and isinstance(body,orders.ReconcileOrder):
            return operation(peer,body,request.state.owner_active,provider=provider)
        if isinstance(provider, access.Provider) and isinstance(body,orders.OrderRequest):
            if not isinstance(body,orders.OrderApproval) or not orders.saved_approval(body):
                funds = orders.verified_funds(provider,subject,request.state.owner_active,
                    reduction=isinstance(body.instruction,execution.ManualSell))
                return operation(peer,body,request.state.owner_active,corroboration=funds,
                                 authorize=partial(owner_commit, request, fresh=True))
        if operation is orders.report:
            return operation(peer,subject)
        if operation is orders.command:
            return operation(peer,body,request.state.owner_active,
                             authorize=partial(owner_commit,request,fresh=isinstance(body,orders.OrderApproval)))
        return operation(peer,body,request.state.owner_active)
    except orders.UnknownOutcome:
        return problem(503,"Command outcome unknown. Check the original instruction.",unknown=True)
    except execution.Withheld as error:
        if str(error) in execution.EXIT_HOLDS:
            return problem(409,str(error))
        return problem(409,"The order, limits or account changed. Read the original account before retrying.")
    except (ValueError,WorkspaceError):
        return problem(409,"The order, limits or account changed. Read the original account before retrying.")
    except (ConnectionError,TimeoutError):
        return problem(503,"Venue unavailable. Check the original order.",unknown=operation is orders.command)


@router.post("/orders", **operation("orders","private-read",response_model=orders.OrderBook))
def order_book(request: Request, body: access.Subject):
    return order_operation(request,body,orders.report)


@router.post("/order-review", **operation("orderReview","private-read",response_model=orders.OrderReview))
def order_review(request: Request, body: orders.OrderRequest):
    return order_operation(request,body,orders.proposal)


@router.post("/order-approve", **operation("orderApprove","save",response_model=orders.OrderBook))
def approve_order(request: Request, body: orders.OrderApproval):
    return order_operation(request,body,orders.command)


@router.post("/order-control", **operation("orderControl","save",response_model=orders.OrderBook))
def control_order(request: Request, body: orders.RestrictOrders | orders.ReconcileOrder | orders.RetireApproval | orders.CancelOrder):
    return order_operation(request,body,orders.command)
