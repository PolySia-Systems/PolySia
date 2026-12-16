import { createContext, useContext, type ReactNode } from "react"
export const PrimaryNavigation = createContext<ReactNode>(null)

export function Navigation({ actions }: { actions?: ReactNode }) {
  return (
    <nav
      className="flex flex-wrap items-center self-stretch gap-4 max-[960px]:gap-2 max-[640px]:gap-0 text-sm font-medium text-muted-foreground"
      aria-label="Workspace"
    >
      {useContext(PrimaryNavigation)}
      {actions}
    </nav>
  )
}
