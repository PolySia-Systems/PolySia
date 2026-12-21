import { useState } from "react"
import { createRoot } from "react-dom/client"
import { Pages } from "@/components/controls"
import { Button } from "@/components/ui/button"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet"
import { formatDecimal } from "@/financial/decimal"
import "@/components/theme.css"
import { matchLabel } from "@/domain/run"
import { PriceComparison, MetricValue } from "@/financial/values"

function Directory() {
  const [cursor, setCursor] = useState("")
  return (
    <section aria-label="Accounts">
      <p role="status" id="accounts" tabIndex={-1}>
        {cursor || "First page"}
      </p>
      {cursor && <Button variant="record">Forward · Portfolio</Button>}
      <Pages
        resultsId="accounts"
        next={cursor ? null : "Second page"}
        paging={{
          page: cursor ? 2 : 1,
          cycle: () => false,
          more: setCursor,
          back: () => setCursor(""),
        }}
      />
    </section>
  )
}

function Comparison() {
  const at = "2026-12-01T10:00:00.001Z"
  return (
    <section aria-label="Price, result and order">
      <PriceComparison
        decision={{
          status: "no_match",
          sample: {
            source: "Fixture",
            observed_at: at,
            trade_at: at,
            sample_size: 1,
            stale: false,
            more: false,
            price: "0.499999",
            side: "BUY",
            shares: "5",
            market: "Sample",
            outcome: "Yes",
            outcome_index: 1,
            book: {
              ask: "0.51",
              bid: "0.49",
              bid_size: "5",
              ask_size: "6",
              at,
              minimum: "1",
              minimum_cost: "0.515100",
              depth: "6",
              tick: "0.01",
              received_ms: Date.parse(at),
              source_ms: Date.parse(at),
            },
          },
        }}
      />
      <div>
        Position PnL · <MetricValue kind="change" value="-0.00000001" /> USD
      </div>
      <strong className="text-operation">
        {matchLabel(
          {
            status: "CANCELED",
            events: [],
            fills: [{ size: "2", price: "0.39", trade_id: "sale" }],
          },
          { side: "SELL", size: "10", limit: "0.39" }
        )}
      </strong>
      <div>8 shares still held</div>
    </section>
  )
}

function Sample() {
  const [calls, record] = useState(0)
  return (
    <>
      {[null, "0", "2.0000", "-0.00001", "12345678901234567890.0000"].map((value) => (
        <p key={value ?? "missing"}>
          <span>{formatDecimal(value)}</span>
          <MetricValue kind="change" value={value} />
        </p>
      ))}
      <Sheet>
        <SheetTrigger>Review amount</SheetTrigger>
        <SheetContent>
          <SheetTitle>Amount</SheetTitle>
          <SheetDescription>Signed change</SheetDescription>
          <Button disabled>Unavailable</Button>
          <Button onClick={() => record((count) => count + 1)}>Record</Button>
          <output>{calls}</output>
        </SheetContent>
      </Sheet>
      <Directory />
      <Comparison />
    </>
  )
}
createRoot(document.body.appendChild(document.createElement("main"))).render(<Sample />)
