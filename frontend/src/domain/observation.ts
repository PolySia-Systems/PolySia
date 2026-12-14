import text from "@/generated/observation.json"
import { instant } from "./instant"

type Selection = import("@/generated/api/types.gen").WorkspaceResponse["selections"][number]

function facts(record: object, excluded: readonly string[]) {
  return Object.fromEntries(Object.entries(record).filter(([key]) => !excluded.includes(key)))
}

export function sampleFacts(sample: NonNullable<Selection["budget_review"]>["sample"]) {
  return facts(sample, text.sample)
}

// Keep the full wording in the cache. Bind the ID to every fact, including
// source identity, policy, outcome and the original observation times.
export function observation(value: Selection["evidence"] | Selection["budget_review"]) {
  if (!value) return
  return {
    ...facts(value, text.observation),
    observed_at: instant(value.observed_at),
    ...("sample" in value
      ? { sample: sampleFacts(value.sample) }
      : {
          provider_at: value.provider_at == null ? null : instant(value.provider_at),
          standing_observed_at: instant(value.standing_observed_at),
          definitions: Object.fromEntries(
            Object.entries(value.definitions).map(([key, metric]) => [
              key,
              facts(metric, text.metric),
            ])
          ),
        }),
  }
}
