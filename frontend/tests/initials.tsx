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

// Substitute a text glyph through the same asset import in the disposable build.
export default 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><text y="18">P</text></svg>'
