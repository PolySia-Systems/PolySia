import type { ReactNode } from "react"

// A text-only replacement for the shared avatar in both blocks.
export function Avatar({ children }: { children: ReactNode }) {
  return (
    <small aria-hidden="true" data-initials>
      {children}
    </small>
  )
}
export function AvatarFallback({ children }: { children: ReactNode }) {
  return <>{children}</>
}
