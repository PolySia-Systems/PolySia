import { useState, useContext } from "react"
import { useSaved, useFilterText } from "./state/use-profile"
import { Privacy } from "@/components/private"
import { TraderMark } from "@/components/wallet-mark"
import { Input } from "@/components/ui/input"
import { ChoiceMenu } from "@/components/controls"
import { matchesList } from "@/workspace/page-tools"
import { savedReadings } from "@/domain/study"
import { ReadingValue } from "@/financial/reading"
import { utc } from "@/platform/format/time"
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
  marks: [stars, toggle, names],
  open,
  change,
  inspect,
  library,
}: {
  marks: ResearchTools["marks"]
  open: boolean
  change: (open: boolean) => void
  library: () => void
  inspect: (address: string) => void
}) {
  const [query, search] = useState("")
  const [kind, filter] = useState<"all" | "saved" | "notes">("all")
  const [order, sort] = useState<"added" | "name" | "address">("added")
  const text = useFilterText()
  const masked = useContext(Privacy)
  const saved = useSaved(open && stars.size > 0 && !masked)
  const available = !masked && !saved.error && !!saved.data
  const records = new Map<string, NonNullable<typeof saved.data>[number]>()
  if (available)
    for (const row of saved.data ?? []) {
      if (row.visible && (row.family === "predictions" || !records.has(row.address)))
        records.set(row.address, row)
    }
  const visible = [...stars]
    .map((address) => ({ address, record: records.get(address) }))
    .filter(
      ({ address, record }) =>
        (!available || kind === "all" || (kind === "notes" ? record?.note.trim() : record)) &&
        matchesList(query, address, names.get(address), record?.label, record?.name, record?.note)
    )
  if (order !== "added")
    visible.sort((a, b) => {
      const label = (item: typeof a) =>
        order === "name"
          ? item.record?.label || item.record?.name || names.get(item.address) || item.address
          : item.address
      return label(a).localeCompare(label(b)) || a.address.localeCompare(b.address)
    })
  const reset = () => {
    search("")
    filter("all")
    sort("added")
    text.clear()
  }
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
          <>
            <div className="grid gap-3">
              <Input
                type="search"
                name="watchlist-search"
                aria-label="Search watchlist"
                autoComplete="off"
                placeholder={available ? "Name, address or research note" : "Wallet address"}
                value={query}
                {...text.field(search)}
              />
              {text.warning && <p role="alert">{text.warning}</p>}
              {masked && <p>Research details hidden.</p>}
              {!masked && saved.error && (
                <p role="status">
                  Saved research unavailable.{" "}
                  <Button variant="ghost" onClick={() => void saved.refetch()}>
                    Retry
                  </Button>
                </p>
              )}
              <div className="flex flex-wrap gap-2 items-center">
                {available && (
                  <ChoiceMenu
                    label="Filter watchlist"
                    options={{ all: "All traders", saved: "In Library", notes: "With notes" }}
                    value={kind}
                    onChange={filter}
                  />
                )}
                <ChoiceMenu
                  label="Sort watchlist"
                  options={{ added: "Star order", name: "Name", address: "Address" }}
                  value={order}
                  onChange={sort}
                />
                <Button variant="ghost" onClick={reset}>
                  Reset
                </Button>
              </div>
              <div className="flex items-center justify-between flex-wrap text-caption text-muted-foreground">
                <span role="status">
                  {visible.length} of {stars.size} starred
                </span>
                <Button variant="plain" onClick={library}>
                  Research library <ArrowUpRight aria-hidden />
                </Button>
              </div>
            </div>
            {visible.length === 0 ? (
              <p>No traders match these filters.</p>
            ) : (
              <ul className="divide-y border-t">
                {visible.map(({ address, record }) => {
                  const readings = record && savedReadings(record)
                  return (
                    <li key={address} className="py-3 grid gap-2 wrap-anywhere">
                      <div className="flex items-center gap-2">
                        <TraderMark address={address} className="size-8" />
                        <div className="min-w-0">
                          {(record || names.has(address)) && (
                            <strong>
                              <bdi>{record?.label || record?.name || names.get(address)}</bdi>
                            </strong>
                          )}
                          <WalletAddress address={address} compact />
                        </div>
                        <Button className="ms-auto" variant="ghost" onClick={() => toggle(address)}>
                          <Star className="fill-current text-primary" aria-hidden /> Unstar
                        </Button>
                      </div>
                      {record && (
                        <>
                          <p className="text-caption text-muted-foreground">
                            Library · {record.family} · {utc(record.saved_at)}
                          </p>
                          {record.note && (
                            <p className="whitespace-pre-wrap text-sm">
                              <bdi>{record.note}</bdi>
                            </p>
                          )}
                          {readings?.leader_curve?.series && (
                            <div className="max-w-40">
                              Leader trend · USDC
                              <ReadingValue
                                id="leader_curve"
                                result={readings.leader_curve}
                                dense
                              />
                            </div>
                          )}
                          {readings?.copy_net && (
                            <p>
                              Simulated net · USD{" "}
                              <ReadingValue id="copy_net" result={readings.copy_net} dense />
                            </p>
                          )}
                        </>
                      )}
                      <Button
                        className="justify-self-start"
                        variant="plain"
                        onClick={() => inspect(address)}
                      >
                        Open profile <ArrowUpRight aria-hidden />
                      </Button>
                    </li>
                  )
                })}
              </ul>
            )}
          </>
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
