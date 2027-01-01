import { createContext, useContext, type ReactNode } from "react"

// This controls presentation and downloads only. Authority remains installation-scoped.
export const Privacy = createContext(false)

export function PrivateDetails({
  children,
  label = "Private details",
}: {
  children: ReactNode
  label?: string
}) {
  return useContext(Privacy) ? (
    <p role="status" className="text-caption text-muted-foreground">
      {label} hidden. To show them, open Profile and settings.
    </p>
  ) : (
    children
  )
}
