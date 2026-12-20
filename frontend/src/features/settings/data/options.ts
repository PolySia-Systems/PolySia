import { settings as callSettings } from "@/generated/api/sdk.gen"
import { policy, ReadError } from "@/platform/transport/client"
import { amounts, samePlan } from "@/domain/strategy"
export type Options = import("@/generated/api/types.gen").SettingsResponse
const sameSettings = (a: Options, b: Options) =>
  a.period === b.period &&
  samePlan(a.preferences, b.preferences) &&
  a.preferences.appearance === b.preferences.appearance &&
  a.preferences.table_spacing === b.preferences.table_spacing &&
  a.preferences.time_zone === b.preferences.time_zone
export async function saveOptions(body: Options) {
  const plan = amounts(body.preferences)
  if (!plan) throw new ReadError("Check budget and allowance.", 0)
  const normalized = { ...body, preferences: { ...body.preferences, ...plan } }
  const value = (await callSettings({ ...policy(), body: normalized })).data
  if (value.revision !== body.revision + 1 || !sameSettings(normalized, value))
    throw new ReadError("Unverified preferences.")
  return value
}
