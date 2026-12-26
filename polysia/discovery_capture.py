"""Bounded capture for scheduled Discovery. No writes or dispatch on presentation paths."""

from datetime import UTC, datetime
from decimal import Decimal, localcontext
from operator import is_none
from typing import Annotated, Literal

from pydantic import Field, field_validator

from polysia import discovery_data as data
from polysia import discovery_detail
from polysia import discovery_sample as sample
from polysia.discovery_copy import CopyResult, available
from polysia.discovery_measures import PeerRank, Qualification, WalletInventory
from polysia.errors import WorkspaceError
from polysia.foundation import connect
from polysia.pricing import milliseconds
from polysia.public_identity import valid_event_id
from polysia.value_types import Address, ObservationId, Strict


class Endpoint(Strict):
    at: str
    value: str | None


class PublicResult(Strict):
    address: Address
    captured_at: str | None = None
    standing_at: str | None = None
    realized: str | None = None
    series_at: str | None = None
    series: Annotated[list[Endpoint], Field(max_length=35)] = []
    change: str | None = None
    status: Literal["complete", "partial", "pending", "unavailable"] = "pending"
    refresh_due: bool = True


class MatchedEvent(Strict):
    event: str
    wallet: Address
    control: str

    # A bad identifier invalidates its optional panel. A transport pattern
    # here would reject the entire workspace before the panel can be isolated.
    @field_validator("event", "control")
    @classmethod
    def check_identity(cls, value):
        if not valid_event_id(value):
            raise ValueError("Invalid source event ID")
        return value


class PanelMember(Strict):
    address: Address
    priority: PeerRank | None
    pairs: list[MatchedEvent]


class ComparisonPanel(Strict):
    method: Literal["matched-events.v1"]
    start_ms: int
    end_ms: int
    members: list[PanelMember]


class Automatic(Strict):
    qualification: Qualification | None = Field(default=None, exclude_if=is_none)
    panel: ObservationId | None = None
    public: PublicResult
    wallet_inventory: WalletInventory | None = None
    copy_status: Literal["no_replay", "recorded_replay", "ambiguous_replay", "incomplete_replay", "capacity"]
    copy_result: CopyResult | None = None


def details(address, prior, allowance, observed, work=None):
    # This is bounded enrichment only. A missing standing must not discard a
    # valid curve. Never infer a lifetime number from a month of change points.
    public = (
        PublicResult.model_validate(prior)
        if prior and prior.get("address") == address
        else PublicResult(address=address)
    )
    pending = sorted(
        (getattr(public, k) or "", k) for k in ("standing_at", "series_at") if sample.refresh_due(getattr(public, k), observed)
    )
    public.refresh_due = bool(pending)
    if not allowance or not pending:
        return public
    before = public.standing_at, public.series_at
    for _, field in pending[:allowance]:
        charged = work.charged if work else None
        try:
            if field == "standing_at":
                row = data.pnl_standing(address, "all")
                if not row["stale"]:
                    public.standing_at = row["observed_at"]
                    public.realized = row["pnl"] if row["available"] else None
                continue
            data_set = discovery_detail.public_detail("predictions", address, "history", None)
            if not data_set["stale"]:
                at = data_set["observed_at"]
                items = [Endpoint(at=r["at"], value=r["value"]) for r in data_set["rows"]]
                times = [datetime.fromisoformat(r.at) for r in items]
                if (
                    len(items) <= 35
                    and all(t <= datetime.fromisoformat(at) for t in times)
                    and times == sorted(set(times))
                ):
                    public.series = items
                    public.series_at = at
                    public.change = None
                    if len(items) >= 2 and items[0].value is not None and items[-1].value is not None:
                        with localcontext() as ctx:
                            # Up to 512 integral and 256 fractional digits plus a carry.
                            ctx.prec = 769
                            public.change = format(Decimal(items[-1].value) - Decimal(items[0].value), "f")
        except WorkspaceError, ValueError, TypeError, ArithmeticError:
            continue
        finally:
            # The wallet clock covers a bundle. One paid component cannot price a cached sibling.
            if work and charged == work.charged:
                work.unpriced.add(address)
    # Optional reads finish after the trade page. Keep their own cutoff on reuse.
    if before != (public.standing_at, public.series_at):
        public.captured_at = datetime.now(UTC).isoformat()
    public.refresh_due = sample.refresh_due(public.standing_at, observed) or sample.refresh_due(public.series_at, observed)
    count = int(public.realized is not None) + int(public.change is not None)
    public.status = ("unavailable", "partial", "complete")[count]
    return public


def capture(boards, events, previous, allowance, cycle, *, tracked=(), work=None):
    events = dict(events)
    receipts = events.pop("wallet_receipts", {})
    frame = sample.cohort(boards, events)
    addresses = list(dict.fromkeys([*tracked, *frame["findings"]]))
    if not addresses:
        return events
    observed = milliseconds(datetime.fromisoformat(events["observed_at"]))
    prior = previous.get("automatic", {}) if previous else {}
    with connect() as db:
        db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        # A scoped research publication must not become the cache for ordinary independent runs.
        prior_manual = previous if not (previous or {}).get("recording") else None
        copies, stamp, panels, inputs = available(db, addresses, observed, prior_manual, cycle)
    # Give a different outside buyer the first opportunity for additional
    # evidence each cycle. No fan-out. Only the pre-authorized surplus is used.
    start = cycle % len(addresses)

    def pending(address):
        facts = prior.get(address, {}).get("public", {})
        return any(sample.refresh_due(facts.get(k), observed) for k in ("standing_at", "series_at"))

    chosen = next((a for a in addresses[start:] + addresses[:start] if pending(a)), None)
    findings = {}
    for address in addresses:
        args = (address, prior.get(address, {}).get("public"), allowance if address == chosen else 0, observed)
        public = work.read(address, details, *args, work) if work and address == chosen and allowance else details(*args)
        facts = copies.get(address, dict(copy_status="no_replay"))
        findings[address] = Automatic(public=public, wallet_inventory=receipts.get(address), **facts).model_dump()
    return dict(events, automatic=findings, replay_stamp=stamp, panels=panels, peer_inputs=inputs)
