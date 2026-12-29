import { useId } from "react"
import { ArrowDownLeft, ArrowUpRight } from "lucide-react"
import { Pages } from "@/components/controls"
import { Button } from "@/components/ui/button"
import {
  Table,
  TableHeader,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
} from "@/components/ui/table"
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetTrigger,
} from "@/components/ui/sheet"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Skeleton } from "@/components/ui/skeleton"
import { formatDecimal } from "@/financial/decimal"
import { utc } from "@/platform/format/time"
import { useAccountPage, type useAccount } from "../state/use-connections"

import type { Inventory } from "./statement"

type Facts = ReturnType<typeof useAccount>

// Both tables share one set of exact IDs, including assets seen on only one side.
// Number lookalikes in lexical order across all pages, never by the current row.
function assetLabels(ids: Set<string>) {
  const groups = new Map<string, string[]>()
  for (const id of ids) {
    if (id.length <= 8) continue
    const short = id.slice(0, 3) + "…" + id.slice(-3)
    const group = groups.get(short) ?? []
    group.push(id)
    groups.set(short, group)
  }
  const labels = new Map<string, string>()
  for (const [short, group] of groups)
    group
      .sort()
      .forEach((id, i) => labels.set(id, group.length === 1 ? short : short + " (" + (i + 1) + ")"))
  return labels
}

function Asset({ id, labels }: { id: string; labels: Map<string, string> }) {
  const label = labels.get(id)
  if (!label) return <span>#{id}</span>
  return (
    <Sheet>
      <SheetTrigger
        render={
          <Button
            variant="plain"
            size="plain"
            className="text-primary underline underline-offset-2"
            aria-label={"Show full asset ID " + label}
          />
        }
      >
        #{label}
      </SheetTrigger>
      <SheetContent side="bottom">
        <SheetHeader>
          <SheetTitle>Asset #{label}</SheetTitle>
          <SheetDescription>Full asset ID</SheetDescription>
        </SheetHeader>
        <code className="select-all wrap-anywhere" dir="ltr">
          {id}
        </code>
      </SheetContent>
    </Sheet>
  )
}

const columns =
  "tabular-nums [&_th]:px-1 [&_td]:px-1 [&_tr>*:first-child]:ps-0 [&_tr>*:last-child]:pe-0 [&_tr>*:not(:first-child)]:text-end " +
  "@max-[18rem]:block @max-[18rem]:[&_thead]:sr-only @max-[18rem]:[&_tbody]:block " +
  "@max-[18rem]:[&_tbody_tr]:grid @max-[18rem]:[&_tbody_tr]:h-auto! @max-[18rem]:[&_td]:h-auto! @max-[18rem]:[&_tbody_tr]:py-3 @max-[18rem]:[&_tbody_tr]:gap-1 " +
  "@max-[18rem]:[&_td]:px-0 @max-[18rem]:[&_td[data-label]]:flex @max-[18rem]:[&_td[data-label]]:flex-wrap @max-[18rem]:[&_td[data-label]]:justify-between " +
  "@max-[18rem]:[&_td[data-label]]:before:content-[attr(data-label)] @max-[18rem]:[&_td[data-label]]:before:text-muted-foreground"
export function Exposure({
  facts: { cash, held, reading, waiting },
  open,
  orderId,
  toggle,
  inspect,
  ordersOnly,
}: {
  ordersOnly?: boolean
  facts: Facts
  open: boolean
  orderId: string
  toggle: (open: boolean) => void
  inspect?: (view: Inventory) => void
}) {
  const complete = held?.coverage === "complete" && (!inspect || held.redeemable_covered)
  const inventory = held?.positions ?? []
  const holdings = new Map(
    (held?.positions
      ? inventory.filter((row) => row.state === "OPEN")
      : (held?.holdings ?? [])
    ).map((h) => [h.asset, h.shares])
  )
  const due = new Map(
    inventory.filter((row) => row.state === "REDEEMABLE").map((h) => [h.asset, h.shares])
  )
  const ambiguous = new Set(inventory.map((r) => r.asset)).size !== inventory.length
  const sells = cash?.sell_commitments
  const ids = new Set([...holdings.keys(), ...due.keys(), ...Object.keys(sells ?? {})])
  const orders = cash?.orders
  const labels = assetLabels(new Set([...ids, ...(orders ?? []).map((o) => o.asset)]))
  const shares = useAccountPage([...ids], inspect && orders?.length ? 2 : 8)
  const activity = useAccountPage(orders ?? [])
  const shareId = useId()
  return (
    <section className="@container grid gap-1 min-w-0 content-start @max-[42rem]:order-2 border-t px-3 py-2 @min-[42rem]:px-4 @min-[56rem]:border-t-0 @min-[56rem]:border-s">
      {ordersOnly ? (
        <>
          <h3 className="text-base">Wallet-wide orders</h3>
          <p>Orders can still fill. Check Polymarket for cancellation and settlement.</p>
        </>
      ) : (
        <>
          <div className="flex flex-wrap gap-x-3 items-center">
            <h3 className="text-base me-auto" id={shareId} tabIndex={-1}>
              Shares by asset
            </h3>
            {inspect &&
              held &&
              (["open", "redeemable"] as const).map((view) => (
                <Button
                  key={view}
                  variant="plain"
                  size="plain"
                  className="text-primary underline underline-offset-2"
                  onClick={() => inspect(view)}
                >
                  {view === "open" ? "Open positions" : "Redeemable positions"}
                </Button>
              ))}
          </div>
          {reading ? (
            <Skeleton className="h-9" role="status" aria-label="Checking positions" />
          ) : !complete ? (
            <p role="status">
              {ambiguous
                ? "Conflicting positions. Check the asset at Polymarket."
                : !held
                  ? "Positions unknown"
                  : "Incomplete positions. Check missing shares in the statement."}
            </p>
          ) : (
            !holdings.size &&
            !due.size && (
              <p>{inspect ? "No positions in the open or redeemable feeds." : "No positions"}</p>
            )
          )}
          {!!ids.size && (
            <>
              <Table density="records" aria-label="Shares by asset" className={columns}>
                <TableHeader>
                  <TableRow>
                    <TableHead>Asset</TableHead>
                    <TableHead>{inspect ? "Open" : "Held"}</TableHead>
                    {inspect && <TableHead>Redeemable</TableHead>}
                    <TableHead>Committed to sell</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shares.rows.map((id) => (
                    <TableRow key={id}>
                      <TableCell className="font-semibold">
                        <Asset id={id} labels={labels} />
                      </TableCell>
                      <TableCell data-label={inspect ? "Open" : "Held"}>
                        {holdings.has(id)
                          ? formatDecimal(holdings.get(id)!)
                          : inspect && held?.coverage === "complete"
                            ? "None listed"
                            : "Unknown"}
                      </TableCell>
                      {inspect && (
                        <TableCell data-label="Redeemable">
                          {due.has(id)
                            ? formatDecimal(due.get(id)!)
                            : held?.redeemable_covered
                              ? "None listed"
                              : "Unknown"}
                        </TableCell>
                      )}
                      <TableCell data-label="Committed to sell">
                        {sells?.[id] != null
                          ? formatDecimal(sells[id])
                          : sells
                            ? "None listed"
                            : "Unknown"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <Pages
                resultsId={shareId}
                paging={shares.paging}
                next={shares.next}
                labels={["Previous assets", "Next assets"]}
              />
            </>
          )}
        </>
      )}
      <p className="text-caption text-muted-foreground flex flex-wrap gap-x-1.5">
        {held && <span>Held {utc(held.observed)}</span>}
        {orders && (
          <span>
            {held && "· "}Orders {utc(cash.observed)}
          </span>
        )}
      </p>
      {waiting ? (
        <Skeleton className="h-9" role="status" aria-label="Checking orders" />
      ) : !orders ? (
        <p>Open orders unverified</p>
      ) : !orders.length ? (
        <p>No open orders</p>
      ) : (
        <Collapsible open={open} onOpenChange={toggle} className="min-w-0 border-t">
          <CollapsibleTrigger id={orderId}>
            {orders.length} open {orders.length === 1 ? "order" : "orders"}
          </CollapsibleTrigger>
          <CollapsibleContent>
            <Table density="records" aria-label="Open orders" className={columns}>
              <TableHeader>
                <TableRow>
                  <TableHead>{orders.some((o) => o.terms) ? "Order · Origin" : "Order"}</TableHead>
                  <TableHead>Shares filled</TableHead>
                  <TableHead>pUSD / share</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {activity.rows.map((o, i) => (
                  <TableRow
                    key={[
                      o.asset,
                      o.side,
                      o.price,
                      o.original,
                      o.matched,
                      activity.paging.page,
                      i,
                    ].join(":")}
                  >
                    <TableCell>
                      {o.order_id && !o.terms && (
                        <p className="text-caption wrap-anywhere select-all">
                          {o.order_id} · {o.outside ? "Outside this writer" : "Origin unknown"}
                        </p>
                      )}
                      <div className="flex items-center flex-wrap gap-x-1.5">
                        <span className="inline-flex items-center gap-1 font-semibold">
                          {o.side === "BUY" ? (
                            <ArrowDownLeft aria-hidden className="size-4 text-primary" />
                          ) : (
                            <ArrowUpRight aria-hidden className="size-4 text-muted-foreground" />
                          )}
                          {o.side === "BUY" ? "Buy" : "Sell"}
                        </span>
                        <span className="text-muted-foreground">
                          <Asset id={o.asset} labels={labels} />
                        </span>
                        {o.terms && (
                          <Sheet>
                            <SheetTrigger
                              render={
                                <Button
                                  variant="plain"
                                  size="plain"
                                  className="text-primary underline underline-offset-2"
                                />
                              }
                            >
                              Order details <span className="sr-only">{o.order_id}</span>
                            </SheetTrigger>
                            <SheetContent
                              side="bottom"
                              className="wrap-anywhere overflow-y-auto max-h-dvh"
                            >
                              <SheetHeader>
                                <SheetTitle>
                                  Open · {o.side} · {o.terms.kind} · {o.terms.outcome}
                                </SheetTitle>
                                <SheetDescription>
                                  Order <code>{o.order_id}</code> ·{" "}
                                  {o.outside
                                    ? "Verified resting order outside this writer"
                                    : "Origin unknown"}
                                </SheetDescription>
                              </SheetHeader>
                              <p>
                                Asset <code>{o.asset}</code> · Condition{" "}
                                <code>{o.terms.market}</code>
                              </p>
                              <p>
                                {o.matched} of {o.original} shares filled at a limit of {o.price}{" "}
                                pUSD/share
                              </p>
                              <p>
                                {o.terms.remaining} shares remaining · {o.terms.committed}{" "}
                                {o.terms.unit} committed before fees
                              </p>
                              <p>Opened {utc(o.terms.created)}</p>
                              <p>
                                {o.terms.expires
                                  ? "Expires " + utc(o.terms.expires)
                                  : "No expiry reported"}
                              </p>
                            </SheetContent>
                          </Sheet>
                        )}
                      </div>
                    </TableCell>
                    <TableCell data-label="Shares filled">
                      {formatDecimal(o.matched)} of {formatDecimal(o.original)}
                    </TableCell>
                    <TableCell data-label="pUSD / share">{formatDecimal(o.price)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <Pages
              resultsId={orderId}
              paging={activity.paging}
              next={activity.next}
              labels={["Previous orders", "Next orders"]}
            />
            <Button
              variant="plain"
              size="plain"
              onClick={() => {
                const risk = document.getElementById(orderId + "-risk")
                risk?.focus({ preventScroll: true })
                risk?.scrollIntoView({ block: "center" })
              }}
            >
              Back to cash and order risk
            </Button>
          </CollapsibleContent>
        </Collapsible>
      )}
    </section>
  )
}
