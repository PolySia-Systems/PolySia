import type { ResearchTools } from "@/workspace/research"
import { Star, ArrowUpRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet"
import { WalletAddress } from "@/financial/identity"

export function Watchlist({
  marks: [stars, toggle],
  open,
  change,
  inspect,
}: {
  marks: ResearchTools["marks"]
  open: boolean
  change: (open: boolean) => void
  inspect: (address: string) => void
}) {
  return (
    <Sheet open={open} onOpenChange={change}>
      <SheetContent className="w-full max-w-[32rem]">
        <SheetHeader>
          <SheetTitle>Watchlist</SheetTitle>
          <SheetDescription>
            Public traders starred in this tab across all ranking pages. This list does not start
            monitoring or place orders.
          </SheetDescription>
        </SheetHeader>
        {stars.size ? (
          <ul className="divide-y">
            {[...stars].map((address) => (
              <li key={address} className="py-3">
                <WalletAddress address={address} compact />
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <Button variant="plain" onClick={() => inspect(address)}>
                    Open profile <ArrowUpRight aria-hidden />
                  </Button>
                  <Button variant="ghost" onClick={() => toggle(address)}>
                    <Star className="fill-current text-primary" aria-hidden />
                    Unstar
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <div className="grid justify-items-center text-center gap-2 py-10">
            <Star className="text-muted-foreground" aria-hidden />
            <h3>Your watchlist is empty</h3>
            <p className="text-muted-foreground">Star a trader in Discovery to see them here.</p>
          </div>
        )}
      </SheetContent>
    </Sheet>
  )
}
