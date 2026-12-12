"""Single-operator Shadow controls, reached through the workspace's loopback boundary."""

from uuid import UUID

from polysia.shadow import report
from polysia.shadow_cycle import control
from polysia.shadow_directory import read_page
from polysia.foundation import connect
from polysia.shadow_store import activate_draft, subscribe
from polysia.workspace_http import WorkspaceError

ROUTES = {"runs": "GET", "run": "GET", "run-export": "GET", "activate": "POST",
          "pause": "POST", "resume": "POST", "supervise": "POST", "unsupervise": "POST"}


def identifier(value):
    try:
        return UUID(str(value))
    except (TypeError, ValueError):
        raise WorkspaceError(400, "Invalid draft or run identifier.")


def summary(run_id, config, state):
    return {"id":str(run_id), "name":(config.get("draft") or {}).get("name") or "Replay",
            "source":config["source"], "leader":config["leader"], "paused":state["paused"],
            "gap":state["gap"], "started_ms":config["start_ms"], "last_poll_ms":state["last_poll_ms"]}


def run_page(fields):
    if set(fields) - {"cursor"}:
        raise WorkspaceError(400, "The run directory accepts one continuation cursor.")
    try:
        rows, following = read_page(fields.get("cursor"))
    except ValueError as exc:
        raise WorkspaceError(400, "Invalid run directory cursor.") from exc
    return {"runs":[summary(*row) for row in rows], "next_cursor":following}


def dispatch(name, fields):
    if name == "runs":
        return run_page(fields)
    if name == "activate":
        if set(fields) != {"draft","revision"} or type(fields["revision"]) is not int or fields["revision"] < 1:
            raise WorkspaceError(400,"Select a saved draft revision.")
        draft_id = identifier(fields["draft"])
        try:
            run = activate_draft(str(draft_id), fields["revision"])
        except ValueError as exc:
            raise WorkspaceError(409,str(exc))
        return {"run":str(run)}
    dates = None
    if name == "run-export" and set(fields) == {"run","from","through"}:
        dates = (fields["from"], fields["through"])
        from polysia.shadow_period import bounds
        try:
            bounds(*dates)
        except ValueError as exc:
            raise WorkspaceError(400, str(exc)) from exc
    elif set(fields) != {"run"}:
        raise WorkspaceError(400,"One Shadow run identifier is required.")
    run = identifier(fields["run"])
    if name in ("supervise", "unsupervise"):
        # Keep the HTTP missing-run response without constructing its full report twice.
        with connect() as db:
            if not db.execute("SELECT 1 FROM shadow_runs WHERE id=%s", (run,)).fetchone():
                raise WorkspaceError(404, "Shadow run not found")
        try:
            subscribe(run, name == "supervise")
            return report(run)
        except ValueError as exc:
            raise WorkspaceError(409, str(exc)) from exc
    try:
        result = report(run, export=name == "run-export", dates=dates)
    except ValueError as exc:
        raise WorkspaceError(404, str(exc)) from exc
    try:
        if name in ("pause","resume"):
            if result["config"]["source"] != "public":
                raise WorkspaceError(409,"Use the explicit replay clock in the operator command for replay runs.")
            control(run,name)
            result = report(run)
        return result
    except ValueError as exc:
        raise WorkspaceError(409, str(exc)) from exc
