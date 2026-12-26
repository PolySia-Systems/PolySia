"""Read-only comparison of the saved Predictions standing with a new observation."""

from datetime import datetime

from polysia import discovery_data as data
from typing import get_args
from polysia.value_types import Period
from polysia.foundation import connect
from polysia.errors import Failure, WorkspaceError


MESSAGES = {
    "baseline_scope": "The saved record lacks a comparable Predictions PnL rank definition.",
    "baseline_clock": "The saved standing observation time is missing or inconsistent.",
    "baseline_rank": "A verified numerical PnL rank was unavailable when this selection was saved.",
    "current_contract": "The provider response could not verify the same standing.",
    "current_unavailable": "The provider standing is temporarily unavailable.",
    "current_stale": "The provider returned an older cached observation during a failed refresh.",
    "no_standing": "The provider returned no wallet standing for this window. Rank loss is unverified.",
    "unranked": "The provider returned a wallet standing without a numerical PnL rank.",
    "awaiting_observation": "The cache has no new standing observation since this selection was saved.",
    "rank_unchanged": "The later observation has the same numerical PnL rank.",
    "rank_changed": "Compare the two observed PnL ranks and review the saved selection.",
}


def timestamp(value):
    if not isinstance(value, str):
        return None
    try:
        when = datetime.fromisoformat(value)
        return when if when.utcoffset() is not None else None
    except (ValueError, OverflowError):
        return None


def valid_rank(value):
    return type(value) is int and value > 0


def finish(result, state, reason):
    action = {
        "changed": "review_saved_selection", "waiting": "wait_for_new_observation",
        "unchanged": "none", "missing_evidence": "inspect_evidence",
    }[state]
    if reason in ("current_unavailable", "current_stale"):
        action = "retry_later"
    return dict(result, status=state, reason=reason, next_action=action, explanation=MESSAGES[reason])


def saved_comparison(address, saved_at, evidence):
    period = evidence.get("period")
    prior = {"rank":None, "observed_at":None}
    result = dict(version=1, address=address, saved_at=saved_at.isoformat(),
                  context=None, baseline=prior, current=None, rank_change=None)
    scope = evidence.get("standing_scope")
    if (not isinstance(scope,dict) or scope.get("category") not in data.PREDICTION_CATEGORIES
            or evidence.get("address") != address or not data.STANDING_SOURCE.items() <= evidence.items() or period not in get_args(Period)
            or scope != dict(data.PNL_RANK_SCOPE,category=scope["category"])):
        return finish(result, "missing_evidence", "baseline_scope")
    result["context"] = dict(scope, **data.STANDING_SOURCE, source=data.SOURCE, period=period, unit="ordinal")
    stamp = timestamp(evidence.get("standing_observed_at"))
    if not stamp or stamp > saved_at:
        return finish(result, "missing_evidence", "baseline_clock")
    prior["observed_at"] = stamp.isoformat()
    if (evidence.get("standing_stale") is not False or evidence.get("standing_available") is not True
            or not valid_rank(evidence.get("rank"))):
        return finish(result, "missing_evidence", "baseline_rank")
    prior["rank"] = evidence["rank"]
    return result


def compare(result, observation):
    """Compare one identity-validated standing from the saved query."""
    baseline = result["baseline"]
    current = {"rank":None, "observed_at":None}
    result = dict(result, current=current)
    stamp = timestamp(observation.get("observed_at"))
    if not data.STANDING_SOURCE.items() <= observation.items() or not stamp:
        return finish(result, "missing_evidence", "current_contract")
    current["observed_at"] = stamp.isoformat()
    rank = observation.get("rank")
    if observation.get("available") is True and valid_rank(rank):
        current["rank"] = rank
    if observation.get("stale") is True:
        return finish(result, "missing_evidence", "current_stale")
    if observation.get("stale") is not False or type(observation.get("available")) is not bool:
        return finish(result, "missing_evidence", "current_contract")
    if stamp < timestamp(baseline["observed_at"]):
        return finish(result, "missing_evidence", "current_contract")
    if stamp <= timestamp(result["saved_at"]):
        if stamp == timestamp(baseline["observed_at"]) and current["rank"] != baseline["rank"]:
            return finish(result, "missing_evidence", "current_contract")
        return finish(result, "waiting", "awaiting_observation")
    if not observation["available"]:
        return finish(result, "missing_evidence", "no_standing")
    if rank is None:
        return finish(result, "missing_evidence", "unranked")
    if not valid_rank(rank):
        return finish(result, "missing_evidence", "current_contract")
    difference = rank - baseline["rank"]
    if not difference:
        return finish(result, "unchanged", "rank_unchanged")
    result["rank_change"] = dict(places=abs(difference), direction="toward_first" if difference < 0 else "away_from_first")
    return finish(result, "changed", "rank_changed")


def review(address):
    # Re-saving a wallet never replaces its first selection evidence (ON CONFLICT DO NOTHING).
    with connect() as db:
        db.execute("SET TRANSACTION READ ONLY")
        row = db.execute("SELECT saved_at,evidence FROM discovery_selections WHERE family='predictions' AND address=%s", (address,)).fetchone()
    if not row:
        raise WorkspaceError(Failure.ABSENT, "This trader has no saved selection.")
    result = saved_comparison(address, *row)
    if "status" in result:
        return result
    try:
        current = data.pnl_standing(address, result["context"]["period"], result["context"]["category"])
    except WorkspaceError as error:
        return finish(result, "missing_evidence", "current_unavailable" if error.kind is Failure.UNAVAILABLE else "current_contract")
    return compare(result, current)
