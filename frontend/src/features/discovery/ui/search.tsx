import { Alert } from "@/components/ui/alert"
import { Globe, ArrowLeft } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Field, FieldLabel } from "@/components/ui/field"
import {
  Sheet,
  SheetTrigger,
  SheetContent,
  SheetTitle,
  SheetDescription,
  SheetHeader,
} from "@/components/ui/sheet"
import { Identity, WalletAddress } from "@/financial/identity"
import { ReadFailure, Pages, toolbar } from "@/components/controls"
import { observationTime } from "@/platform/format/time"
import { useLookup } from "../state/use-profile"
import type { Standing } from "../state/use-standing"
import { markets, periods } from "../model/scope"
import { Profile } from "./standing"
export function WatchedProfile({
  address,
  zone,
  research,
  close,
}: {
  address: string
  zone: string
  research: Standing
  close: () => void
}) {
  return (
    <Sheet
      open
      onOpenChange={(shown) => {
        if (!shown) close()
      }}
    >
      <SheetContent className="w-full max-w-[32rem]">
        <SheetHeader>
          <SheetTitle>Trader profile</SheetTitle>
          <SheetDescription>Public profile from your watchlist</SheetDescription>
        </SheetHeader>
        <WalletAddress address={address} />
        <Profile research={research} zone={zone} address={address} />
      </SheetContent>
    </Sheet>
  )
}
export function SearchWallet({ research, zone }: { research: Standing; zone: string }) {
  const s = useLookup(research.search)
  const { family, period, category } = research.scope
  const { data, error, isFetching } = s.results
  return (
    <Sheet>
      <SheetTrigger
        render={
          <Button
            variant="ghost"
            className={toolbar.field + " text-muted-foreground hover:text-foreground"}
            title="Search public profiles or paste an address"
          />
        }
      >
        <Globe aria-hidden className="@max-[53rem]:hidden" />{" "}
        <span className="@max-[53rem]:sr-only">Find a trader</span>
        <span className="@min-[53rem]:hidden" aria-hidden>
          Find
        </span>
      </SheetTrigger>
      <SheetContent className="w-full max-w-[32rem]">
        <SheetHeader>
          <SheetTitle>Find a trader</SheetTitle>
          <SheetDescription>
            Search public profiles or paste a full address. Check the address before reviewing{" "}
            {markets[family]} · {category ?? "all"} · {periods[period]}.
          </SheetDescription>
        </SheetHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            s.submit()
          }}
        >
          <Field>
            <FieldLabel htmlFor="find">Name, @handle, Polymarket profile URL or address</FieldLabel>
            <div className="flex gap-2">
              <Input
                name="wallet-search"
                spellCheck={false}
                id="find"
                autoComplete="off"
                placeholder="Name, @handle or 0x…"
                maxLength={150}
                required
                value={s.input}
                aria-invalid={s.invalid}
                aria-describedby={s.invalid ? "find-error" : undefined}
                onChange={(e) => s.setInput(e.target.value)}
              />
              <Button type="submit" disabled={isFetching}>
                Find
              </Button>
            </div>
          </Field>
          {s.invalid && (
            <Alert id="find-error">
              Enter 2–80 characters, a complete 0x address or an HTTPS polymarket.com profile link.
              Keep private keys out of search.
            </Alert>
          )}
        </form>
        {s.selected ? (
          <div className="border-t py-4">
            <Button className="mb-3" variant="ghost" onClick={() => s.select(undefined)}>
              <ArrowLeft className="rtl:-scale-x-100" />
              Back to search
            </Button>
            <Identity row={s.selected} />
            <WalletAddress address={s.selected.address} />
            <Profile research={research} zone={zone} address={s.selected.address} />
          </div>
        ) : s.term ? (
          <div className="grid gap-3">
            <h3>Public matches for “{s.term}”</h3>
            {isFetching && <p role="status">Finding profiles…</p>}
            {error && (
              <ReadFailure error={error} retry={() => s.results.refetch()} retained={!!data} />
            )}
            {data && (
              <>
                <p className="text-muted-foreground">
                  {data.stale ? "Stale · " : ""}
                  {data.source} · {observationTime(data.observed_at, zone, true)}
                </p>
                {!data.profiles.length && (
                  <p>
                    No profiles on this page. Try another name or paste the full wallet address.
                  </p>
                )}
                {data.profiles.map((row, i) => (
                  <div className="border-t pt-3" key={row.address + i}>
                    <Identity row={row} />
                    <WalletAddress address={row.address} />
                    <Button variant="outline" onClick={() => s.select(row)}>
                      Inspect wallet
                    </Button>
                  </div>
                ))}
                {data.depth_limited && <p>Provider search limit reached.</p>}
                <Pages paging={s.paging} next={data.next_cursor} />
              </>
            )}
          </div>
        ) : (
          <p className="text-muted-foreground">
            Names can match several wallets. A name alone cannot identify a trader.
          </p>
        )}
      </SheetContent>
    </Sheet>
  )
}
