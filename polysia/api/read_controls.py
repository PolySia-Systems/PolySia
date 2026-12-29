"""Operator-scoped changes and redacted inspection of actual egress admission."""
from typing import Annotated
from fastapi import APIRouter, Header, HTTPException, Request
from contextlib import nullcontext

from polysia import read_limits as limits
from polysia.api.boundary import ERRORS, Operation, operation, owner_commit
from polysia.read_operator import authorized

router = APIRouter(prefix="/api", route_class=Operation, responses=ERRORS, tags=["Operations", "Browser"])
Proof = Annotated[str, Header(alias="X-PolySia-Tab", pattern="^[a-f0-9-]{36}$")]


@router.get("/read-limits", **operation("readLimits", response_model=limits.ReadStatus))
def inspect(proof: Proof = None):
    return limits.inspect(lambda lifetime: authorized(proof, lifetime))


def decide(proof, body, commit, authorize=nullcontext):
    try:
        return limits.change(body, lambda lifetime: authorized(proof, lifetime), commit=commit, authorize=authorize)
    except PermissionError:
        raise HTTPException(403) from None


@router.post("/read-preview", **operation("previewLimits", "preview", response_model=limits.LimitReceipt))
def preview(body: limits.ReadChange, proof: Proof = None):
    return decide(proof, body, False)


@router.post("/read-apply", **operation("applyLimits", "save", response_model=limits.LimitReceipt))
def apply(request: Request, body: limits.ReadChange, proof: Proof = None):
    return decide(proof, body, True, lambda: owner_commit(request, fresh=True))
