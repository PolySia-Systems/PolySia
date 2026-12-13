type Workspace = import("@/generated/workspace.cjs").Result
export const modes = { system: "System", light: "Light", dark: "Dark" } satisfies Record<
  Workspace["preferences"]["appearance"],
  string
>
export const periods = {
  day: "Day",
  week: "Week",
  month: "Month",
  all: "All time",
} satisfies Record<Workspace["period"], string>
