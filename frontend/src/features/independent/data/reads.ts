import { runs, runExport } from "@/generated/api/sdk.gen"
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
  dates?: { from: string; through: string }
): Promise<RunExportResponse> {
  const result = (await runExport({ ...policy(signal), query: { run, ...dates } })).data
  const snapshot = "period" in result ? result.snapshot_at_export : result
  if (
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
    snapshot.entry_capacity.spendable_usd !== snapshot.spendable_usd ||
    snapshot.entry_capacity.entry_usd !== result.config.entry
  )
    throw new ReadError("This report does not match the requested simulation or period.")
  return result
}
