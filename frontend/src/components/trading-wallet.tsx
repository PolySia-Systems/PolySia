import { ChoiceMenu, Segments } from "@/components/controls"

export function TradingWallet({
  accounts,
  value,
  choose,
  busy,
}: {
  accounts: readonly { label: string; wallet: string }[]
  value: string
  choose: (wallet: string) => void
  busy: boolean
}) {
  const unique = new Set(accounts.map((a) => a.label.trim().toLowerCase())).size === accounts.length
  const options = Object.fromEntries(
    accounts.map((a) => [a.wallet, unique ? a.label : a.label + " · " + a.wallet])
  )
  const props = { label: "Trading wallet", options, value, onChange: choose, disabled: busy }
  return accounts.length > 3 || !unique ? (
    <ChoiceMenu {...props} placeholder="Choose a wallet" className="w-full max-w-sm" />
  ) : (
    <Segments {...props} icons={{ [value]: <span aria-hidden>✓</span> }} />
  )
}
