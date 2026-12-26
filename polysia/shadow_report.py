"""Independent run and journal projections from one repeatable-read snapshot."""

from decimal import Decimal

from pydantic import BaseModel

from polysia.projections import projected
from polysia.shadow_capacity import entry_capacity
from polysia.shadow_coverage import observation_coverage
from polysia.shadow_period import period_evidence
from polysia.strategy_policy import EXIT_ON_LATER_SALE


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
        window = None
        bounds = None
        if export and dates is not None:
            window = period_evidence(db, run_id, *dates, activated_ms=cfg["start_ms"])
            bounds = (window["start_ms"], window["end_exclusive_ms"])
        out["observation_coverage"], interval = observation_coverage(db, run_id, cfg["source"], bounds)
        for key, predicate in (("last_observation", "kind='observed'"),
                               ("latest_decision", "kind NOT IN ('observed', 'public_poll', 'public_continuity')"),
                               ("last_gap", "kind='gap'")):
            row = projected(db, Decision,
                "SELECT kind,occurred_ms,evidence FROM shadow_journal WHERE run_id=%s AND " +
                predicate + " ORDER BY seq DESC LIMIT 1", (run_id,)
            ).fetchone()
            out[key] = row
        if export:
            if window is not None:
                window["observation_coverage"] = interval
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
