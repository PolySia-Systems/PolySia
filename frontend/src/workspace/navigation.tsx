import { createContext, useContext, type ReactNode } from "react"
export const PrimaryNavigation = createContext<ReactNode>(null)
export const navigationItem =
  "relative inline-flex h-full min-w-target justify-center min-h-target items-center gap-2 [&_svg]:size-4.5 hover:text-primary aria-[current=page]:text-nav-current aria-[current=page]:after:absolute aria-[current=page]:after:inset-x-0 aria-[current=page]:after:-bottom-px aria-[current=page]:after:h-[3px] aria-[current=page]:after:rounded-t-sm aria-[current=page]:after:bg-current @max-[46rem]:aria-[current=page]:hidden "

export function Navigation({ actions }: { actions?: ReactNode }) {
  return (
    <nav
      className="flex flex-wrap items-center self-stretch gap-6 max-[960px]:gap-2 max-[640px]:gap-0 text-sm font-medium text-muted-foreground"
      aria-label="Workspace"
    >
      {useContext(PrimaryNavigation)}
      {actions}
    </nav>
  )
}
