import { useTableRoom } from "@/components/ui/sidebar"
import { useAccessHandoff } from "./state/use-connections"
import { PrivateDetails } from "@/components/private"
import {
  ChevronRight,
  Eye,
  Search,
  ShieldCheck,
  Wallet as WalletIcon,
  RefreshCw,
} from "lucide-react"
import { PageHeading } from "@/workspace/page-tools"
import { OrderWarning } from "@/workspace/overview"
import { Connections } from "./ui/connections"
import { Field, FieldLabel } from "@/components/ui/field"
import { isWalletAddress } from "@/domain/wallet"
import { RulesLink } from "@/financial/market"
import { WalletAddress } from "@/financial/identity"
import { MetricValue } from "@/financial/values"
import { formatDecimal } from "@/financial/decimal"
import { utc } from "@/platform/format/time"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { Empty, EmptyTitle, EmptyDescription } from "@/components/ui/empty"
import { ItemGroup, Item } from "@/components/ui/item"
import { Card } from "@/components/ui/card"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Alert } from "@/components/ui/alert"
import { ReadFailure, Pages } from "@/components/controls"
import { WorkspaceNotice } from "@/workspace/shell"
import { savedTarget, type Browse, type Target, type NamedMarket } from "@/domain/target"
import { useView, useWallets, type Wallet } from "./state/use-wallets"

type State = ReturnType<typeof useWallets>

type ReturnToWatch = Browse & { visit: string; anchor?: string }
type Props = ReturnToWatch & {
  active: boolean
  accountEntry?: boolean
  tradingWallet: string | null
  chooseWallet: (id: string | null) => void
  priorityIntent?: string
  reviewWallet: boolean
  resume: () => void
  build?: (p: Target) => void
}
function Holdings({
  wallet,
  choose,
  browse,
}: {
  wallet: Wallet
  choose?: (market: NamedMarket) => void
  browse: ReturnToWatch
}) {
  const { view, page, paging, current, priorPositions, priorValue } = useView(
    wallet,
    browse,
    browse.visit
  )
  const { cursor } = paging
  const portfolio = view.data?.portfolio
  const retained = !!priorPositions
  const data = priorPositions?.data ?? current
  const retryPositions = current && "unavailable" in current && current.temporary
  const anchor = browse.anchor
  const missing =
    anchor?.startsWith("position-") &&
    !view.isFetching &&
    !page.isFetching &&
    (page.error ||
      view.error ||
      !current ||
      "unavailable" in current ||
      !current.items.some(
        (row) =>
          row.market_identity &&
          row.outcome &&
          "position-" + wallet.id + "-" + row.asset_id === anchor
      ))
  return (
    <section className="grid gap-3">
      <h2 id="public-positions" tabIndex={-1}>
        Public positions
      </h2>
      {missing && (
        <p role="status" id={anchor} tabIndex={-1}>
          The previous position could not be verified. Choose a current holding.
        </p>
      )}
      {retained && (
        <p role="status">Last verified page. The requested page could not be verified.</p>
      )}
      {cursor && page.error && <Button onClick={paging.first}>Return to first positions</Button>}
      {view.error && (
        <ReadFailure
          retained={!!view.data}
          error={view.error}
          pending={view.isFetching}
          retry={() => view.refetch({ cancelRefetch: false })}
        />
      )}
      {portfolio && (
        <p>
          {"unavailable" in portfolio
            ? portfolio.temporary
              ? "Valuation unavailable"
              : "Valuation incompatible"
            : formatDecimal(portfolio.usdc) +
              " USDC · " +
              utc(portfolio.observed_at) +
              (portfolio.stale ? " · Stale" : "")}
        </p>
      )}
      {priorValue && !("unavailable" in priorValue) && (
        <p>
          Last verified valuation · {formatDecimal(priorValue.usdc)} USDC ·{" "}
          {utc(priorValue.observed_at)} · Historical
        </p>
      )}
      {!view.error &&
        ((portfolio && "unavailable" in portfolio && portfolio.temporary) || retryPositions) && (
          <Button
            variant="outline"
            disabled={view.isFetching}
            onClick={() => {
              document.getElementById("public-positions")?.focus()
              void view.refetch({ cancelRefetch: false })
            }}
          >
            {retryPositions ? "Retry public positions" : "Retry public valuation"}
          </Button>
        )}
      {page.error && (
        <ReadFailure
          error={page.error}
          pending={page.isFetching}
          retry={() => page.refetch({ cancelRefetch: false })}
        />
      )}
      {(view.isFetching || page.isFetching) && <p role="status">Reading positions…</p>}
      {data &&
        ("unavailable" in data ? (
          <p>{data.temporary ? "Positions unavailable" : "Incompatible position data"}</p>
        ) : (
          <>
            <p>
              {data.source} · {utc(data.observed_at)} {data.stale && " · Stale"} · Page{" "}
              {priorPositions?.page ?? paging.page}
            </p>
            {!data.items.length && !retained && !page.error && !view.error && (
              <Empty>
                <EmptyTitle>
                  {cursor || data.more || data.limit_reached
                    ? "No positions on this page"
                    : "No public positions reported"}
                </EmptyTitle>
              </Empty>
            )}
            {!!data.items.length && (
              <ItemGroup className="gap-0">
                {data.items.map((row) => (
                  <Item key={row.asset_id} className="border-t py-3 grid gap-1">
                    <strong>
                      {row.title} · {row.outcome ?? "Outcome unknown"}
                    </strong>
                    <p>
                      {row.status} · {row.shares} shares · {formatDecimal(row.value_usdc)} USDC
                    </p>
                    <p>Token {row.asset_id}</p>
                    {row.market_identity && row.outcome ? (
                      <RulesLink
                        identity={row.market_identity}
                        outcome={row.outcome}
                        anchor={
                          retained || page.error || view.error || page.isFetching || view.isFetching
                            ? undefined
                            : "position-" + wallet.id + "-" + row.asset_id
                        }
                        choose={
                          retained ||
                          data.stale ||
                          view.error ||
                          view.isFetching ||
                          page.error ||
                          page.isFetching
                            ? undefined
                            : choose
                        }
                      />
                    ) : (
                      <p>Matching rules unavailable.</p>
                    )}
                  </Item>
                ))}
              </ItemGroup>
            )}
            {data.limit_reached && (
              <Alert>Provider limit reached. Later positions may be missing.</Alert>
            )}
          </>
        ))}
      <Pages
        paging={paging}
        resultsId="public-positions"
        next={
          current && !("unavailable" in current) && current.more && !page.error
            ? current.next_cursor
            : null
        }
        labels={["Previous positions", "Next positions"]}
      />
    </section>
  )
}

function Detail({
  wallet: w,
  s,
  build,
  browse,
}: {
  wallet: Wallet
  s: State
  build: Props["build"]
  browse: ReturnToWatch
}) {
  const edit = s.edits[w.id]
  const label = edit?.label ?? w.label
  const conflict =
    edit && (edit.original.revision !== w.revision || edit.original.address !== w.address)
  const [confirm, remove] = useState(false)
  const match =
    !s.research.isError &&
    s.research.data?.find((r) => r.visible && r.address === w.address && r.family === "predictions")
  const busy = s.blocked(w.address)
  return (
    <Card as="section" className="grid gap-3 p-4 @max-[24rem]:p-3 content-start text-sm">
      <h2 className="flex items-center gap-2 text-base border-b pb-3">
        <Eye className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        {w.label} · View only
      </h2>
      <WalletAddress address={w.address} />
      <p className="text-caption text-muted-foreground tabular-nums">
        Watch {w.id} · revision {w.revision}
      </p>
      <Field>
        <FieldLabel stacked>
          Watch label
          <Input
            name={"watch-label-" + w.id}
            maxLength={60}
            disabled={busy || !!conflict}
            value={label}
            {...s.text.field((label) => s.rename(w, label))}
          />
        </FieldLabel>
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={busy || !!conflict || !label.trim() || label.trim() === w.label}
          onClick={() =>
            s.save.run({
              action: "send",
              edit: { kind: "save", input: { ...w, label: label.trim() } },
            })
          }
        >
          Rename watch
        </Button>
        {edit && (
          <Button variant="ghost" disabled={busy} onClick={() => s.discard(w.id)}>
            Discard label edit
          </Button>
        )}
        <Button variant="outline" disabled={busy || !!edit} onClick={() => remove(true)}>
          Remove watch
        </Button>
      </div>
      {conflict && (
        <Alert>
          Watch changed since revision {edit.original.revision}. Your label was kept separately.
          Check the current watch before editing again.
        </Alert>
      )}
      {confirm && !edit && (
        <Alert>
          Remove this watch only? Saved research and simulations stay intact.
          <Button
            disabled={busy}
            onClick={() => s.save.run({ action: "send", edit: { kind: "remove", input: w } })}
          >
            Confirm removal
          </Button>
          <Button variant="outline" onClick={() => remove(false)}>
            Cancel
          </Button>
        </Alert>
      )}
      {!build ? (
        <p>Saved research is unavailable. Check again before opening Builder.</p>
      ) : match ? (
        <Button
          id={"assess-wallet-" + w.id}
          variant="outline"
          onClick={() => build(savedTarget(match))}
        >
          Assess saved match in Builder
        </Button>
      ) : (
        <p>To draft, find this trading address in Discovery and save its Predictions standing.</p>
      )}
      <Holdings
        wallet={w}
        browse={browse}
        choose={
          build &&
          ((market) =>
            build({
              origin: "Public position",
              picks: match ? savedTarget(match).picks : [],
              market,
            }))
        }
      />
    </Card>
  )
}

export default function Wallets({
  active,
  accountEntry,
  reviewWallet,
  priorityIntent,
  tradingWallet,
  chooseWallet,
  resume,
  build,
  visit,
  directory,
  remember,
  anchor,
}: Props) {
  const s = useWallets(active)
  const handoff = useAccessHandoff(tradingWallet)
  const [connecting, connect] = useState(false)
  useTableRoom(active && connecting)
  const [adding, add] = useState(false)
  const [opened, markOpened] = useState<string>()
  if (active && (accountEntry || reviewWallet || priorityIntent) && opened !== visit) {
    markOpened(visit)
    connect(true)
    add(!!accountEntry && !reviewWallet)
  }
  const restored = directory?.watch
  const [choice, setChoice] = useState({ visit, watch: restored })
  if (active && choice.visit !== visit)
    setChoice({ visit, watch: directory ? restored : choice.watch })
  const id = choice.watch?.id ?? ""
  const [text, change] = useState("")
  const [label, name] = useState("")
  const [lookup, show] = useState<Awaited<ReturnType<typeof s.check.run>>>()
  const address = text.trim().toLowerCase()
  const valid = isWalletAddress(address)
  const rows = s.records.data
  const item = rows?.find((w) => w.id === id && w.address === choice.watch?.address)
  function select(key: string) {
    const row = rows?.find((w) => w.id === key)
    const watch = row && { id: row.id, address: row.address, revision: row.revision }
    setChoice({ visit, watch })
    remember({ watch, pages: [], filter: "" })
  }
  const existing = rows?.find((w) => w.address === lookup?.trading_wallet)
  const totals = s.reading?.report
  const edits = Object.values(s.edits)
  const ids = new Set(rows?.map((row) => row.id))
  if (!active)
    return s.pending.length > 0 || edits.length ? (
      <WorkspaceNotice>
        <Alert>
          {s.pending.length > 0 ? "Wallet watch awaiting confirmation." : "Unsaved watch label."}{" "}
          <Button onClick={resume}>Review watch</Button>
        </Alert>
      </WorkspaceNotice>
    ) : null
  return (
    <div className="grid gap-3 wrap-anywhere">
      <div className="flex flex-wrap gap-3 items-center justify-between">
        <PageHeading title="Accounts" />
        <PrivateDetails label="Linked accounts and downloads">
          <div className="flex flex-wrap gap-2">
            {!connecting && (
              <Button
                onClick={() => {
                  add(true)
                  chooseWallet(null)
                  connect(true)
                }}
              >
                <WalletIcon aria-hidden /> Connect Polymarket account
              </Button>
            )}
            <Button
              variant="outline"
              aria-expanded={connecting}
              onClick={() => {
                add(false)
                connect(!connecting)
              }}
            >
              <ShieldCheck aria-hidden />
              {connecting ? "Hide account details" : "Check account access"}
            </Button>
          </div>
        </PrivateDetails>
      </div>
      <OrderWarning key={connecting ? "open" : "closed"} />
      {connecting && (
        <PrivateDetails label="Private account details">
          <Connections
            handoff={handoff}
            priorityIntent={priorityIntent}
            wallet={tradingWallet}
            select={chooseWallet}
            adding={adding}
          />
        </PrivateDetails>
      )}
      <section className="flex items-center flex-wrap gap-x-5 gap-y-2 border-b @max-[40rem]:pb-3">
        <h2
          id="public-wallets"
          tabIndex={-1}
          className="flex gap-2 min-h-12 items-center text-sm tracking-tight text-primary border-b-2 border-primary"
        >
          <Eye aria-hidden className="size-4" /> Public wallets
        </h2>
        <p className="text-caption text-muted-foreground">
          Watch a public address · Public holdings do not prove ownership or available cash.
        </p>
      </section>
      {rows &&
        edits
          .filter((e) => !ids.has(e.original.id))
          .map(({ original, label }) => (
            <Alert key={original.id}>
              Watch {original.id} no longer listed. Unsaved label · {label}
              <Button variant="outline" onClick={() => s.discard(original.id)}>
                Discard label edit
              </Button>
            </Alert>
          ))}
      {s.records.error && (
        <ReadFailure
          retained={!!rows}
          error={s.records.error}
          pending={s.records.isFetching}
          retry={() => s.records.refetch({ cancelRefetch: false })}
        />
      )}
      {s.save.error && <Alert>{s.save.error.message}</Alert>}
      {s.text.warning && <Alert>{s.text.warning}</Alert>}
      {s.notice && <p role="status">{s.notice}</p>}
      {s.pending.map((record) => (
        <section
          key={record.edit.input.id}
          className="grid gap-2 text-sm"
          aria-label={"Watch request " + record.edit.input.id}
        >
          <strong>
            {record.edit.kind === "remove"
              ? "Remove"
              : "revision" in record.edit.input
                ? "Rename"
                : "Add"}{" "}
            · {record.edit.input.label}
          </strong>
          <p>
            {record.edit.input.address} · {record.edit.input.id}
          </p>
          <p role="status">{record.message}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={record.checking}
              onClick={() => s.save.run({ edit: record.edit, action: "check" })}
            >
              Check same watch
            </Button>
            {s.canRetry(record) && (
              <Button
                variant="outline"
                onClick={() => s.save.run({ edit: record.edit, action: "retry" })}
              >
                Retry identical request
              </Button>
            )}
          </div>
        </section>
      ))}
      <div className="grid gap-6 grid-cols-[minmax(0,1.12fr)_minmax(0,1fr)] items-start @max-[52rem]:grid-cols-1">
        <section className="grid gap-2 min-w-0 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-x-3 bg-muted px-3 min-h-target">
            <h2
              id="public-values"
              tabIndex={-1}
              className="py-2 text-caption tracking-normal font-medium text-muted-foreground tabular-nums"
            >
              Watching · {rows?.length ?? (s.records.error ? "Unavailable" : "Checking")}
            </h2>
            {!!rows?.length && !s.totals.error && (
              <Button
                variant="ghost"
                className="text-primary px-1"
                disabled={s.totals.isFetching}
                onClick={() => (s.page ? s.totals.refetch({ cancelRefetch: false }) : s.setPage(1))}
              >
                <RefreshCw aria-hidden /> Check public values
              </Button>
            )}
          </div>
          {!rows?.length && rows && !s.records.error && !s.records.isFetching && (
            <Empty className="gap-2 px-2">
              <Eye aria-hidden className="size-5 mb-1 text-muted-foreground" />
              <EmptyTitle>No watched wallets</EmptyTitle>
              <EmptyDescription className="max-w-sm">
                Paste a public address to verify a trading wallet, then choose a label and watch it.
              </EmptyDescription>
            </Empty>
          )}
          {s.totals.error && (
            <ReadFailure
              retained={!!totals}
              error={s.totals.error}
              pending={s.totals.isFetching}
              retry={() => {
                document.getElementById("public-values")?.focus()
                void s.totals.refetch({ cancelRefetch: false })
              }}
            >
              Valuation page {s.page} unavailable.
            </ReadFailure>
          )}
          {s.totals.isFetching && (
            <p role="status">
              Checking values on page {s.page}… {totals && "Showing the last verified page."}
            </p>
          )}
          {s.totals.data && !totals && (
            <Alert>The valuation covers a different watch list. Check public values again.</Alert>
          )}
          {totals && (
            <div className="grid gap-2 rounded-control bg-surface border p-3 text-caption tabular-nums">
              <h3 className="text-lg tracking-tight">
                {totals.subtotal_usdc === null ? (
                  "No fresh valuation"
                ) : (
                  <>
                    <MetricValue kind="amount" value={totals.subtotal_usdc} /> USDC fresh subtotal
                  </>
                )}
              </h3>
              <p>
                {totals.fresh_count} of {totals.wallet_count} watches fresh at check across the
                directory · Public position values only.{" "}
                {totals.complete ? "Complete at check." : "Partial coverage."}
              </p>
              <p>
                {totals.source} · Checked {utc(totals.read_at)} · Observations{" "}
                {totals.oldest_observed_at ? utc(totals.oldest_observed_at) : "unknown"} to{" "}
                {totals.newest_observed_at ? utc(totals.newest_observed_at) : "unknown"}
              </p>
              <p>
                Valuation page {totals.page} of {totals.pages} · up to {totals.limit} refreshed per
                page
              </p>
              <Pages
                resultsId="public-values"
                labels={["Previous values", "Next values"]}
                disabled={s.totals.isFetching || !!s.totals.error}
                paging={{
                  page: totals.page,
                  cycle: (cursor) => Number(cursor) <= totals.page,
                  back: () => s.setPage(totals.page - 1),
                  more: (cursor) => s.setPage(Number(cursor)),
                }}
                next={totals.page < totals.pages ? String(totals.page + 1) : null}
              />
            </div>
          )}
          {!!rows?.length && (
            <ToggleGroup
              aria-label="Watched wallets"
              orientation="vertical"
              className="grid gap-0 w-full items-stretch rounded-none bg-transparent p-0 @container"
              value={id ? [id] : []}
              onValueChange={(keys) => {
                if (keys[0]) select(keys[0])
              }}
            >
              {rows.map((w) => {
                const value = s.reading?.values.get(w.id)
                return (
                  <ToggleGroupItem
                    value={w.id}
                    key={w.id}
                    variant="record"
                    className="min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] gap-x-3 rounded-none bg-transparent border-x-0 border-t-0 last:border-b-0 hover:bg-surface hover:border-border px-3 py-2.5 focus-visible:-outline-offset-2 @max-[22rem]:grid-cols-1 @max-[22rem]:[&>*]:col-start-1"
                  >
                    <WalletIcon
                      aria-hidden
                      className="row-span-2 self-center text-muted-foreground"
                    />
                    <strong dir="auto" className="text-foreground font-semibold">
                      {w.label}
                    </strong>
                    <ChevronRight
                      className="row-span-2 self-center text-muted-foreground rtl:rotate-180"
                      aria-hidden
                    />
                    <bdi dir="ltr" className="text-muted-foreground font-mono text-caption">
                      {w.address}
                    </bdi>
                    {s.edits[w.id] && (
                      <span className="col-start-2 text-warning">Unsaved label</span>
                    )}
                    {value && (
                      <span
                        className={
                          "col-start-2 tabular-nums text-caption " +
                          (value.status === "fresh"
                            ? "text-foreground font-semibold"
                            : "text-warning")
                        }
                      >
                        {value.status}{" "}
                        {"usdc" in value &&
                          formatDecimal(value.usdc) + " USDC · " + utc(value.observed_at)}
                      </span>
                    )}
                  </ToggleGroupItem>
                )
              })}
            </ToggleGroup>
          )}
          {item && (
            <Button variant="outline" onClick={() => select("")}>
              Watch a public address
            </Button>
          )}
        </section>
        {item ? (
          <Detail
            key={visit + item.id + item.address + item.revision}
            wallet={item}
            s={s}
            build={build}
            browse={{
              visit,
              anchor: restored?.id === item.id ? anchor : undefined,
              directory:
                restored?.id === item.id &&
                restored.address === item.address &&
                restored.revision === item.revision
                  ? directory
                  : undefined,
              remember: (page) =>
                remember({
                  ...page,
                  // Visit history cannot outlive the bounded public continuation cache.
                  pages: page.pages.length <= 160 ? page.pages : [],
                  watch: { id: item.id, address: item.address, revision: item.revision },
                }),
            }}
          />
        ) : (
          <Card
            as="section"
            className="grid gap-3 text-sm border-0 rounded-none! bg-transparent shadow-none @min-[52rem]:border-s @min-[52rem]:ps-6 @max-[52rem]:border-t @max-[52rem]:pt-3"
          >
            {id && rows && (
              <p role="status" tabIndex={-1} id={anchor}>
                This watch is no longer available. Choose a current wallet.
              </p>
            )}
            <h2 className="text-base flex items-center gap-2 min-h-target">
              <Search aria-hidden className="size-4 text-primary" />
              Find a trading wallet
            </h2>
            <Field>
              <FieldLabel stacked>
                Public signer or profile address
                <Input
                  name="watch-address"
                  spellCheck={false}
                  value={text}
                  autoComplete="off"
                  placeholder="0x…"
                  {...s.text.field((value) => {
                    change(value)
                    show(undefined)
                  })}
                />
              </FieldLabel>
            </Field>
            {text && !valid && (
              <p>Use a full 0x address. Profile links and names can be checked in Discovery.</p>
            )}
            <Button
              className="justify-self-start"
              disabled={!valid || s.check.isPending}
              onClick={async () => show(await s.check.run(address))}
            >
              Verify public address
            </Button>
            <p className="text-caption text-muted-foreground">
              Watching a wallet grants no account access. Research and simulations stay unchanged.
            </p>
            {s.check.error && <Alert>{s.check.error.message}</Alert>}
            {lookup && lookup.requested_address === address && (
              <>
                <p>Requested {lookup.requested_address}</p>
                <strong>Trading wallet</strong>
                <WalletAddress address={lookup.trading_wallet} />
                <p>
                  {lookup.wallet_type?.replaceAll("_", " ") ?? "Type unknown"} · {lookup.source} ·{" "}
                  {utc(lookup.observed_at)}
                </p>
                {lookup.stale ? (
                  <Alert>Historical match. Verify again before watching.</Alert>
                ) : existing ? (
                  <Button onClick={() => select(existing.id)}>Open existing watch</Button>
                ) : (
                  <>
                    <Field>
                      <FieldLabel stacked>
                        Private label
                        <Input
                          name="new-watch-label"
                          maxLength={60}
                          value={label}
                          {...s.text.field(name)}
                        />
                      </FieldLabel>
                    </Field>
                    <Button
                      disabled={!label.trim() || !rows || s.blocked(lookup.trading_wallet)}
                      onClick={() =>
                        s.save.run({
                          action: "send",
                          edit: {
                            kind: "save",
                            input: {
                              address: lookup.trading_wallet,
                              id: crypto.randomUUID(),
                              label: label.trim(),
                            },
                          },
                        })
                      }
                    >
                      Watch publicly
                    </Button>
                  </>
                )}
              </>
            )}
          </Card>
        )}
      </div>
    </div>
  )
}
