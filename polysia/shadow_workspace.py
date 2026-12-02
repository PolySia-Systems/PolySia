"""Single-operator Shadow controls, reached through the workspace's loopback boundary."""

from uuid import UUID

from polysia.discovery_data import DiscoveryError
from polysia.foundation import connect
from polysia.shadow import report
from polysia.shadow_cycle import control
from polysia.shadow_store import activate_draft, subscribe

ROUTES = {"runs": "GET", "run": "GET", "run-export": "GET", "activate": "POST",
          "pause": "POST", "resume": "POST", "supervise": "POST", "unsupervise": "POST"}


def identifier(value):
    try:
        return UUID(str(value))
    except (TypeError, ValueError):
        raise DiscoveryError(400, "Invalid draft or run identifier.")


def summary(run_id, config, state):
    return {"id":str(run_id), "name":(config.get("draft") or {}).get("name") or "Replay",
            "source":config["source"], "leader":config["leader"], "paused":state["paused"],
            "gap":state["gap"], "started_ms":config["start_ms"], "last_poll_ms":state["last_poll_ms"]}


def dispatch(name, fields):
    if name == "runs":
        if fields:
            raise DiscoveryError(400,"Run listing does not take a filter.")
        with connect() as db:
            db.execute("SET TRANSACTION READ ONLY")
            rows = db.execute("SELECT id,config,state FROM shadow_runs ORDER BY "
                              "(config->>'start_ms')::bigint DESC,id LIMIT 50")
            return {"runs":[summary(*row) for row in rows]}
    if name == "activate":
        if set(fields) != {"draft","revision"} or type(fields["revision"]) is not int or fields["revision"] < 1:
            raise DiscoveryError(400,"Select a saved draft revision.")
        draft_id = identifier(fields["draft"])
        try:
            run = activate_draft(str(draft_id), fields["revision"])
        except ValueError as exc:
            raise DiscoveryError(409,str(exc))
        return {"run":str(run)}
    dates = None
    if name == "run-export" and set(fields) == {"run","from","through"}:
        dates = (fields["from"], fields["through"])
        from polysia.shadow_period import bounds
        try:
            bounds(*dates)
        except ValueError as exc:
            raise DiscoveryError(400, str(exc)) from exc
    elif set(fields) != {"run"}:
        raise DiscoveryError(400,"One Shadow run identifier is required.")
    run = identifier(fields["run"])
    try:
        result = report(run, export=name == "run-export", dates=dates)
    except ValueError as exc:
        raise DiscoveryError(404, str(exc)) from exc
    try:
        if name in ("supervise", "unsupervise"):
            subscribe(run, name == "supervise")
            return report(run)
        if name in ("pause","resume"):
            if result["config"]["source"] != "public":
                raise DiscoveryError(409,"Use the explicit replay clock in the operator command for replay runs.")
            control(run,name)
            result = report(run)
        return result
    except ValueError as exc:
        raise DiscoveryError(409, str(exc)) from exc
