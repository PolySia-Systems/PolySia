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
import { MetricValue } from "@/financial/values"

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
    </>
  )
}
createRoot(document.body.appendChild(document.createElement("main"))).render(<Sample />)
