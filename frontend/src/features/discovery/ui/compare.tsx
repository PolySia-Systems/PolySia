import { useState } from "react"
import { Button, Feedback, Pair } from "@/components/controls"
import { Evidence } from "@/components/evidence"
import { completedDays, signed } from "@/domain/follower"
import { comparisonPlot, differenceText, simulationDetail } from "../state/series"
import type { Selection } from "../state/comparison"
import type { FollowerPair } from "../state/use-closed"
import type { ReplayOptions } from "../state/collection"
import { usePanel } from "../state/use-profile"
import { nameOf } from "@/domain/wallet"

const colors = ["var(--blue)", "var(--green)", "var(--red)"]
type Graph = NonNullable<ReturnType<typeof comparisonPlot>>
function History({ address, label }: { address: string; label: string }) {
  const { result } = usePanel(address, "predictions", "history")
  return (
    <Feedback error={result.error} busy={result.isFetching} retry={() => void result.refetch()}>
      {result.data?.stale ? label + " · Stale history" : ""}
    </Feedback>
  )
}
function Plot({ graph }: { graph: Graph }) {
  const [chosen, select] = useState<number>()
  const { lines, dates, unit, x, y } = graph
  const index = Math.min(chosen ?? dates.length - 1, dates.length - 1)
  const [inspect, open] = useState(false)
  const daily = !!lines[0].daily
  return (
    <>
      <div className="legend wflex">
        {lines.map((l, i) => (
          <span key={i}>
            <i style={{ background: colors[i] }} />
            {l.label} · {differenceText(l.values.at(-1)!)} {unit}
          </span>
        ))}
      </div>
      <div id="plot" style={{ position: "relative", height: 174 }}>
        <svg
          width="100%"
          height="174"
          viewBox="0 0 752 174"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {[10, 48.5, 87, 125.5, 164].map((y) => (
            <path key={y} d={"M16 " + y + " H736"} stroke="var(--line)" />
          ))}
          <path d={"M16 " + graph.zero + " H736"} stroke="var(--muted)" strokeDasharray="4 4" />
          {lines.map((l, i) => (
            <polyline
              key={i}
              points={l.points}
              fill="none"
              stroke={colors[i]}
              strokeWidth="2"
              vectorEffect="non-scaling-stroke"
            />
          ))}
          <path d={"M" + x(index) + " 10 V164"} stroke="var(--muted)" />
          {lines.map((l, i) => (
            <circle key={i} cx={x(index)} cy={y(l.values[index])} r="4" fill={colors[i]} />
          ))}
        </svg>
      </div>
      <input
        style={{ width: "100%" }}
        type="range"
        min={0}
        max={dates.length - 1}
        aria-label={"Cumulative " + (daily ? "simulated copy" : "trader") + " PnL in " + unit}
        aria-valuetext={
          dates[index] +
          " · " +
          lines.map((l) => l.label + " " + differenceText(l.values[index]) + " " + unit).join(", ")
        }
        value={index}
        onChange={(e) => select(Number(e.target.value))}
      />
      <div className="spread">
        <small>{dates[0]}</small>
        <small>
          {graph.low} to {graph.high} {unit}
        </small>
        <small>{dates.at(-1)}</small>
      </div>
      <strong>
        {dates[index]} · {daily ? "Cumulative change" : "Change since first observation"}
      </strong>
      {lines.map((l, i) => (
        <div key={i}>
          <Pair label={l.label}>
            {differenceText(l.values[index])} {unit}
            {l.daily &&
              index > 0 &&
              (l.omitted === index - 1
                ? " · Day excluded"
                : " · Day " + l.daily[index - 1][1] + " USD")}
          </Pair>
          <small>{l.details}</small>
        </div>
      ))}
      <Button aria-expanded={inspect} onClick={() => open(!inspect)}>
        {inspect ? "Hide matching days" : "Inspect matching days"}
      </Button>
      {inspect && (
        <div className="wstack">
          {dates.map((d, i) => (
            <div key={d}>
              <b>{d}</b>
              {lines.map((l, j) => (
                <Pair key={j} label={l.label}>
                  {l.daily &&
                    i > 0 &&
                    l.daily[i - 1][1] +
                      " USD " +
                      (l.omitted === i - 1 ? "excluded" : "daily") +
                      " · "}
                  {differenceText(l.values[i])} {unit} cumulative
                </Pair>
              ))}
            </div>
          ))}
        </div>
      )}
    </>
  )
}
export function ComparePlot({
  picks,
  pair,
  options,
  setOptions,
  blocked,
}: {
  picks: Selection["picks"]
  pair: FollowerPair
  options: ReplayOptions
  setOptions: (v: ReplayOptions) => void
  blocked: boolean
}) {
  const leader = options.plot === "leader"
  const graph = comparisonPlot(picks, pair, options, blocked)
  const predictions = picks.every((p) => p.board.family === "predictions")
  return (
    <section aria-label="Comparison chart" className="wstack">
      <div className="plothead spread">
        <div className="switch">
          <button
            aria-pressed={!leader}
            onClick={() => setOptions({ plot: "copy", omit: options.omit })}
          >
            Copy PnL
          </button>
          <button aria-pressed={leader} onClick={() => setOptions({ plot: "leader", omit: false })}>
            Trader PnL
          </button>
        </div>
        <small>
          {leader
            ? "Dated public observations · USDC"
            : "14 completed UTC days · " +
              (pair.dates ? "Linked Shadow" : "Recorded replay") +
              " · Simulated USD"}
        </small>
      </div>
      {leader &&
        predictions &&
        !blocked &&
        picks.map(({ row }) => (
          <History key={row.address} address={row.address} label={nameOf(row)} />
        ))}
      {!leader && (
        <button
          className="omit"
          aria-pressed={options.omit}
          disabled={!graph && !options.omit}
          onClick={() => setOptions({ ...options, omit: !options.omit })}
        >
          <span className="toggle" />
          Exclude each trader’s best day
        </button>
      )}
      {blocked ? (
        <p role="alert">Refresh and reselect traders from one current observation.</p>
      ) : graph ? (
        <>
          <p className="plotnote">
            {leader
              ? "Points are spaced by observation. Only identical timestamps are aligned."
              : options.omit
                ? "Adjusted · Each trader’s own highest day is omitted. Ties use the first day. This is not a new simulation."
                : "Each daily result includes the original recorded costs. Compare terms before drawing conclusions."}
          </p>
          <Plot
            key={JSON.stringify([
              graph.dates,
              options.plot,
              pair.dates,
              picks.map((p) => p.row.address),
            ])}
            graph={graph}
          />
        </>
      ) : (
        <p>
          {leader
            ? predictions
              ? "Matching, current history with complete values at the same timestamps is required."
              : "Trader history comparison requires Predictions."
            : "No matched 14-day series. Each distinct replay needs the same dates and starting capital, or two linked runs need matching terms and complete daily receipts."}
        </p>
      )}
    </section>
  )
}

export function LinkedDays({
  pair,
  picks,
  blocked,
}: {
  pair: FollowerPair
  picks: Selection["picks"]
  blocked: boolean
}) {
  const [proposal] = useState(() => completedDays(Date.now()))
  if (picks.length !== 2 || picks.some((p) => p.board.family !== "predictions")) return null
  const dates = pair.dates ?? proposal
  return (
    <section className="wstack" aria-label="Linked Predictions simulations">
      <strong>Predictions · Linked Shadow simulations</strong>
      <span>
        {dates.from} – {dates.through} UTC · 14 completed days from this device’s clock
      </span>
      {!pair.dates ? (
        <Button disabled={blocked} onClick={() => pair.check(proposal)}>
          Compare 14 closed UTC days
        </Button>
      ) : (
        <>
          <p>
            {pair.compatible ? "Matched terms" : "Check terms before comparing"} · Return to
            recorded replay to save your ranking picks.
          </p>
          <Button onClick={pair.reset}>Return to recorded replay</Button>
          {[pair.left, pair.right].map((item, i) => (
            <div key={picks[i].row.address} className="wstack">
              <code>{picks[i].row.address}</code>
              {item.report && (
                <Pair label="Run and journal">
                  {item.report.run} · {item.report.period.journal_through_seq}
                </Pair>
              )}
              {item.gap && <p role="alert">{item.gap} No verified total for this interval.</p>}
              {item.days?.map((d) => (
                <div key={d.date}>
                  <Pair label={d.date + " UTC"}>
                    {d.net === undefined
                      ? d.gap || "Unavailable"
                      : signed(d.net) + " simulated USD"}
                  </Pair>
                  <Evidence title="Daily evidence" value={simulationDetail(d)} />
                </div>
              ))}
              {item.retry && (
                <Button disabled={blocked} onClick={() => void item.retry?.()}>
                  Retry report for these dates
                </Button>
              )}
              {item.facts && (
                <Evidence title="Closed simulation" value={simulationDetail(item.facts)} />
              )}
            </div>
          ))}
        </>
      )}
    </section>
  )
}
