import defaults from "@/generated/defaults.json"
export const initialPreferences = defaults as Pick<
  Workspace & Workspace["preferences"],
  keyof typeof defaults
>
type Workspace = import("@/generated/api/types.gen").WorkspaceResponse
export type DisplayAppearance = {
  shown: "light" | "dark"
  override?: Workspace["preferences"]["appearance"]
  change: (choice: Workspace["preferences"]["appearance"] | "workspace") => void
}
export const modes = { system: "System", light: "Light", dark: "Dark" } satisfies Record<
  Workspace["preferences"]["appearance"],
  string
>
export const spacingOptions = {
  auto: "Auto",
  standard: "Standard",
  compact: "Compact",
} satisfies Record<NonNullable<Workspace["preferences"]["table_spacing"]>, string>
export const periods = {
  day: "Day",
  week: "Week",
  month: "Month",
  all: "All time",
} satisfies Record<Workspace["period"], string>
