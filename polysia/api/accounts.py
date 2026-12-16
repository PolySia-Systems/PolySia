"""Private reads are denied unless the hosting application supplies a scoped peer."""
from typing import Annotated

from pydantic import Field
from fastapi import APIRouter, HTTPException, Query, Request

from polysia import account_access as access
from polysia.api.boundary import ERRORS, Operation, operation
from polysia.foundation import connect


router = APIRouter(prefix="/api", route_class=Operation, responses=ERRORS, tags=["Accounts", "Browser"])


def authorized(request):
    peer = getattr(request.app.state, "account_peer", None)
    if peer is None or not peer.permitted():
        raise HTTPException(403)
    return peer


@router.get("/connections", **operation("connections", response_model=access.Directory))
def connections(request: Request):
    peer = authorized(request)
    with connect() as db:
        return access.directory(peer, db)


@router.post("/connection", **operation("changeConnection", "save", response_model=access.Access))
def change(request: Request, body: access.Decision):
    return access.decide(authorized(request), body)


class Panel(access.Subject):
    revision: Annotated[str, Field(pattern=r'^[1-9][0-9]{0,9}$')]
    section: access.Section


@router.get("/account-section", **operation("accountSection", response_model=access.AccountSection))
def section(request: Request, query: Annotated[Panel, Query()]):
    subject = access.Subject(**query.model_dump(exclude={"section","revision"}), revision=int(query.revision))
    return access.read(authorized(request), subject, query.section)
