"""Manage independent nonfinancial Shadow runs and export their PostgreSQL journal."""

import argparse
from decimal import Decimal
import json
import sys
from polysia.errors import WorkspaceError, decode
from uuid import UUID

from pydantic import BaseModel

from polysia.projections import projected
from polysia.strategy_policy import EXIT_ON_LATER_SALE, EXIT_POLICIES
from polysia.shadow_coverage import observation_coverage
from polysia.shadow_capacity import entry_capacity
from polysia.shadow_period import period_evidence


class Decision(BaseModel):
    kind: str
    occurred_ms: int
    evidence: dict


class JournalRow(Decision):
    seq: int


class ObservationRow(BaseModel):
    event: dict


class IntentRow(BaseModel):
    intent: dict
    result: dict | None


def run_entry_capacity(db, run_id, cfg, state, spendable):
    from polysia.pricing import MAX_INTENTS

    if cfg["policy"] == EXIT_ON_LATER_SALE:
        used = state["admission"]["entries"]
        remaining = cfg["capacity"]["entry_intents"] - used
    else:
        used = db.execute("SELECT count(*) FROM shadow_intents WHERE run_id=%s", (run_id,)).fetchone()[0]
        remaining = MAX_INTENTS - used
    hold = next((key for key in ("disputes", "pending", "gap", "paused") if state.get(key)), None)
    if not hold and "interrupted_ms" in state:
        hold = "interrupted"
    return used, entry_capacity("run_spendable", spendable, cfg["entry"], max(0, remaining), hold)


def report(run_id, *, export=False, dates=None):
    from polysia.foundation import connect
    from polysia.shadow_cycle import resume_blocker, settlement_scenarios
    from polysia.shadow_store import control_version, read

    with connect() as db:
        db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        cfg, state = read(db, run_id)
        cash = Decimal(state["cash"])
        reserve = Decimal(state["reserved"])
        out = dict(run=str(run_id), config=cfg, state=state, resume_blocker=resume_blocker(state),
                   control_version=control_version(db, run_id, state), spendable_usd="0" if state.get("disputes") else format(cash - reserve, "f"),
                   pending_settlement_usd=format(sum((Decimal(r["amount"]) for r in state["receivables"]), Decimal(0)), "f"),
                   valuation="Open shares are unmarked; cash changes alone are not portfolio returns.")
        out["entry_approvals"], out["entry_capacity"] = run_entry_capacity(db, run_id, cfg, state, out["spendable_usd"])
        out["settlement_scenarios"] = settlement_scenarios(state)
        out["observation_coverage"] = observation_coverage(db, run_id, cfg["source"])
        for key, predicate in (("last_observation", "kind='observed'"),
                               ("latest_decision", "kind NOT IN ('observed', 'public_poll', 'public_continuity')"),
                               ("last_gap", "kind='gap'")):
            row = projected(db, Decision,
                "SELECT kind,occurred_ms,evidence FROM shadow_journal WHERE run_id=%s AND " +
                predicate + " ORDER BY seq DESC LIMIT 1", (run_id,)
            ).fetchone()
            out[key] = row
        if export:
            window = None
            if dates is not None:
                window = period_evidence(db, run_id, *dates, activated_ms=cfg["start_ms"])
                window["observation_coverage"] = observation_coverage(
                    db, run_id, cfg["source"], (window["start_ms"], window["end_exclusive_ms"]))
                # Raw intent rows are selected by receipt and carry the result visible in this snapshot.
                out = {"run":str(run_id), "config":cfg, "period":window,
                       "snapshot_at_export":out,
                       "raw_intent_result_basis":"Result at export for intents received in the selected window. "
                                                 "Use period balances for the economic date boundaries."}
            for name, model, time_field, query in (
                ("journal", JournalRow, "occurred_ms", "SELECT seq,kind,occurred_ms,evidence FROM shadow_journal WHERE run_id=%s"),
                ("observations", ObservationRow, "(event->>'received_ms')::bigint", "SELECT event FROM shadow_observations WHERE run_id=%s"),
                ("intents", IntentRow, "(intent->>'received_ms')::bigint", "SELECT intent,result FROM shadow_intents WHERE run_id=%s"),
            ):
                args = (run_id,)
                if window:
                    query += f" AND {time_field} >= %s AND {time_field} < %s"
                    args = (run_id, window["start_ms"], window["end_exclusive_ms"])
                query += " ORDER BY source_id" if name == "observations" else " ORDER BY seq"
                with projected(db, model, query, args) as cursor:
                    out[name] = cursor.fetchall()
        return out


def replay(run_id, events, *, permit=None):
    from polysia.foundation import connect
    from polysia.shadow_cycle import observe, recover
    from polysia.shadow_evidence import MAX_EVENTS, validate_observation
    from polysia.shadow_store import read

    if not isinstance(events, list) or not 1 <= len(events) <= MAX_EVENTS:
        raise ValueError(f"Supply a finite array of 1 to {MAX_EVENTS} observations")
    with connect() as db:
        cfg, _ = read(db, run_id)
    if cfg["source"] != "replay":
        raise ValueError("JSON replay is only available to replay runs")
    for event in events:
        validate_observation(event, sale_policy=cfg["policy"] == EXIT_ON_LATER_SALE)
    # Later reliable sales already in the same delivered batch can supersede an unsent entry.
    decisions = []
    for event in events:
        superseded = (cfg["policy"] == EXIT_ON_LATER_SALE and event.get("side") == "BUY" and any(
                sale.get("side") == "SELL" and sale.get("leader") == cfg["leader"]
                and sale.get("asset") == event.get("asset") and sale.get("received_ms") == event["received_ms"]
                and event["source_ms"] <= sale["source_ms"] <= sale["received_ms"] for sale in events))
        decision = observe(run_id, event, superseded=superseded, permit=permit)
        if decision == "recorded":
            recover(run_id, permit=permit)
        decisions.append(decision)
    return dict(decisions=decisions, run=str(run_id))


def main(argv=None):
    from polysia.foundation import connect, database_instance, validate_mode
    from polysia.pricing import timestamp
    from polysia.shadow_cycle import control, recover
    from polysia.shadow_store import activate_draft, create, read, subscribe

    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    from polysia import joint_cli
    joint_cli.arguments(commands)
    listing = commands.add_parser("list", help="List saved Shadow runs and their current entry controls.")
    listing.add_argument("--page", action="store_true", help="Return runs with the next continuation cursor.")
    listing.add_argument("--cursor", help="Continue from an earlier directory response. Implies --page.")
    activate = commands.add_parser("activate", help="Snapshot a supported saved draft for one public Shadow run.")
    review = commands.add_parser("review", help="Review a saved draft before activation.")
    review.add_argument("draft", type=UUID)
    review.add_argument("--supervised", action="store_true", help="Review creation with supervised reading.")
    activate.add_argument("--review", required=True, help="Precondition from the matching review.")
    activate.add_argument("draft", type=UUID)
    activate.add_argument("revision", type=int)
    activate.add_argument("--supervised", action="store_true", help="Subscribe this newly created run to the worker.")
    worker = commands.add_parser("worker", help="Poll up to two explicitly subscribed public runs; default one cycle.")
    limits = worker.add_mutually_exclusive_group()
    limits.add_argument("--cycles", type=int, default=1, help="Poll 1 to 24 bounded cycles at a ten-second cadence.")
    limits.add_argument("--serve", action="store_true", help="Continue bounded cycles until the supervisor stops this process.")
    start = commands.add_parser("start-replay", help="Create a separately labeled finite hypothetical run.")
    start.add_argument("--leader", required=True)
    start.add_argument("--budget", type=Decimal, required=True)
    start.add_argument("--entry", type=Decimal, required=True)
    start.add_argument("--policy", choices=EXIT_POLICIES, required=True,
                       help="Hold through resolution "
                            "or request the remaining copied shares on a later observed sale.")
    start.add_argument("--start-ms", type=int, required=True)
    role = start.add_mutually_exclusive_group()
    role.add_argument("--mirror", action="store_true", help="Mirror observed size within the approved replay limits.")
    role.add_argument("--reference-run", type=UUID, help="Pair this follower with an independent mirror replay.")
    for name, summary in (
        ("replay", "Read a JSON array from stdin and process a bounded replay batch."),
        ("supervise", "Subscribe a public run, retaining its current pause and gap."),
        ("unsupervise", "Remove the subscription, pause new entries and preserve open exposure."),
        ("poll", "Read one public activity page with bounded book lookups."),
        ("status", "Inspect spendable cash, exposure, pending obligations and assumptions."),
        ("export", "Export a consistent full-run snapshot with observations, intents and journal as JSON."),
        ("recover", "Reconcile a committed pending simulation from its saved inputs."),
        ("pause", "Pause new entries and suppress unsent entries. Exits and settlement remain eligible."),
        ("resume", "Start a new entry window and preserve previous commitments and exposure."),
        ("gap", "Declare an observation gap and pause new entries until review and resume."),
    ):
        p = commands.add_parser(name, help=summary, description=summary)
        p.add_argument("run", type=UUID)
        if name in ("pause", "resume", "gap", "supervise", "unsupervise"):
            p.add_argument("--version", required=True, help="Observed control_version from status.")
        if name == "export":
            p.add_argument("--from-date", help="First UTC calendar date (inclusive).")
            p.add_argument("--through-date", help="Last UTC calendar date (inclusive).")
        if name in ("pause", "resume", "gap"):
            p.add_argument("--replay-ms", type=int, help="Positive replay timestamp (replay runs only).")
    args = parser.parse_args(argv)
    validate_mode()
    match args.action:
        case "joint":
            result = joint_cli.execute(args)
        case "list":
            from polysia.shadow_directory import read_page
            rows, following = read_page(args.cursor)
            runs = [dict(run=str(run), source=cfg["source"], leader=cfg["leader"], policy=cfg["policy"],
                         started_ms=cfg["start_ms"], paused=state["paused"], gap=state["gap"],
                         pending=state["pending"], supervised=bool(state.get("supervised"))) for run, cfg, state in rows]
            result = dict(runs=runs,next_cursor=following) if args.page or args.cursor is not None else runs
        case "worker":
            from polysia.shadow_worker import run, serve
            if args.serve:
                from polysia.monitoring import enable
                from polysia.discovery_search import supervised_cycle
                return serve(args.cycles, enable, discretionary=supervised_cycle)
            return run(args.cycles)
        case "supervise" | "unsupervise":
            result = subscribe(args.run, args.action == "supervise", expected=args.version)
        case "review":
            from polysia.discovery_schema import workspace
            from polysia.preview import review_stamp
            result = next((d for d in workspace()["drafts"] if d["id"] == str(args.draft)), None)
            if result is None:
                raise ValueError("Saved draft unavailable.")
            with connect() as db:
                action = "activate_supervised" if args.supervised else "activate"
                result.update(review=review_stamp(database_instance(db), action, result, result["terms_id"]), action=action)
        case "activate":
            run = activate_draft(str(args.draft), args.revision, review=args.review, supervised=args.supervised)
            with connect() as db:
                cfg, _ = read(db, run)
            result = dict(run=str(run), source=cfg["source"], policy=cfg["policy"])
        case "start-replay":
            with connect() as db:
                run = create(db, leader=args.leader, budget=args.budget, entry=args.entry, policy=args.policy,
                             source="replay", start_ms=timestamp(args.start_ms),
                             sizing={"mode":"mirror"} if args.mirror else None, reference_run=args.reference_run)
            result = dict(run=str(run), source="replay", policy=args.policy)
        case "poll":
            from polysia.shadow_public import poll
            result = poll(args.run)
        case "replay":
            payload = sys.stdin.buffer.read(262145)
            if len(payload) > 262144:
                raise ValueError("Replay input exceeds 256 KiB")
            result = replay(args.run, decode(payload.decode("utf-8")))
        case "status" | "export":
            dates = None
            if args.action == "export" and (args.from_date is not None or args.through_date is not None):
                dates = (args.from_date, args.through_date)
            result = report(args.run, export=args.action == "export", dates=dates)
        case "recover":
            result = dict(reconciliation=recover(args.run))
        case _:
            result = control(args.run, args.action, args.replay_ms, expected=args.version)
    print(json.dumps(result, sort_keys=True))


if __name__ == "__main__":
    import psycopg

    try:
        main()
    except psycopg.Error as error:
        sys.exit(f"Storage failed ({error.sqlstate or 'connection'}). Inspect status, then recover the run.")
    except (ValueError, KeyError, TypeError, ArithmeticError, RuntimeError, WorkspaceError) as error:
        sys.exit(f"Shadow operation failed: {error}")
