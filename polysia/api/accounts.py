"""Private reads are denied unless the hosting application supplies a scoped peer."""
from fastapi import APIRouter, HTTPException, Request

from polysia import account_access as access
from polysia.api.boundary import ERRORS, Operation, operation, problem
from polysia.foundation import connect


router = APIRouter(prefix="/api", route_class=Operation, responses=ERRORS, tags=["Accounts", "Browser"])


def authorized(request):
    peer = getattr(request.app.state, "account_peer", None)
    if peer is None or not peer.permitted():
        raise HTTPException(403)
    return peer


@router.get("/connections", **operation("connections", response_model=access.Directory))
def connections(request: Request):
    if getattr(request.app.state, "account_peer", None) is None:
        return problem(403, "Private account reads are unavailable.", "account_unsupported")
    peer = authorized(request)
    with connect() as db:
        return access.directory(peer, db)


@router.post("/connection", **operation("changeConnection", "save", response_model=access.Access))
def change(request: Request, body: access.Decision):
    return access.decide(authorized(request), body)


class Panel(access.Subject):
    section: access.Section


@router.post("/account-section", **operation("accountSection", "private-read", response_model=access.AccountSection))
def section(request: Request, body: Panel):
    subject = access.Subject(**body.model_dump(exclude={"section"}))
    return access.read(authorized(request), subject, body.section)
