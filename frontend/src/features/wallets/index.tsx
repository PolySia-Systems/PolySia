import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Alert } from "@/components/ui/alert"
import { ReadFailure } from "@/components/controls"
import { WorkspaceNotice } from "@/workspace/shell"
import type { Target } from "@/domain/target"
import { useView, useWallets, useRules, type Wallet, type Positions } from "./state/use-wallets"

type State = ReturnType<typeof useWallets>
type Props = { active: boolean; resume: () => void; build: (p: Target) => void }
function Rules({
  identity,
  outcome,
}: {
  identity: NonNullable<Positions["items"][number]["market_identity"]>
  outcome: string
}) {
  const result = useRules(identity, outcome)
  const data = result.data
  return (
    <div className="p-3 text-sm grid gap-2">
      {result.error && <ReadFailure error={result.error} retry={() => result.refetch()} />}
      {result.isFetching && <p role="status">Reading rules…</p>}
      {data && (
        <>
          <h3>{data.question ?? "Question unavailable"}</h3>
          <p>
            {data.source} · {data.observed_at} {data.stale && "· Stale"}
          </p>
          <p>
            Condition {identity.condition_id} · Outcome {outcome} · Token {identity.asset_id}
          </p>
          <p>{data.rules ?? "Rules unavailable."}</p>
          <a
            className="underline min-h-target"
            href={data.source_url}
            target="_blank"
            rel="noreferrer"
          >
            Official market record
          </a>
        </>
      )}
    </div>
  )
}
function Holdings({ wallet }: { wallet: Wallet }) {
  const [trail, set] = useState<string[]>([])
  const [inspect, choose] = useState("")
  const cursor = trail.at(-1)
  const { view, page } = useView(wallet, cursor)
  const portfolio = view.data?.portfolio
  const data = cursor ? page.data : view.data?.positions
  return (
    <section className="grid gap-3">
      <h2>Public positions</h2>
      {view.error && <ReadFailure error={view.error} retry={() => view.refetch()} />}
      {portfolio && (
        <p>
          {"unavailable" in portfolio
            ? portfolio.temporary
              ? "Valuation unavailable"
              : "Valuation incompatible"
            : portfolio.usdc +
              " USDC · " +
              portfolio.observed_at +
              (portfolio.stale ? " · Stale" : "")}
        </p>
      )}
      {page.error && <ReadFailure error={page.error} retry={() => page.refetch()} />}
      {(view.isFetching || page.isFetching) && <p role="status">Reading positions…</p>}
      {data &&
        ("unavailable" in data ? (
          <p>{data.temporary ? "Positions unavailable" : "Incompatible position data"}</p>
        ) : (
          <>
            <p>
              {data.source} · {data.observed_at} {data.stale && " · Stale"} · Page{" "}
              {trail.length + 1}
            </p>
            {!data.items.length && <p>No positions on this page.</p>}
            {data.items.map((row, i) => (
              <div key={row.asset_id + "-" + i} className="border-t py-3 grid gap-1">
                <strong>
                  {row.title} · {row.outcome ?? "Outcome unknown"}
                </strong>
                <p>
                  {row.status} · {row.shares} shares · {row.value_usdc} USDC
                </p>
                <p>Token {row.asset_id}</p>
                {row.market_identity && row.outcome ? (
                  <>
                    <Button
                      variant="outline"
                      aria-expanded={inspect === row.asset_id}
                      onClick={() => choose(inspect === row.asset_id ? "" : row.asset_id)}
                    >
                      Inspect market rules
                    </Button>
                    {inspect === row.asset_id && (
                      <Rules identity={row.market_identity} outcome={row.outcome} />
                    )}
                  </>
                ) : (
                  <p>Matching rules unavailable.</p>
                )}
              </div>
            ))}
            {data.limit_reached && (
              <Alert>Provider limit reached. Later positions may be missing.</Alert>
            )}
            {data.more && data.next_cursor && !trail.includes(data.next_cursor) && (
              <Button
                variant="outline"
                onClick={() => {
                  choose("")
                  set([...trail, data.next_cursor!])
                }}
              >
                Next positions
              </Button>
            )}
          </>
        ))}
      {cursor && (
        <Button
          variant="outline"
          onClick={() => {
            choose("")
            set(trail.slice(0, -1))
          }}
        >
          Previous positions
        </Button>
      )}
    </section>
  )
}

function Detail({ wallet: w, s, build }: { wallet: Wallet; s: State; build: Props["build"] }) {
  const edit = s.edits[w.id]
  const label = edit?.label ?? w.label
  const conflict =
    edit && (edit.original.revision !== w.revision || edit.original.address !== w.address)
  const [confirm, remove] = useState(false)
  const match = s.research.data?.find(
    (r) => r.visible && r.address === w.address && r.family === "predictions"
  )
  const e = match?.evidence
  const busy = s.blocked(w.address)
  return (
    <section className="grid gap-4 min-w-0 content-start text-sm">
      <h2>{w.label} · View only</h2>
      <p>{w.address}</p>
      <p>
        Watch {w.id} · revision {w.revision}
      </p>
      <label>
        Watch label
        <Input
          maxLength={60}
          disabled={busy || !!conflict}
          value={label}
          onChange={(event) => s.rename(w, event.target.value)}
        />
      </label>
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
      {match && e ? (
        <Button
          variant="outline"
          onClick={() =>
            build({
              origin: "Saved research",
              picks: [
                {
                  address: w.address,
                  source: e.source,
                  period: e.period,
                  category: e.category ?? null,
                  sort: "pnl",
                  observed_at: e.observed_at,
                  provider_at: e.provider_at,
                  stale: e.stale,
                },
              ],
            })
          }
        >
          Assess saved match in Builder
        </Button>
      ) : (
        <p>To draft, find this trading address in Discovery and save its Predictions standing.</p>
      )}
      <Holdings wallet={w} />
    </section>
  )
}

export default function Wallets({ active, resume, build }: Props) {
  const s = useWallets(active)
  const [id, select] = useState("")
  const [text, change] = useState("")
  const [label, name] = useState("")
  const [lookup, show] = useState<Awaited<ReturnType<typeof s.check.run>>>()
  const address = text.trim().toLowerCase()
  const valid = /^0x[a-f0-9]{40}$/.test(address)
  const rows = s.records.data
  const item = rows?.find((w) => w.id === id)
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
    <div className="grid gap-5 wrap-anywhere">
      <h1>Public wallets</h1>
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
      <p>
        View only · Public holdings do not prove ownership or available cash. Watching a wallet
        leaves research and simulations unchanged.
      </p>
      {s.records.error && <ReadFailure error={s.records.error} retry={() => s.records.refetch()} />}
      {s.save.error && <Alert>{s.save.error.message}</Alert>}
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
      <div className="grid gap-6 grid-cols-2 items-start @max-[52rem]:grid-cols-1">
        <div className="grid gap-4 min-w-0 text-sm">
          <h2>Watching · {rows?.length ?? "Checking"}</h2>
          {!rows?.length && rows && (
            <p>
              Paste a public address to verify a trading wallet, then choose a label and watch it.
            </p>
          )}
          {!!rows?.length && (
            <Button variant="outline" onClick={() => (s.page ? s.totals.refetch() : s.setPage(1))}>
              Check public values
            </Button>
          )}
          {s.totals.error && (
            <ReadFailure error={s.totals.error} retry={() => s.totals.refetch()} />
          )}
          {s.totals.isFetching && <p role="status">Checking values…</p>}
          {s.totals.data && !totals && (
            <Alert>The valuation covers a different watch list. Check public values again.</Alert>
          )}
          {totals && (
            <div className="grid gap-2">
              <h3>
                {totals.subtotal_usdc === null
                  ? "No fresh valuation"
                  : totals.subtotal_usdc + " USDC fresh subtotal"}
              </h3>
              <p>
                {totals.fresh_count} of {totals.wallet_count} watches fresh at check across the
                directory · Public position values only.{" "}
                {totals.complete ? "Complete at check." : "Partial coverage."}
              </p>
              <p>
                {totals.source} · Checked {totals.read_at} · Observations{" "}
                {totals.oldest_observed_at ?? "unknown"} to {totals.newest_observed_at ?? "unknown"}
              </p>
              <p>
                Valuation page {totals.page} of {totals.pages} · up to {totals.limit} refreshed per
                page
              </p>
              {totals.page > 1 && (
                <Button variant="outline" onClick={() => s.setPage(totals.page - 1)}>
                  Previous values
                </Button>
              )}
              {totals.page < totals.pages && (
                <Button variant="outline" onClick={() => s.setPage(totals.page + 1)}>
                  Next values
                </Button>
              )}
            </div>
          )}
          {rows?.map((w) => {
            const value = s.reading?.values.get(w.id)
            return (
              <button
                aria-pressed={id === w.id}
                key={w.id}
                className="grid gap-1 text-start rounded-panel border bg-surface p-4 hover:border-primary aria-pressed:bg-picked"
                onClick={() => select(w.id)}
              >
                <strong>{w.label}</strong>
                {s.edits[w.id] && <span>Unsaved label</span>}
                <span>{w.address}</span>
                {value && (
                  <span>
                    {value.status} {"usdc" in value && value.usdc + " USDC · " + value.observed_at}
                  </span>
                )}
              </button>
            )
          })}
          {item && (
            <Button variant="outline" onClick={() => select("")}>
              Watch another wallet
            </Button>
          )}
        </div>
        {item ? (
          <Detail key={item.id + item.revision} wallet={item} s={s} build={build} />
        ) : (
          <section className="grid gap-3 border rounded-panel p-5 bg-surface text-sm">
            <h2>Find a trading wallet</h2>
            <label>
              Public signer or profile address
              <Input
                value={text}
                autoComplete="off"
                placeholder="0x…"
                onChange={(e) => {
                  change(e.target.value)
                  show(undefined)
                }}
              />
            </label>
            {text && !valid && (
              <p>Use a full 0x address. Profile links and names can be checked in Discovery.</p>
            )}
            <Button
              disabled={!valid || s.check.isPending}
              onClick={async () => show(await s.check.run(address))}
            >
              Verify public address
            </Button>
            {s.check.error && <Alert>{s.check.error.message}</Alert>}
            {lookup && lookup.requested_address === address && (
              <>
                <p>Requested {lookup.requested_address}</p>
                <strong>Trading wallet {lookup.trading_wallet}</strong>
                <p>
                  {lookup.wallet_type?.replaceAll("_", " ") ?? "Type unknown"} · {lookup.source} ·{" "}
                  {lookup.observed_at}
                </p>
                {lookup.stale ? (
                  <Alert>Historical match. Verify again before watching.</Alert>
                ) : existing ? (
                  <Button onClick={() => select(existing.id)}>Open existing watch</Button>
                ) : (
                  <>
                    <label>
                      Private label
                      <Input maxLength={60} value={label} onChange={(e) => name(e.target.value)} />
                    </label>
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
          </section>
        )}
      </div>
    </div>
  )
}
