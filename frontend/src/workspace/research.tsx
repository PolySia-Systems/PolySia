import type { MouseEvent } from "react"
import { useSidebar } from "@/components/ui/sidebar"
import { shortAddress } from "@/domain/wallet"
import { TraderMark } from "@/components/wallet-mark"
import { GitCompareArrows, Star } from "lucide-react"
import { Button } from "@/components/ui/button"
import { QuickAccess, type useStarredTraders } from "@/workspace/page-tools"

export type ResearchTools = {
  marks: ReturnType<typeof useStarredTraders>
  watch: () => void
  inspect: (address: string) => void
}

export function ResearchShortcuts({
  marks: [stars],
  inspect,
  watch,
  compare,
  disabled,
}: ResearchTools & {
  compare: (trigger: HTMLButtonElement) => void
  disabled?: boolean
}) {
  const { setOpen } = useSidebar()
  // Read the invoking control before a drawer close remounts the rail.
  function invoke(action: () => void) {
    action()
    setOpen(false)
  }
  return (
    <QuickAccess>
      <hr />
      <Button
        className="nav"
        variant="ghost"
        aria-label="Watchlist"
        title="Watchlist"
        onClick={() => invoke(watch)}
      >
        <Star aria-hidden />
        <small>Watchlist</small>
      </Button>
      <Button
        className="nav"
        variant="ghost"
        id="rail-compare-traders"
        aria-label="Compare traders"
        title="Compare"
        disabled={disabled}
        onClick={(event: MouseEvent<HTMLButtonElement>) =>
          invoke(() => compare(event.currentTarget))
        }
      >
        <GitCompareArrows aria-hidden />
        <small>Compare</small>
      </Button>
      {[...stars].slice(0, 3).map((address) => (
        <Button
          className="nav"
          variant="ghost"
          key={address}
          aria-label={"Open starred trader " + address}
          title={address}
          onClick={() => invoke(() => inspect(address))}
        >
          <TraderMark address={address} />
          <small>{shortAddress(address)}</small>
        </Button>
      ))}
    </QuickAccess>
  )
}
