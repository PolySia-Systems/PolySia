import { runs, runExport } from "@/generated/api/sdk.gen"
import { verifiedRun } from "@/domain/run"
import { exact } from "@/domain/strategy"
import { identical } from "@/platform/transport/values"
import { policy, ReadError } from "@/platform/transport/client"
import type { RunExportResponse } from "@/generated/api/types.gen"

export async function directory(signal: AbortSignal, cursor?: string) {
  const page = (await runs({ ...policy(signal), query: cursor ? { cursor } : {} })).data
  if (
    new Set(page.runs.map((r) => r.id)).size !== page.runs.length ||
    (page.next_cursor && page.next_cursor === cursor)
  )
    throw new ReadError("The simulation list could not be verified.")
  return page
}

export async function report(
  signal: AbortSignal,
  run: string,
  dates?: { from: string; through: string },
  link?: import("@/generated/api/types.gen").WorkspaceResponse["linked_runs"][number],
  frozen?: RunExportResponse["config"]
): Promise<RunExportResponse> {
  const result = (await runExport({ ...policy(signal), query: { run, ...dates } })).data
  const snapshot = "period" in result ? result.snapshot_at_export : result
  const last = result.journal.findLast(
    (row) => row.kind !== "observed" && row.kind !== "public_poll"
  )
  const observation = result.journal.findLast((row) => row.kind === "observed")
  const events = new Map(result.observations.map(({ event }) => [event.id, event]))
  const matches = (row: RunExportResponse["journal"][number] | undefined, value: unknown) =>
    identical(
      row ? { kind: row.kind, occurred_ms: row.occurred_ms, evidence: row.evidence } : null,
      value
    )
  if (
    (link &&
      (link.draft_id !== snapshot.config.draft?.id ||
        link.draft_revision !== snapshot.config.draft.revision ||
        link.address !== snapshot.config.leader ||
        link.name !== snapshot.config.draft.name ||
        link.start_ms !== snapshot.config.start_ms)) ||
    (frozen && !identical(result.config, frozen)) ||
    !verifiedRun(snapshot, "period" in result ? undefined : result.intents.length) ||
    !identical(result.config, snapshot.config) ||
    (!("period" in result) &&
      (!matches(last, snapshot.latest_decision) ||
        !matches(observation, snapshot.last_observation))) ||
    result.journal.some((row) => {
      if (row.kind === "activated") return !identical(row.evidence, result.config)
      if (row.kind === "skipped" && row.evidence.required_entry_usd !== undefined)
        return (
          row.evidence.required_entry_usd !== result.config.entry ||
          exact(row.evidence.spendable_usd) >= exact(result.config.entry)
        )
      if (row.kind === "observed") {
        const event = events.get(row.evidence.source_id)
        return (
          !event ||
          event.asset !== row.evidence.asset ||
          event.side !== row.evidence.action ||
          event.received_ms !== row.occurred_ms
        )
      }
      return false
    }) ||
    result.run !== run ||
    snapshot.run !== run ||
    result.config.mode !== "shadow" ||
    ("period" in result
      ? !dates || result.period.first_utc !== dates.from || result.period.last_utc !== dates.through
      : !!dates) ||
    result.journal.some(
      (r, i, rows) => !Number.isSafeInteger(r.seq) || (i > 0 && rows[i - 1].seq >= r.seq)
    ) ||
    result.observations.some(({ event }) => event.leader !== result.config.leader) ||
    new Set(result.observations.map((o) => o.event.id)).size !== result.observations.length ||
    result.observations.some(({ event }) => !Number.isSafeInteger(event.received_ms))
  )
    throw new ReadError("This report does not match the requested simulation or period.")
  return result
}
