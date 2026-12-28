import { settings as callSettings } from "@/generated/api/sdk.gen"
import { policy, ReadError } from "@/platform/transport/client"
import { initialPreferences } from "@/domain/preferences"
import { amounts } from "@/domain/strategy"
import { identical } from "@/platform/transport/values"
export type Options = import("@/generated/api/types.gen").SettingsResponse
// A retry conflict describes this attempt. Only the server snapshot can identify
// an earlier commit. Never combine a current record and a separately fetched prior.
export function optionSnapshot<T>(
  data: import("@/generated/api/types.gen").SettingsRead,
  project: (value: Options) => T
) {
  const prior = data.change?.previous
  if (prior && (prior.revision + 1 !== data.revision || data.change?.command !== data.command))
    throw new ReadError("Inconsistent settings checkpoint.")
  return { current: project(data), previous: prior && project(prior) }
}
const values = (record: Options) => ({
  operations_refresh: initialPreferences.operations_refresh,
  ...record.preferences,
})
const sameSettings = (a: Options, b: Options) =>
  a.period === b.period && identical(values(a), values(b))
export async function saveOptions(body: Options, current: Options, command: string) {
  const plan = amounts(body.preferences)
  if (!plan) throw new ReadError("Check budget and allowance.", 0)
  const normalized = { ...body, preferences: { ...body.preferences, ...plan } }
  const changes = Object.fromEntries(
    Object.entries(normalized.preferences).filter(
      ([key, value]) => !identical(current.preferences[key as keyof Options["preferences"]], value)
    )
  )
  if (!Object.keys(changes).length && body.period === current.period) return current
  const request =
    body.period === current.period
      ? { revision: body.revision, preferences: changes }
      : {
          revision: body.revision,
          period: body.period,
          ...(Object.keys(changes).length && { preferences: changes }),
        }
  const value = (await callSettings({ ...policy(), body: { ...request, command } })).data
  if (
    (value.command && value.command !== command) ||
    value.revision !== body.revision + 1 ||
    !sameSettings(normalized, value)
  )
    throw new ReadError("Unverified preferences.")
  return value
}
