import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Fragment, useId, useRef, useState, type CSSProperties } from "react"
import { Check, Copy } from "lucide-react"
import { nameOf, shortAddress, type WalletSet, type WalletIdentity } from "@/domain/wallet"
import { Button } from "@/components/ui/button"

// Decorative wallet marks never substitute for the address or collision highlights.
function WalletMark({ seed }: { seed: number }) {
  const x = 9 + ((seed >>> 8) % 18)
  const y = 8 + ((seed >>> 18) % 8)
  const sky = useId()
  const pattern = seed % 9
  return (
    <svg
      viewBox="0 0 36 36"
      className="hidden size-full rounded-full"
      aria-hidden
      fill="currentColor"
    >
      <defs>
        <radialGradient id={sky} cx={x / 36} cy={y / 36} r=".78">
          <stop offset="0" stopColor="currentColor" stopOpacity=".92" />
          <stop offset=".55" className="text-avatar-sky" stopColor="currentColor" />
          <stop offset="1" className="text-avatar-sky" stopColor="currentColor" stopOpacity=".08" />
        </radialGradient>
      </defs>
      <rect width="36" height="36" fill={"url(#" + sky + ")"} />
      <path d="M12 4l.6 1.8 1.8.6-1.8.6-.6 1.8-.6-1.8-1.8-.6 1.8-.6Z" opacity=".8" />
      <circle cx="23" cy="5" r=".7" opacity=".8" />
      <circle cx="6" cy="13" r=".65" />
      {pattern === 0 ? (
        <>
          <path d="M-1 27L9 16L13 19L21 6L38 27V36H0Z" className="fill-avatar" />
          <path d="M12 21L21 6L29 16L23 14L21 17L18 14Z" />
          <path d="M0 26L9 16L13 19L9 18Z" />
          <path
            d="M0 30L9 16L7 24L13 19L10 28L21 6L20 21L23 16L31 31Z"
            className="fill-avatar-sky"
            opacity=".37"
          />
          <circle cx="8" cy="10" r="2" />
        </>
      ) : pattern === 1 ? (
        <>
          <circle cx={x} cy={y + 4} r="9" />
          <path d="M1 14H35M0 16H36" strokeWidth=".6" className="stroke-avatar" opacity=".32" />
          <path className="fill-avatar" d="M0 18Q6 16 15 20T36 17V36H0Z" />
          {[21, 25, 29].map((v) => (
            <path key={v} stroke="currentColor" fill="none" d={"M0 " + v + "q8 -3 16 0t21 -2"} />
          ))}
        </>
      ) : pattern === 2 ? (
        <>
          <path d="M3 16L31 5L22 30L15 22L10 25L10 19Z" />
          <path d="M10 19L27 9L15 22L10 25Z" className="fill-avatar" opacity=".8" />
        </>
      ) : pattern === 3 ? (
        <>
          <circle cx="18" cy="18" r="10.5" className="fill-avatar" />
          <path d="M9 21C9 8 19 6 25 12C18 8 13 14 9 21" />
          <ellipse
            cx="18"
            cy="18"
            rx="17"
            ry="3"
            transform="rotate(-32 18 18)"
            strokeWidth="1.6"
            fill="none"
            stroke="currentColor"
          />
          <circle cx="9" cy="6" r="1.6" />
        </>
      ) : pattern === 4 ? (
        <>
          <path d="M5 6L16 11H21L31 6L29 22L18 32L6 22Z" className="fill-avatar" />
          <path d="M6 22L12 12L17 23L18 30ZM29 22L24 12L19 23L18 30Z" />
          <path d="M10 18L15 20L14 22ZM26 18L21 20L22 22Z" className="fill-avatar" />
        </>
      ) : pattern === 6 ? (
        <>
          <circle cx="18" cy="18" r="13" stroke="currentColor" fill="none" strokeWidth="1.25" />
          <path d="M25 6 21 21 10 30 14 15Z" />
          <path d="M25 6 18 18 14 15Z M10 30 18 18 21 21Z" className="fill-avatar" />
          <circle cx="18" cy="18" r="2" />
        </>
      ) : pattern === 7 ? (
        <>
          <path d="M1 22Q14 2 28 12Q18 9 18 18T36 21V36H0Z" />
          <path
            d="M0 26Q8 23 17 26T36 26M0 29Q8 26 17 29T36 29"
            strokeWidth="1.25"
            className="stroke-avatar"
            fill="none"
          />
          <circle cx="25" cy="17" r="4" className="fill-avatar" />
        </>
      ) : pattern === 8 ? (
        <>
          <circle cx={x} cy="14" r="9" />
          <path className="fill-avatar" d="M0 18Q9 15 18 18T36 18V36H0Z" />
          <path
            d="M0 19Q10 16 18 19T36 19M3 22Q9 20 18 22T33 22M6 25Q11 24 18 25T30 25M9 28Q14 27 18 28T28 28"
            stroke="currentColor"
            strokeWidth="1"
            fill="none"
          />
        </>
      ) : (
        <>
          <circle cx={x} cy={y} r={5 + (seed % 4)} />
          <path d="M0 26L10 14L20 24L27 15L36 24V36H0Z" className="fill-avatar" />
          <path d="M0 25Q9 21 18 26T36 22V24Q29 33 18 28T0 27Z" />
        </>
      )}
      <circle cx="18" cy="18" r="17.5" fill="none" stroke="currentColor" opacity=".32" />
    </svg>
  )
}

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
    <span className="flex items-center min-w-0 gap-2.5 @max-[75rem]:gap-2">
      <Avatar
        aria-hidden="true"
        className={
          compact
            ? "size-[2.125rem] text-compact @max-[75rem]:size-[1.875rem] @max-[36rem]:size-7 " +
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
      <span className="grid min-w-0 gap-px text-start">
        <b
          dir="auto"
          title={name}
          className={
            compact
              ? "truncate @max-[18rem]:whitespace-normal @max-[18rem]:wrap-anywhere text-foreground font-[585] tracking-[-.012em] @min-[36rem]:text-caption @min-[75rem]:text-sm"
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
