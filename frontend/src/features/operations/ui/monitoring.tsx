import { Address, Pair } from "@/components/controls"
import { Icon } from "@/components/icons"
import { ratio } from "@/domain/follower"
import { utc } from "@/platform/format/time"
import type { OperationsState } from "../state/use-operations"

const unavailable = "Unavailable"

export function Software({ release }: { release: OperationsState["software"] }) {
  return (
    <div className="versionLine">
      {(
        [
          ["package", "PolySia", release?.version],
          ["cpu", "NautilusTrader", release?.packages["nautilus-trader"]],
          ["layers", "Polymarket SDK", release?.packages["polymarket-client"]],
        ] as const
      ).map(([icon, label, value]) => (
        <div key={label}>
          <Icon name={icon} />
          <span className="wstack">
            <small>{label}</small>
            <bdi>{value || unavailable}</bdi>
          </span>
        </div>
      ))}
    </div>
  )
}

function count(value?: number | null): value is number {
  return value != null && Number.isSafeInteger(value) && value >= 0
}

function rounded(numerator: bigint, denominator: bigint) {
  return ratio(numerator, denominator, 2)?.replace(/\.?0+$/, "") ?? unavailable
}
function storage(bytes: number) {
  if (bytes < 1024) return bytes + " B"
  if (bytes < 2 ** 20) return rounded(BigInt(bytes), 1024n) + " KiB"
  if (bytes < 2 ** 30) return rounded(BigInt(bytes), 2n ** 20n) + " MiB"
  return rounded(BigInt(bytes), 2n ** 30n) + " GiB"
}
function percentage(part: number, total: number) {
  const pct = rounded(BigInt(part) * 100n, BigInt(total))
  if (part > 0 && pct === "0") return "<0.01%"
  if (part < total && pct === "100") return ">99.99%"
  return pct + "%"
}
function capacity(free: number | null, total: number | null | undefined, memory: boolean) {
  if (!count(free)) return unavailable
  if (total == null)
    return storage(free) + (memory ? " available" : " free") + " · Total unavailable"
  if (!count(total) || !total || free > total) return unavailable
  const amount = memory ? total - free : free
  return (
    storage(amount) +
    " of " +
    storage(total) +
    (memory ? " used" : " free") +
    " · " +
    percentage(amount, total)
  )
}

export function Host({ host }: { host: OperationsState["host"] }) {
  const data = host.data
  if (!data || !data.observed) return null
  const { ipv4, ipv6, observed, cpu, uptime_seconds: uptime } = data
  return (
    <>
      <p>One host observation. Historical ranges are unavailable.</p>
      <Pair label="Observed">{utc(observed * 1000)}</Pair>
      <Pair label="Expires in this tab">{utc(data.expiresAt)}</Pair>
      <Pair label="CPU usage">
        {cpu &&
        count(cpu.busy) &&
        count(cpu.total) &&
        cpu.total &&
        cpu.busy <= cpu.total &&
        count(cpu.elapsed_ms) &&
        cpu.elapsed_ms >= 1 &&
        cpu.elapsed_ms <= 2000
          ? percentage(cpu.busy, cpu.total) + " over " + cpu.elapsed_ms + " ms"
          : unavailable}
      </Pair>
      <Pair label="Memory">{capacity(data.memory_available, data.memory_total, true)}</Pair>
      <Pair label="Installation disk">{capacity(data.disk_free, data.disk_total, false)}</Pair>
      <Pair label="Uptime">
        {count(uptime)
          ? Math.floor(uptime / 86400) +
            "d " +
            (Math.floor(uptime / 3600) % 24) +
            "h " +
            (Math.floor(uptime / 60) % 60) +
            "m " +
            (uptime % 60) +
            "s"
          : unavailable}
      </Pair>
      <Pair label="Worker revision">{data.worker_revision || unavailable}</Pair>
      <p>
        Used memory is estimated from total minus available memory. Addresses do not establish
        installation identity.
      </p>
      {(
        [
          ["IPv4", ipv4],
          ["IPv6", ipv6],
        ] as const
      ).map(([label, address]) => (
        <div className="wrow" key={label}>
          <b>{label}</b>
          {address ? (
            <Address key={address} label={label} value={address} deadline={data.validUntil} />
          ) : (
            unavailable
          )}
        </div>
      ))}
    </>
  )
}

export function Timing({ state }: { state: OperationsState["limits"]["state"] }) {
  if (!state) return <Pair label="Public read timing">{unavailable}</Pair>
  return (
    <details className="readout">
      <summary>Public read timing · {state.window_ms / 1000} s windows</summary>
      <Pair label="Observed">{utc(state.observed_ms)}</Pair>
      <p>
        On-time deliveries passed verification before the workload deadline. Cache hits and shared
        waiters are excluded. Percentiles and order timings are unavailable.
      </p>
      {!state.deliveries.length && <p>No delivery observations reported.</p>}
      {state.deliveries.map((d) => (
        <div key={d.workload} className="wrow">
          <div className="wstack">
            <b>
              {d.workload} · {d.deadline_ms} ms deadline
            </b>
            <span>Window started {utc(d.window_start_ms)}</span>
            <span>
              {d.valid_on_time} on time · {d.late} late · {d.unverified} unverified
            </span>
          </div>
        </div>
      ))}
    </details>
  )
}
