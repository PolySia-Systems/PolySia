"""Private, independent Shadow run operations."""

from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Query
from pydantic import Field, WithJsonSchema, model_validator

from polysia import foundation, shadow, shadow_directory, shadow_store
from polysia.api.boundary import ERRORS, Operation, external, operation
from polysia.errors import Failure, WorkspaceError
from polysia.value_types import Identifier, ObservationId, SavedRevision, Strict
from polysia.shadow_cycle import control
from polysia.shadow_period import bounds
from polysia.shadow_store import RunMissing, activate_draft, subscribe

router = APIRouter(prefix="/api", route_class=Operation, responses=ERRORS, tags=["Independent","Browser"])
Cursor = Annotated[str, Field(pattern=r"^[1-9][0-9]{0,18}:[a-f0-9-]{36}$", max_length=60)]
Day = Annotated[str, Field(json_schema_extra={"format": "date"})]
RUN = "independent-run.schema.json"


class Page(Strict):
    cursor: Cursor = None


class Run(Strict):
    run: Identifier


class Export(Run):
    first: Annotated[Day, Field(alias="from")] = None
    through: Day = None

    @model_validator(mode="after")
    def dates(self):
        if self.first is not None or self.through is not None:
            bounds(self.first, self.through)
        return self


class Holder(Strict):
    target: Identifier
    mode: Literal["independent", "joint_shadow_forward"]
    slots: Literal[1, 2]
    last_poll_ms: int | None


class Readers(Strict):
    workspace: str
    observed_ms: int
    limit: Literal[shadow_store.READER_LIMIT]
    occupied: Annotated[int, Field(ge=0, le=shadow_store.READER_LIMIT)]
    holders: Annotated[list[Holder], Field(max_length=shadow_store.READER_LIMIT)]


@router.get("/supervision", **operation("supervision", response_model=Readers))
def supervision():
    import os
    with foundation.connect() as db:
        return dict(workspace=os.environ["POLYSIA_ENVIRONMENT_NAME"], **shadow_store.reader_snapshot(db))


class Activation(Strict):
    review: ObservationId
    draft: Identifier
    revision: SavedRevision


class RunControl(Run):
    control_version: ObservationId


class RunReceipt(RunControl):
    outcome: Literal["committed", "unchanged"]
    current: Annotated[dict, WithJsonSchema({"$ref": RUN})] | None


@router.get("/runs", **operation("runs", responses=external("run-directory-v1.schema.json")))
def runs(query: Annotated[Page, Query()]):
    return shadow_directory.run_page(query.model_dump(exclude_none=True))


@router.get("/run", **operation("run", responses=external(RUN)))
def status(query: Annotated[Run, Query()]):
    return shadow.report(UUID(query.run))


@router.get(
    "/run-export",
    **operation("runExport", responses=external("independent-export.schema.json", "independent-period.schema.json"))
)
def export(query: Annotated[Export, Query()]):
    dates = (query.first, query.through) if query.first else None
    return shadow.report(UUID(query.run), export=True, dates=dates)


@router.post("/activate", **operation("activate", "activate", response_model=Run))
def activate(body: Activation):
    try:
        return {"run": str(activate_draft(body.draft, body.revision, review=body.review))}
    except ValueError as exc:
        raise WorkspaceError(Failure.CONFLICT, "Check the saved draft revision before activation.") from exc


def change(body, action):
    run_id = UUID(body.run)
    try:
        if action in ("supervise", "unsupervise"):
            version = subscribe(run_id, action == "supervise", expected=body.control_version, receipt=True)
        else:
            version = control(run_id, action, public_only=True, expected=body.control_version, receipt=True)
    except RunMissing:
        raise
    except shadow_store.ReaderLimit as exc:
        raise WorkspaceError(Failure.CONFLICT, str(exc), 'reader_limit') from exc
    except ValueError as exc:
        raise WorkspaceError(
            Failure.CONFLICT, "Review the run source, controls and holds before continuing."
        ) from exc
    try:
        current = shadow.report(run_id)
    except Exception:
        current = None
    return RunReceipt(
        run=body.run,
        control_version=version,
        current=current,
        outcome="unchanged" if version == body.control_version else "committed",
    )


@router.post("/pause", **operation("pause", "control", response_model=RunReceipt))
def pause(body: RunControl):
    return change(body, "pause")


@router.post("/resume", **operation("resume", "control", response_model=RunReceipt))
def resume(body: RunControl):
    return change(body, "resume")


@router.post("/supervise", **operation("supervise", "control", response_model=RunReceipt))
def supervise(body: RunControl):
    return change(body, "supervise")


@router.post("/unsupervise", **operation("unsupervise", "control", response_model=RunReceipt))
def unsupervise(body: RunControl):
    return change(body, "unsupervise")
