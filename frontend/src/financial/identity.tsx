import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Fragment, useRef, useState, type CSSProperties } from "react"
import { Check, Copy } from "lucide-react"
import { nameOf, shortAddress, type WalletSet, type WalletIdentity } from "@/domain/wallet"
import { Button } from "@/components/ui/button"

import { WalletMark } from "./wallet-mark"

export function Identity({
  row,
  compact = false,
  showMark = false,
  wallets,
  nameOnly,
}: {
  row: WalletIdentity
  compact?: boolean
  showMark?: boolean
  wallets?: WalletSet
  nameOnly?: boolean
}) {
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
  const seed = Array.from(row.address).reduce(
    (hash, c) => Math.imul(hash ^ c.charCodeAt(0), 16777619) >>> 0,
    2166136261
  )
  // Mix both halves so related addresses are less likely to share the same tint.
  const hue = ((seed ^ (seed >>> 16)) >>> 0) % 360
  return (
    <span translate="no" className="flex items-center min-w-0 gap-2.5 @max-[75rem]:gap-2">
      <Avatar
        aria-hidden="true"
        className={
          compact
            ? "size-[2.25rem] text-compact @max-[75rem]:size-[2.125rem] @max-[57rem]:size-[1.875rem] @max-[36rem]:size-7 " +
              (nameOnly || showMark ? "@max-[18rem]:hidden" : "@max-[26rem]:hidden")
            : "size-[2.625rem] text-base @max-[18rem]:hidden"
        }
        style={{ "--hue": hue } as CSSProperties}
      >
        <AvatarFallback className="[&>span]:sr-only [&>svg]:block">
          <span>{initials}</span>
          <WalletMark seed={seed} />
        </AvatarFallback>
      </Avatar>
      <span className="grid min-w-0 gap-0.5 text-start">
        <b
          dir="auto"
          title={name}
          className={
            compact
              ? "truncate @max-[18rem]:whitespace-normal @max-[18rem]:wrap-anywhere text-foreground font-[625] tracking-[-.018em] @min-[36rem]:text-caption @min-[46rem]:text-sm"
              : "wrap-anywhere text-lg font-semibold tracking-tight"
          }
        >
          {name}
        </b>
        {compact &&
          !nameOnly &&
          (wallets?.marks(row.address) ? (
            <WalletReference address={row.address} wallets={wallets} />
          ) : (
            name !== shortAddress(row.address) && (
              <span
                dir="ltr"
                className="font-mono text-xs font-normal text-muted-foreground wrap-anywhere"
              >
                {shortAddress(row.address)}
              </span>
            )
          ))}
      </span>
    </span>
  )
}

export function WalletReference({
  address,
  wallets,
  abbreviate = false,
}: {
  address: string
  wallets?: WalletSet
  abbreviate?: boolean
}) {
  const marks = wallets?.marks(address)
  return (
    <bdi
      dir="ltr"
      translate="no"
      className="select-all font-mono text-xs @min-[51rem]:text-sm font-normal text-muted-foreground wrap-anywhere"
    >
      {abbreviate && !marks ? (
        shortAddress(address)
      ) : (
        <>
          {address.slice(0, 2)}
          {address
            .slice(2)
            .match(/.{1,4}/g)
            ?.map((part, i) => (
              <Fragment key={i}>
                {i === 5 && <wbr />}
                {marks?.has(2 + i * 4) ? (
                  <strong className="font-bold text-primary bg-picked underline decoration-2 underline-offset-4">
                    {part}
                  </strong>
                ) : (
                  part
                )}
              </Fragment>
            ))}
        </>
      )}
    </bdi>
  )
}

export function WalletAddress({
  address,
  wallets,
  compact = false,
}: {
  address: string
  wallets?: WalletSet
  compact?: boolean
}) {
  return <AddressCopy key={address} address={address} compact={compact} wallets={wallets} />
}
function AddressCopy({
  address,
  compact,
  wallets,
}: {
  address: string
  compact: boolean
  wallets?: WalletSet
}) {
  const attempt = useRef(0)
  const [result, setResult] = useState<"copied" | "denied">()
  return (
    <div>
      <div className={"flex items-center justify-between gap-2 " + (compact ? "" : "my-2.5")}>
        <code
          className="select-all font-mono text-xs text-muted-foreground text-balance wrap-anywhere"
          dir="ltr"
        >
          <WalletReference address={address} wallets={wallets} />
        </code>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Copy full wallet address"
          title="Copy full wallet address"
          onClick={async () => {
            const current = ++attempt.current
            setResult(undefined)
            try {
              await navigator.clipboard.writeText(address)
              if (attempt.current === current) setResult("copied")
            } catch {
              if (attempt.current === current) setResult("denied")
            }
          }}
        >
          {result === "copied" ? <Check /> : <Copy />}
        </Button>
      </div>
      <span className="text-caption text-muted-foreground empty:hidden" role="status">
        {result === "copied" && "Wallet address copied."}
        {result === "denied" && "Copy unavailable. Select the full address above to copy it."}
      </span>
    </div>
  )
}
