import { formatDecimal } from "@/financial/decimal"
import type { Account } from "../state/use-accounts"

type Risk = Account["exposure"]
type Outcome = Risk["unlinked"][number]

function OutcomeRow({ row }: { row: Outcome }) {
  return (
    <div className="grid gap-1 border-s-2 ps-3">
      <strong>Outcome {row.asset}</strong>
      <p>
        Held cost {formatDecimal(row.held_usd)} · Reserved {formatDecimal(row.reserved_usd)}{" "}
        simulated USD
      </p>
      {Object.keys(row.held_by_member).length > 1 &&
        Object.entries(row.held_by_member).map(([id, value]) => (
          <p key={id}>
            Member {id} · {formatDecimal(value)} simulated USD held
          </p>
        ))}
      {row.sale_shares !== "0" && <p>Pending sale · {row.sale_shares} shares still held</p>}
      {row.proposed_member && (
        <p>
          Next possible entry · {formatDecimal(row.proposed_usd)} simulated USD for{" "}
          {row.proposed_member}. No approval yet.
        </p>
      )}
    </div>
  )
}

export function Exposure({ risk }: { risk: Risk }) {
  return (
    <section className="grid gap-3 text-sm tabular-nums" aria-label="Shared exposure">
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
      {risk.events.map((group) => (
        <div key={group.event_id} className="grid gap-2">
          <strong>
            Event {group.event_id} · {group.outcomes.length}{" "}
            {group.outcomes.length === 1 ? "outcome" : "outcomes with shared event risk"}
          </strong>
          <p>
            Combined held cost {formatDecimal(group.held_usd)} · Reserved{" "}
            {formatDecimal(group.reserved_usd)} simulated USD
          </p>
          {group.outcomes.map((row) => (
            <OutcomeRow key={row.asset} row={row} />
          ))}
        </div>
      ))}
      {risk.unlinked.length > 0 && (
        <>
          <p>
            Event overlap unknown for {risk.unlinked.length}{" "}
            {risk.unlinked.length === 1 ? "outcome" : "outcomes"}. Event evidence is missing or
            conflicting.
          </p>
          {risk.unlinked.map((row) => (
            <OutcomeRow key={row.asset} row={row} />
          ))}
        </>
      )}
      {risk.excluded > 0 && (
        <p>{risk.excluded} conflicting observations excluded. Coverage is incomplete.</p>
      )}
    </section>
  )
}
