import { Card } from "@/components/ui/card"
import { memberLabel } from "../model/decision"
import { formatDecimal } from "@/financial/decimal"
import type { Account } from "../state/use-accounts"

type Risk = Account["exposure"]
type Outcome = Risk["unlinked"][number]

type Attribution = { label: (key: string) => string; pending?: Account["state"]["pending"] }

function Costs({
  row,
  total = false,
}: {
  row: Pick<Outcome, "held_usd" | "reserved_usd">
  total?: boolean
}) {
  return (
    <>
      <span className="text-end">
        <span className="text-caption text-muted-foreground @max-[40rem]:block @min-[40rem]:sr-only">
          {total ? "Combined held cost" : "Held cost"}{" "}
        </span>
        <bdi>{formatDecimal(row.held_usd)}</bdi>
      </span>
      <span className="text-end">
        <span className="text-caption text-muted-foreground @max-[40rem]:block @min-[40rem]:sr-only">
          Reserved{" "}
        </span>
        <bdi>{formatDecimal(row.reserved_usd)}</bdi>
        <span className="sr-only"> simulated USD</span>
      </span>
    </>
  )
}

function OutcomeRow({ row, label, pending }: { row: Outcome } & Attribution) {
  const members = Object.entries(row.held_by_member)
  const order = pending?.order.asset === row.asset ? pending : undefined
  return (
    <div className="grid gap-y-1 px-3 py-2 @min-[40rem]:ps-6 grid-cols-(--costs) gap-x-3 items-baseline">
      <span className="grid min-w-0 @max-[40rem]:col-span-full">
        <strong>Outcome {row.asset}</strong>
        {members.length === 1 && (
          <span className="text-caption text-muted-foreground">{label(members[0][0])}</span>
        )}
      </span>
      <Costs row={row} />
      {members.length > 1 &&
        members.map(([id, value]) => (
          <div
            key={id}
            className="col-span-full grid grid-cols-subgrid text-caption text-muted-foreground"
          >
            <span>{label(id)}</span>
            <bdi className="text-end">{formatDecimal(value)}</bdi>
          </div>
        ))}
      {order && (
        <p className="col-span-full text-warning">
          Pending {order.order.side} · {label(order.member)}
        </p>
      )}
      {row.sale_shares !== "0" && (
        <p className="col-span-full">Pending sale · {row.sale_shares} shares still held</p>
      )}
      {row.proposed_member && (
        <p className="col-span-full">
          Next possible entry · {formatDecimal(row.proposed_usd)} simulated USD for{" "}
          {label(row.proposed_member)}. No approval yet.
        </p>
      )}
    </div>
  )
}

export function Exposure({
  risk,
  members,
  pending,
}: {
  risk: Risk
  members: Record<string, { name: string }>
  pending?: Attribution["pending"]
}) {
  const attribution = {
    label: (key: string) => members[key].name + " · " + memberLabel(key, members),
    pending,
  }
  return (
    <section
      className="@container grid gap-2 text-sm tabular-nums wrap-anywhere"
      aria-label="Shared exposure"
    >
      <div>
        <h3>Shared exposure</h3>
        <p className="text-muted-foreground">
          {risk.source === "supplied"
            ? "Supplied tape only"
            : risk.source === "recorded"
              ? "Recorded window"
              : "Public observations"}{" "}
          · Both strategies · Simulated USD. Partial positions show proportional cost to 28
          significant digits. Limits use the exact fraction.
        </p>
      </div>
      {!risk.events.length && !risk.unlinked.length && (
        <p>No holdings or pending commitments. Future outcomes are unknown.</p>
      )}
      {(!!risk.events.length || !!risk.unlinked.length) && (
        <Card className="overflow-clip gap-0 divide-y [--costs:repeat(2,minmax(0,1fr))] @min-[40rem]:[--costs:minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)]">
          <div className="hidden @min-[40rem]:grid grid-cols-(--costs) px-3 py-2 gap-3 text-caption font-medium text-muted-foreground">
            <span>Event, outcome and member</span>
            <span className="text-end">Held cost · USD</span>
            <span className="text-end">Reserved · USD</span>
          </div>
          {risk.events.map((group) => (
            <div key={group.event_id} className="divide-y">
              <div className="grid grid-cols-(--costs) gap-x-3 bg-muted px-3 py-2 font-semibold items-baseline">
                <strong className="@max-[40rem]:col-span-full">
                  Event {group.event_id} · {group.outcomes.length}{" "}
                  {group.outcomes.length === 1 ? "outcome" : "outcomes with shared event risk"}
                </strong>
                <Costs row={group} total />
              </div>
              {group.outcomes.map((row) => (
                <OutcomeRow key={row.asset} row={row} {...attribution} />
              ))}
            </div>
          ))}
          {risk.unlinked.length > 0 && (
            <>
              <p className="px-3 py-2 font-medium text-warning">
                Event overlap unknown for {risk.unlinked.length}{" "}
                {risk.unlinked.length === 1 ? "outcome" : "outcomes"}. Event evidence is missing or
                conflicting.
              </p>
              {risk.unlinked.map((row) => (
                <OutcomeRow key={row.asset} row={row} {...attribution} />
              ))}
            </>
          )}
        </Card>
      )}
      {risk.excluded > 0 && (
        <p>{risk.excluded} conflicting observations excluded. Coverage is incomplete.</p>
      )}
    </section>
  )
}
