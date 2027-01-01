import { useState } from "react"
import { Button, Field, Feedback, Panel, Modal } from "@/components/controls"
import { Evidence } from "@/components/evidence"
import { Market } from "@/financial/market"
import { isWalletAddress } from "@/domain/wallet"
import type { Directory } from "@/domain/target"
import { useWallets, useView, type Wallet } from "../state/use-wallets"
function PublicView({ wallet }: { wallet: Wallet }) {
  const [directory, remember] = useState<Directory>()
  const w = useView(wallet, { directory, remember }, wallet.id)
  const items = w.current && "items" in w.current ? w.current.items : []
  const [market, show] = useState<(typeof items)[number]>()
  const next = w.current && "next_cursor" in w.current ? w.current.next_cursor : undefined
  return (
    <>
      <Feedback
        busy={w.view.isFetching || w.page.isFetching}
        error={w.view.error || w.page.error}
        retry={() => (w.paging.cursor ? void w.page.refetch() : void w.view.refetch())}
      />
      <Evidence title="Public portfolio" value={w.view.data?.portfolio} />
      {w.priorValue && (
        <Evidence title="Earlier portfolio · Refresh incomplete" value={w.priorValue} />
      )}
      <Evidence title={"Positions · Page " + w.paging.page} value={w.current} />
      {w.priorPositions && <Evidence title="Earlier positions" value={w.priorPositions} />}
      {items.map((item) => (
        <div className="wrow" key={item.asset_id}>
          <div className="wstack">
            <b>
              {item.title} · {item.outcome}
            </b>
            <small>
              {item.shares} shares · {item.value_usdc} USDC
            </small>
          </div>
          {item.market_identity && item.outcome && (
            <Button onClick={() => show(item)}>Market rules</Button>
          )}
        </div>
      ))}
      {market?.market_identity && market.outcome && items.includes(market) && (
        <Market
          identity={market.market_identity}
          outcome={market.outcome}
          close={() => show(undefined)}
        />
      )}
      <div className="wflex">
        {w.paging.cursor && <Button onClick={w.paging.back}>Previous positions</Button>}
        {next && (
          <Button disabled={w.paging.cycle(next)} onClick={() => w.paging.more(next)}>
            Next positions
          </Button>
        )}
      </div>
    </>
  )
}
export function Watchlist() {
  const w = useWallets(true)
  const [address, enter] = useState(""),
    [label, name] = useState(""),
    [selected, select] = useState(""),
    [remove, ask] = useState<Wallet>()
  const [result, show] = useState<Awaited<ReturnType<typeof w.check.run>>>()
  const resolved =
    result?.requested_address === address && !result.stale ? result.trading_wallet : undefined
  const current = w.records.data?.find((row) => row.id === selected)
  const duplicate = w.records.data?.find((row) => row.address === resolved)
  return (
    <Panel
      title="Public wallets"
      tools={<Button onClick={() => void w.records.refetch()}>Refresh</Button>}
    >
      <p>Watching a public wallet does not grant account access.</p>
      <Field
        label="Public address"
        value={address}
        {...w.text.field((value) => {
          enter(value.trim())
          show(undefined)
        })}
      />
      <Button
        disabled={!isWalletAddress(address) || w.check.isPending}
        onClick={async () => show(await w.check.run(address))}
      >
        Verify wallet
      </Button>
      <Feedback
        error={w.check.error || w.save.error || w.records.error}
        busy={w.save.isPending || w.check.isPending}
      >
        {w.text.warning || w.notice}
      </Feedback>
      {result && result.requested_address === address && (
        <>
          <p>
            {result.source} · {result.observed_at}
          </p>
          <code>{result.trading_wallet}</code>
          {result.stale && <p role="alert">Stale identity. Verify again.</p>}
        </>
      )}
      {resolved &&
        (duplicate ? (
          <Button onClick={() => select(duplicate.id)}>Open existing watch</Button>
        ) : (
          <>
            <Field label="Watch label" value={label} {...w.text.field(name)} />
            <Button
              disabled={
                w.save.isPending || w.blocked(resolved) || !label.trim() || !!w.text.warning
              }
              onClick={() =>
                void w.save.run({
                  edit: {
                    kind: "save",
                    input: { address: resolved, id: crypto.randomUUID(), label: label.trim() },
                  },
                  action: "send",
                })
              }
            >
              Watch wallet
            </Button>
          </>
        ))}
      {w.pending.map((item) => (
        <div role="alert" key={item.edit.input.id}>
          {item.message}
          <Button
            disabled={item.checking}
            onClick={() => void w.save.run({ edit: item.edit, action: "check" })}
          >
            Check original watch
          </Button>
          {w.canRetry(item) && (
            <Button onClick={() => void w.save.run({ edit: item.edit, action: "retry" })}>
              Retry original change
            </Button>
          )}
        </div>
      ))}
      {w.records.data?.map((row) => (
        <div className="wrow" key={row.id}>
          <div className="wstack">
            <b>{row.label}</b>
            <code>{row.address}</code>
          </div>
          <Button onClick={() => select(row.id)}>Inspect public wallet</Button>
        </div>
      ))}
      {!!w.records.data?.length && (
        <Button onClick={() => (w.page ? void w.totals.refetch() : w.setPage(1))}>
          Check watch overview
        </Button>
      )}
      <Feedback error={w.totals.error} busy={w.totals.isFetching} />
      {w.reading && <Evidence title="Positions and coverage" value={w.reading} />}
      {current && (
        <>
          <Field
            label="Edit public label"
            value={w.edits[current.id]?.label ?? current.label}
            {...w.text.field((value) => w.rename(current, value))}
          />
          <Button
            disabled={w.save.isPending || !w.edits[current.id] || w.blocked(current.address)}
            onClick={() =>
              void w.save.run({
                action: "send",
                edit: {
                  kind: "save",
                  input: { ...w.edits[current.id].original, label: w.edits[current.id].label },
                },
              })
            }
          >
            Save label
          </Button>
          <Button onClick={() => ask(current)}>Remove watch</Button>
          <PublicView key={current.id + current.revision} wallet={current} />
        </>
      )}
      {remove && (
        <Modal
          title="Remove public watch?"
          close={() => ask(undefined)}
          actions={
            <Button
              disabled={w.save.isPending}
              onClick={() => {
                void w.save.run({ action: "send", edit: { kind: "remove", input: remove } })
                ask(undefined)
              }}
            >
              Confirm removal
            </Button>
          }
        >
          <code>{remove.address}</code>
          <p>This leaves account permissions unchanged.</p>
        </Modal>
      )}
    </Panel>
  )
}
