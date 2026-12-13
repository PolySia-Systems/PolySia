import { useState } from "react"
import { Check, Copy } from "lucide-react"
import { nameOf, shortAddress, type Trader } from "@/research"
import { Button } from "@/components/ui/button"

export function Identity({ row }: { row: Trader }) {
  const name = nameOf(row)
  const initials =
    name === shortAddress(row.address)
      ? row.address.slice(2, 4)
      : name
          .split(/[ ._-]/)
          .filter(Boolean)
          .slice(0, 2)
          .map((s) => Array.from(s)[0])
          .join("")
          .toUpperCase()
  return (
    <span className="identity">
      <span
        aria-hidden="true"
        className="monogram"
        data-hue={parseInt(row.address.slice(-4), 16) % 7}
      >
        {initials}
      </span>
      <span className="identity-text">
        <b dir="auto">{name}</b>
        {name !== shortAddress(row.address) && (
          <span className="address-short">{shortAddress(row.address)}</span>
        )}
      </span>
    </span>
  )
}

export function WalletAddress({ address }: { address: string }) {
  const [message, setMessage] = useState("")
  return (
    <div className="wallet-address">
      <div>
        <code dir="ltr">{address}</code>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Copy full wallet address"
          title="Copy full wallet address"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(address)
              setMessage("Address copied.")
            } catch {
              setMessage("Copy unavailable. Select the full address above to copy it.")
            }
          }}
        >
          {message === "Address copied." ? <Check /> : <Copy />}
        </Button>
      </div>
      <span role="status">{message}</span>
    </div>
  )
}
