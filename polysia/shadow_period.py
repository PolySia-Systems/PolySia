"""UTC-calendar ledger windows for a single simulated run."""

from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal
import re


def bounds(first, last):
    if not all(isinstance(s, str) and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", s) for s in (first,last)):
        raise ValueError("Choose both UTC dates in YYYY-MM-DD format.")
    try:
        start, end = date.fromisoformat(first), date.fromisoformat(last)
        if end < start or not (1970 <= start.year <= end.year <= 2099):
            raise ValueError
        def millis(day):
            return int(datetime.combine(day,time.min,UTC).timestamp()) * 1000
        return millis(start), millis(end + timedelta(days=1))
    except ValueError as exc:
        raise ValueError("Choose valid UTC dates in chronological order between 1970 and 2099.") from exc


def cash_effect(kind, evidence, sides):
    if kind == "activated":
        return Decimal(evidence["budget"])
    if kind == "modeled_capital_return":
        return Decimal(evidence["amount"])
    if kind == "matched":
        gross = Decimal(evidence["gross_usd"])
        value = gross if sides[evidence["intent_id"]] == "SELL" else -gross
        return value - Decimal(evidence["fee_usd"])
    return Decimal(0)


def period_evidence(db, run_id, first, last):
    start, stop = bounds(first, last)
    sides = {str(key):intent["side"] for key,intent in db.execute(
        "SELECT id,intent FROM shadow_intents WHERE run_id=%s", (run_id,))}
    opening = closing = fees = Decimal(0)
    for kind, when, details in db.execute(
        "SELECT kind,occurred_ms,evidence FROM shadow_journal WHERE run_id=%s AND occurred_ms < %s "
        "AND kind IN ('activated','matched','modeled_capital_return') ORDER BY seq", (run_id,stop)
    ):
        delta = cash_effect(kind, details, sides)
        closing += delta
        if when < start:
            opening += delta
        elif kind == "matched":
            fees += Decimal(details["fee_usd"])
    return dict(first_utc=first, last_utc=last, start_ms=start, end_exclusive_ms=stop,
                opening_cash_usd=str(opening), closing_cash_usd=str(closing),
                cash_change_usd=str(closing-opening), modeled_fees_usd=str(fees),
                basis="Economic event time in UTC. Cash includes allocated capital and excludes unmarked positions.")
