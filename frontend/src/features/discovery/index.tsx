import { useState, useEffect, useRef, useLayoutEffect } from "react"
import { observationTime } from "@/platform/format/time"
import { buyerPageSize } from "@/domain/ranking"
import { ComparePlot } from "./ui/compare"
import { completedDays } from "@/domain/follower"
import type { SavedComparison } from "@/domain/saved-comparison"
import { useColumns } from "./state/use-columns"
import { comparisonGroup, restorePicks, type Group } from "./state/collection"
import { useObservationPeriod } from "./state/use-observation-period"
import {
  priorityPlaces,
  fields as labels,
  questions,
  observeRows,
  readingOrder,
  orderHeld,
  type Reading,
  type FieldId,
  filterPage,
  unrestricted,
  type PageFilter,
  pageFilters,
  limits,
  invalidLimit,
} from "./model/columns"
import { Avatar } from "@/components/portraits"
import { ReadingValue, Rank, columnsFor } from "./ui/table"
import { Budget, BuyerReview, Research, Configure } from "./ui/research"
import { Address, Button, Field, Feedback, Hit, Modal, Pair } from "@/components/controls"
import { Evidence } from "@/components/evidence"
import { Icon } from "@/components/icons"
import { formatDecimal } from "@/financial/decimal"
import { shortAddress, nameOf } from "@/domain/wallet"
import { researchPick, type Target } from "@/domain/target"
import { rankingLabel, markets, periods, topics } from "./model/scope"
import {
  traderIdentities,
  metrics,
  type Trader,
  type Period,
  type Market,
  type Metric,
} from "./model/markets"
import { useRankings } from "./state/use-rankings"
import { useStanding, type Standing } from "./state/use-standing"
import { assessComparison } from "./state/comparison"
import { usePanel, useLookup, type Panel } from "./state/use-profile"
type Props = {
  mobile: boolean
  save: (item: SavedComparison) => void
  zone: string
  visible: boolean
  period: Period
  compareRequest: number
  search: string
  close: () => void
  marks: ReadonlySet<string>
  toggle: (id: string) => void
  watch: boolean
  all: () => void
  focus: boolean
  zoom: () => void
  available: number
  small: boolean
  build: (target: Target) => void
}
const sheet = () => true
const keys = <T extends object>(record: T) => Object.keys(record) as Array<keyof T>
function Details({ address, market, panel }: { address: string; market: Market; panel: Panel }) {
  const { result, paging, when } = usePanel(address, market, panel),
    data = result.data
  return (
    <>
      <Feedback error={result.error} busy={result.isFetching} retry={() => void result.refetch()} />
      {data && (
        <>
          <p>
            {data.source} · {data.observed_at} {data.stale && " · Stale"}
          </p>
          <p>{data.coverage}</p>
          {data.rows.map((row, i) => (
            <Evidence key={i} title={when(i)} value={row} />
          ))}
          {!data.rows.length && <p>No records returned.</p>}
          {data.next_cursor && (
            <Button onClick={() => paging.more(data.next_cursor!)}>Next page</Button>
          )}
        </>
      )}
    </>
  )
}
function Profile({
  person,
  market,
  standing,
  close,
}: {
  person: Pick<Trader, "name" | "address">
  market: Market
  standing: Standing
  close: () => void
}) {
  const [panel, show] = useState<Panel>()
  const { address } = person
  const verified = standing.standing?.address === address ? standing.standing : undefined
  const pending = standing.unresolved(address)
  return (
    <Modal title={nameOf(person)} close={close} wide>
      <Address key={address} value={address} label="public address" />
      <p className="notice">{markets[market]} · Public evidence only. No account access.</p>
      <div className="wflex">
        <Button
          onClick={() => void standing.review(address)}
          disabled={standing.busy}
          icon="refresh-cw"
        >
          Check standing
        </Button>
        {(["positions", "activity", "history", "closed", "statistics"] as const).map((p) => (
          <Button key={p} aria-pressed={p === panel} onClick={() => show(p)}>
            {p[0].toUpperCase() + p.slice(1)}
          </Button>
        ))}
      </div>
      <Feedback error={standing.error || standing.saveError} busy={standing.busy}>
        {standing.status}
      </Feedback>
      {pending && (
        <div className="wstack">
          <p role="alert">
            Unconfirmed save · {markets[pending.data.family]} · {pending.data.period} ·{" "}
            {pending.data.observed_at}
          </p>
          <Evidence title="Original standing" value={pending.data} />
          <div className="wflex">
            <Button disabled={standing.busy} onClick={() => void standing.check(pending)}>
              Check saved research
            </Button>
            {pending.retry && !pending.conflict && !standing.existing(address) && (
              <Button disabled={standing.busy} onClick={() => void standing.retry(pending)}>
                Retry identical save
              </Button>
            )}
          </div>
        </div>
      )}
      {verified && (
        <>
          <p>
            {verified.source} · {verified.observed_at} {verified.stale && " · Stale"}
          </p>
          <p>{verified.coverage}</p>
          <Evidence value={verified} title="Standing and definitions" />
          <div className="wflex">
            {!pending && (
              <Button
                disabled={standing.busy || !!standing.existing(address) || !!standing.error}
                onClick={() => void standing.save()}
              >
                {standing.existing(address) ? "Saved" : "Save to Library"}
              </Button>
            )}
            {standing.assess && (
              <Button className="btn primary" onClick={standing.assess}>
                Open Builder
              </Button>
            )}
          </div>
        </>
      )}
      {panel && <Details key={panel} address={address} market={market} panel={panel} />}
    </Modal>
  )
}
function Search({
  term,
  standing,
  close,
}: {
  term: string
  standing: Standing
  close: () => void
}) {
  const lookup = useLookup(standing.search)
  const fired = useRef(false)
  useEffect(() => {
    if (lookup.input !== term) {
      lookup.setInput(term)
      return
    }
    if (!fired.current) {
      fired.current = true
      lookup.submit()
    }
  }, [lookup, term])
  const result = lookup.results
  if (lookup.selected)
    return (
      <Profile
        person={lookup.selected}
        market={standing.scope.family}
        standing={standing}
        close={close}
      />
    )
  return (
    <Modal title="Search public profiles" close={close}>
      <p>{term}</p>
      {lookup.invalid && <p role="alert">Enter a public name, profile URL or wallet address.</p>}
      <Feedback error={result.error} busy={result.isFetching} retry={() => void result.refetch()} />
      {result.data?.profiles.map((p) => (
        <div key={p.address} className="wrow">
          <div className="wstack">
            <b>{nameOf(p)}</b>
            <code>{p.address}</code>
          </div>
          <Button onClick={() => lookup.select(p)}>Inspect</Button>
        </div>
      ))}
      {result.data && !result.data.profiles.length && <p>No public matches.</p>}
    </Modal>
  )
}
// Keep the same trader at the reading edge when rows turn into cards.
function useReadingAnchor(mobile: boolean) {
  const region = useRef<HTMLDivElement>(null)
  const saved = useRef<{ address: string; action?: string; offset: number } | undefined>(undefined)
  useLayoutEffect(() => {
    const list = region.current
    if (!list) return
    const row = (el: Element | null) => el?.closest<HTMLElement>("[data-row]")
    const top = () =>
      list.getBoundingClientRect().top +
      (list.querySelector("thead")?.getBoundingClientRect().height ?? 0)
    const capture = () => {
      const active = row(document.activeElement)
      const edge = top()
      const current =
        active ??
        Array.from(list.querySelectorAll<HTMLElement>("[data-row]")).find(
          (el) => el.getBoundingClientRect().bottom > edge
        )
      saved.current = current?.dataset.row
        ? {
            address: current.dataset.row,
            action: active
              ? ([".fav", ".add", ".person", ".mgrid"].find((selector) =>
                  document.activeElement?.matches(selector)
                ) ?? ".person")
              : undefined,
            offset: current.getBoundingClientRect().top - edge,
          }
        : undefined
    }
    if (saved.current) {
      const { address, action, offset } = saved.current
      const current = list.querySelector<HTMLElement>('[data-row="' + CSS.escape(address) + '"]')
      if (current) {
        list.scrollTop += current.getBoundingClientRect().top - top() - offset
        if (action)
          (
            current.querySelector<HTMLElement>(action) ??
            current.querySelector<HTMLElement>(".person")
          )?.focus({ preventScroll: true })
      }
    }
    list.addEventListener("scroll", capture)
    document.addEventListener("focusin", capture)
    return () => {
      list.removeEventListener("scroll", capture)
      document.removeEventListener("focusin", capture)
    }
  }, [mobile])
  return region
}
export function Discovery(props: Props) {
  const { visible, marks, toggle, watch, small, build } = props
  const region = useReadingAnchor(props.mobile)
  const r = useRankings(props.period, sheet, visible, false, true)
  const { query, board, page, paging, comparison: c, discovery: d } = r
  const { family, period, sort, category } = page
  const [mode, show] = useState(""),
    [advanced, level] = useState(true),
    [profit, filter] = useState(false),
    [volume, setVolume] = useState(true)
  const standing = useStanding(page, build, board?.discovery, c.picks)
  const last = useRef(0)
  useEffect(() => {
    if (visible && last.current !== props.compareRequest) {
      last.current = props.compareRequest
      r.compare()
    }
  }, [props.compareRequest, visible, r])
  const key = (row: Trader) => family + ":" + row.address
  const [restore, load] = useState<Group>(),
    [notice, tell] = useState(""),
    [metric, inspect] = useState<{ row: Trader; id: FieldId; reading: Reading }>()
  const [applied, apply] = useState<PageFilter>(unrestricted),
    [staged, edit] = useState<PageFilter>(unrestricted)
  const addresses = c.picks.map((p) => p.row.address)
  const columns = useColumns(
    addresses,
    r.active?.address,
    standing.compared,
    !!board?.discovery,
    board
  )
  const windowed = useObservationPeriod(board, columns.question, c.picks, !!r.isStale)
  const readings = windowed.projected ?? columns.results
  const layout = columns.applied
  const projected = !!board?.discovery
  const table = columnsFor(layout, columns.question, advanced, props.available)
  const extra = projected ? table.extra : []
  const pin = (id: FieldId) =>
    layout.pinned === id && advanced
      ? {
          position: "sticky" as const,
          left: table.size("wallet"),
          backgroundColor: "var(--rowbg, var(--bar))",
          zIndex: 2,
        }
      : undefined
  const read = board && observeRows(board, readings)
  const ordered =
    board &&
    (projected ? readingOrder(layout, board, readings, columns.pair.compatible) : board.rows)
  const filtered =
    board && ordered && (projected ? filterPage(ordered, board, applied, marks, readings) : ordered)
  useEffect(() => {
    if (!restore || !visible || query.isFetching || d.pending) return
    const timer = window.setTimeout(() => {
      const restored = board && !r.isStale && restorePicks(restore, board)
      if (restored) {
        columns.pair.reset()
        c.restore(restored)
        windowed.restore(restored.map((p) => p.row.address).join("/"), restore.period, restore)
        r.compare()
        tell("")
      } else tell("The source changed. Check the original ranking before comparing again.")
      load(undefined)
    }, 0)
    return () => window.clearTimeout(timer)
  }, [restore, visible, query.isFetching, d.pending, board, r, c, windowed, columns.pair])
  const rows =
    filtered?.filter(
      (v) =>
        (!watch || marks.has(key(v))) &&
        (!profit || (v.pnl !== null && !v.pnl.startsWith("-") && /[1-9]/.test(v.pnl)))
    ) ?? []
  const close = () => show("")
  const places =
    projected &&
    read &&
    layout.sort === "priority" &&
    layout.descending &&
    ordered &&
    rows.length === ordered.length &&
    !watch &&
    !profit &&
    applied === unrestricted
      ? priorityPlaces(ordered, read)
      : undefined
  const comparisonNames = traderIdentities(c.picks.map((p) => p.row))
  const comparison = board && assessComparison(c, board, !!r.isStale)
  const fields: Metric[] = projected
    ? []
    : volume && family !== "combos"
      ? ["pnl", "volume"]
      : ["pnl"]
  const controls = (
    <div className="levelGroup" role="group" aria-label="Table view">
      {["Standard", "Advanced"].map((label, i) => (
        <button
          key={label}
          aria-pressed={advanced === !!i}
          onClick={() => {
            level(!!i)
            close()
          }}
        >
          {label}
        </button>
      ))}
    </div>
  )
  const label = category === "combos" ? "Combos" : category ? topics[category] : "Perps"
  const research = r.buyerSource
  function researchTools() {
    if (!research) r.changeSource(true)
    show("research")
  }
  const { pair } = columns
  const currentWindow = board?.discovery?.window
  const activeSearch = d.status?.history.find((record) => record.search === d.opened)
  const refresh = () =>
    research ? (d.pageError ? d.retryPage() : void d.refresh()) : void query.refetch()
  const focusPeriod = windowed.supported ? (
    <div className="period" role="group" aria-label="Recorded interval">
      {([14, 30, 90, "full"] as const).map((n) => (
        <button
          key={n}
          aria-pressed={windowed.savedWindow === n}
          onClick={() => windowed.choose(n)}
        >
          {n === "full" ? "Full" : n + "D"}
        </button>
      ))}
    </div>
  ) : null
  return (
    <main hidden={!visible}>
      <div id="heading">
        <div className="title">
          <h1>{watch ? "Watchlist" : props.mobile ? "Discovery" : "Trader discovery"}</h1>
          <span id="count">{board ? rows.length : "—"}</span>
        </div>
        <div className="headingContext">
          <button className="basisButton" onClick={watch ? props.all : () => show("basis")}>
            <Icon name={watch ? "arrow-left" : "flask-conical"} size={14} />{" "}
            {watch ? "All traders" : markets[family] + " · " + metrics[sort]}
          </button>
        </div>
        <div className="headbtn">
          {focusPeriod}
          {!research && (
            <div className="period" role="group" aria-label="Observation period">
              {keys(periods).map((p) => (
                <button key={p} aria-pressed={period === p} onClick={() => r.adjust({ period: p })}>
                  {periods[p]}
                </button>
              ))}
            </div>
          )}
          <Button
            className="btn buyerBtn"
            icon="chart-line"
            aria-label="Research tools"
            onClick={researchTools}
          >
            <span>{"Research"}</span>
          </Button>
          <Button
            className="btn startBudget"
            icon="wallet"
            aria-label="Start with a budget"
            onClick={() => show("budget")}
          >
            <span>Start with a budget</span>
            <span className="shortBudget">Budget</span>
          </Button>
          <Button className="btn primary" icon="git-compare-arrows" onClick={r.compare}>
            Compare{c.picks.length > 0 && <em>{c.picks.length}</em>}
          </Button>
        </div>
      </div>
      <div id="controls" className={!advanced ? "isSimple" : ""}>
        <div id="views" role="group" aria-label="Research views">
          {advanced && projected ? (
            (["overview", "copy", "risk", "all", "personal"] as const).map((question, i) => (
              <button
                key={question}
                aria-pressed={columns.question === question}
                onClick={() => columns.choose(question)}
              >
                <Icon
                  name={
                    i === 0
                      ? "layout-grid"
                      : i === 1
                        ? "layers"
                        : i === 2
                          ? "shield-check"
                          : i === 3
                            ? "table-2"
                            : "settings-2"
                  }
                  size={15}
                />
                {questions[question]}
              </button>
            ))
          ) : advanced ? (
            keys(markets).map((market, i) => (
              <button
                key={market}
                aria-pressed={market === family}
                disabled={research}
                onClick={() => r.market(market)}
              >
                <Icon
                  name={i === 0 ? "layout-grid" : i === 1 ? "layers" : "chart-line"}
                  size={15}
                />
                {markets[market]}
              </button>
            ))
          ) : (
            <button className="simpleLegend" onClick={() => show("basis")}>
              <Icon name="flask-conical" size={14} />
              {markets[family]} rankings
              <Icon name="info" size={13} />
            </button>
          )}
        </div>
        <div id="tools">
          {small ? (
            <button
              className="levelPick"
              onClick={() => show("level")}
              aria-label={"Table view · " + (advanced ? "Advanced" : "Standard")}
            >
              {advanced ? "Advanced" : "Standard"}
              <Icon name="chevron-down" size={13} />
            </button>
          ) : (
            controls
          )}
          <button
            className="btn cat"
            disabled={family !== "predictions" || research}
            onClick={() => show("categories")}
          >
            {label}
            <Icon name="chevron-down" size={14} />
          </button>
          <Button
            icon="sliders-horizontal"
            onClick={() => {
              edit(applied)
              show("filters")
            }}
          >
            Filters{profit && <em>1</em>}
          </Button>
          <Button
            className="btn cols"
            aria-label="Columns"
            onClick={() => (projected ? columns.customize(layout) : show("columns"))}
            icon="columns-3"
          >
            <span>Columns</span>
          </Button>
          <Hit
            label={props.focus ? "Exit focus mode" : "Focus mode"}
            onClick={props.zoom}
            icon={props.focus ? "minimize" : "maximize"}
            className="wide"
          />
        </div>
      </div>
      <div id="applied">
        {notice && <span role="status">{notice}</span>}
        {(columns.editor.pending || columns.editor.busy) && !columns.open && (
          <button onClick={columns.reopen}>Review pending column change</button>
        )}
        {d.uncertain && mode !== "research" && (
          <button onClick={researchTools}>Review pending research request</button>
        )}
        {projected && applied !== unrestricted && (
          <button onClick={() => apply(unrestricted)}>Clear page filters ×</button>
        )}
        {profit && <button onClick={() => filter(false)}>Positive PnL ×</button>}
        {r.isStale && board && (
          <span role="alert">Stale results · Refresh before choosing a trader.</span>
        )}
      </div>
      {research && (
        <div className="wline">
          <Button onClick={() => r.changeSource(false)}>Back to rankings</Button>
          <span>
            Buyer research
            {activeSearch &&
              " · " +
                activeSearch.used +
                "/" +
                activeSearch.ceiling +
                " attempts · " +
                activeSearch.completed +
                "/" +
                activeSearch.cycles +
                " checks"}
          </span>
          {currentWindow && (
            <label>
              Buyer order{" "}
              <select
                className="wselect"
                disabled={d.pending || !!d.uncertain}
                value={currentWindow.order}
                onChange={(e) => d.browse(e.target.value as typeof currentWindow.order, 1)}
              >
                <option value="seed">Original sample</option>
                <option value="days">Most active days</option>
                <option value="markets">Most markets</option>
                <option value="small">Smallest average purchase</option>
                <option value="sparse">One attributed event</option>
                <option value="light">Light activity</option>
              </select>{" "}
              · {currentWindow.total} buyers
            </label>
          )}
          <Button onClick={() => show("research")}>Research history</Button>
        </div>
      )}
      <div
        ref={region}
        id="results"
        role="region"
        aria-label="Trader leaderboard"
        tabIndex={-1}
        className={!advanced ? "simpleTable" : ""}
      >
        <Feedback
          error={research ? d.error || d.pageError : query.error}
          busy={research ? d.pending : query.isFetching}
          retry={refresh}
        />
        {research && !board && !d.pending && !d.error && (
          <div className="empty">
            <h2>No current research</h2>
            <p>Open a saved search or choose a bounded check.</p>
            <Button onClick={() => show("research")}>Research tools</Button>
          </div>
        )}
        {board && rows.length === 0 && (
          <div className="empty">
            <h2>
              {board.rows.length ? "No matching traders on this page" : "No traders returned"}
            </h2>
            <p>{board.coverage}</p>
            <Button
              onClick={() => {
                filter(false)
                apply(unrestricted)
                props.all()
                r.reset()
              }}
            >
              Clear filters
            </Button>
          </div>
        )}
        {!!board &&
          rows.length > 0 &&
          (props.mobile ? (
            rows.map((row) => {
              const name = nameOf(row),
                picked = !!c.rowSelection[row.address],
                star = marks.has(key(row))
              return (
                <article data-row={row.address} key={key(row)}>
                  <div className="mwho">
                    <button
                      className="fav"
                      aria-label={(star ? "Unstar " : "Star ") + name}
                      aria-pressed={star}
                      onClick={() => toggle(key(row))}
                    >
                      <Icon name="star" size={15} />
                    </button>
                    <button className="person" onClick={() => r.inspect(row)}>
                      <Avatar wallet={row.address} size={32} />
                      <span className="who">
                        <b>{name}</b>
                        <span>{shortAddress(row.address)}</span>
                      </span>
                    </button>
                    {projected && (
                      <ReadingValue field="priority" reading={read!(row, "priority")} />
                    )}
                    <button
                      className="add"
                      aria-label={c.toggleLabel(row.address) + " · " + name}
                      aria-pressed={picked}
                      disabled={!c.canToggle(row.address)}
                      onClick={() => c.toggle(row.address)}
                    >
                      <Icon name={picked ? "check" : "plus"} size={15} />
                    </button>
                  </div>
                  <button className="mgrid" onClick={() => r.inspect(row)}>
                    {fields.map((k) => (
                      <span key={k}>
                        <small>
                          {metrics[k]} · {board.definitions[k].unit}
                        </small>
                        <bdi>{formatDecimal(row[k], k === "pnl")}</bdi>
                      </span>
                    ))}
                    {extra
                      .filter((k) => k !== "priority")
                      .slice(0, advanced ? 4 : 3)
                      .map((k) => (
                        <span key={k}>
                          <small>{table.label(k)}</small>
                          <ReadingValue reading={read!(row, k)} field={k} />
                        </span>
                      ))}
                  </button>
                </article>
              )
            })
          ) : (
            <table
              className={projected ? table.style : ""}
              aria-label="Trader comparison"
              style={{ minWidth: projected ? table.width : 820 }}
            >
              <colgroup>
                <col style={{ width: projected ? table.size("wallet") : 252 }} />
                {fields.map((k) => (
                  <col key={k} />
                ))}
                {extra.map((id) => (
                  <col key={id} style={{ width: table.size(id) }} />
                ))}
                {advanced && !projected && (
                  <>
                    <col />
                    <col />
                  </>
                )}
                <col style={{ width: 42 }} />
              </colgroup>
              <thead>
                <tr>
                  <th scope="col" data-col="wallet">
                    Trader
                  </th>
                  {fields.map((k) => (
                    <th key={k} scope="col" aria-sort={sort === k ? "descending" : undefined}>
                      <button
                        data-act="sort"
                        aria-label={"Sort by " + metrics[k] + " · " + board.definitions[k].unit}
                        disabled={research}
                        onClick={() => r.sortBy(k)}
                        title={board.definitions[k].meaning}
                      >
                        {metrics[k]} · {board.definitions[k].unit}
                        <Icon name={sort === k ? "arrow-down" : "chevrons-up-down"} size={13} />
                      </button>
                    </th>
                  ))}
                  {extra.map((id) => (
                    <th
                      key={id}
                      scope="col"
                      data-col={id}
                      style={pin(id)}
                      aria-sort={
                        layout.sort === id
                          ? layout.descending
                            ? "descending"
                            : "ascending"
                          : undefined
                      }
                    >
                      <button
                        data-act="sort"
                        aria-label={"Sort by " + table.label(id)}
                        disabled={orderHeld(board, id, readings, pair.compatible)}
                        title={labels[id][2]}
                        onClick={() => columns.sortPage(id)}
                      >
                        {table.label(id)}
                        <Icon
                          name={
                            layout.sort === id
                              ? layout.descending
                                ? "arrow-down"
                                : "arrow-up"
                              : "chevrons-up-down"
                          }
                          size={layout.sort === id ? 13 : 11}
                        />
                      </button>
                    </th>
                  ))}
                  {advanced && !projected && (
                    <>
                      <th scope="col">Market</th>
                      <th scope="col">Provider time</th>
                    </>
                  )}
                  <th scope="col">
                    <span className="sr">Compare</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const name = nameOf(row),
                    picked = !!c.rowSelection[row.address],
                    star = marks.has(key(row))
                  return (
                    <tr data-row={row.address} key={key(row)} className={picked ? "picked" : ""}>
                      <th scope="row">
                        <div className="identity">
                          <button
                            className="fav"
                            aria-label={(star ? "Unstar " : "Star ") + name}
                            aria-pressed={star}
                            onClick={() => toggle(key(row))}
                          >
                            <Icon name="star" size={15} />
                          </button>
                          <span className="ord">
                            <Rank value={projected ? places?.get(row.address) : row.rank} />
                          </span>
                          <button
                            className="person"
                            onClick={() => r.inspect(row)}
                            title={row.address}
                          >
                            <Avatar wallet={row.address} />
                            <span className="who">
                              <b>{name}</b>
                              <span>{shortAddress(row.address)}</span>
                            </span>
                          </button>
                        </div>
                      </th>
                      {fields.map((k) => (
                        <td
                          key={k}
                          data-col={k === "pnl" ? "realized" : k}
                          className={
                            k === "pnl" && row.pnl
                              ? row.pnl.startsWith("-")
                                ? "loss"
                                : "gain"
                              : ""
                          }
                        >
                          <button
                            className="measurement"
                            aria-label={
                              metrics[k] +
                              " for " +
                              name +
                              " · " +
                              formatDecimal(row[k], k === "pnl") +
                              " " +
                              board.definitions[k].unit
                            }
                            onClick={() => r.inspect(row)}
                          >
                            <bdi>{formatDecimal(row[k], k === "pnl")}</bdi>
                          </button>
                        </td>
                      ))}
                      {extra.map((id) => {
                        const reading = read!(row, id)
                        return (
                          <td key={id} data-col={id} style={pin(id)}>
                            <button
                              className="measurement"
                              title={reading.detail}
                              aria-label={
                                labels[id][0] +
                                " for " +
                                name +
                                " · " +
                                (reading.value ?? "Unavailable") +
                                " " +
                                (reading.unit ?? "")
                              }
                              onClick={() => inspect({ row, id, reading })}
                            >
                              <ReadingValue field={id} reading={reading} />
                            </button>
                          </td>
                        )
                      })}
                      {advanced && !projected && (
                        <>
                          {[label, board.provider_at ?? "Unavailable"].map((item, i) => (
                            <td key={i}>
                              <button
                                className="measurement"
                                aria-label={item + " · " + name}
                                onClick={() => r.inspect(row)}
                              >
                                <bdi>{item}</bdi>
                              </button>
                            </td>
                          ))}
                        </>
                      )}
                      <td>
                        <button
                          className="add"
                          aria-label={c.toggleLabel(row.address) + " · " + name}
                          aria-pressed={picked}
                          disabled={!c.canToggle(row.address)}
                          onClick={() => c.toggle(row.address)}
                        >
                          <Icon name={picked ? "check" : "plus"} size={15} />
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          ))}
      </div>
      <footer id="foot">
        <span>
          <Icon name="list" size={14} />
          <b>{rows.length} traders</b> ·{" "}
          {board ? observationTime(board.observed_at, props.zone, true) : "Time unavailable"}
        </span>
        {projected && <span>Trader in USDC · Copy in simulated USD</span>}
        <button onClick={() => show("basis")}>Source &amp; limits</button>
        <span className="wflex">
          <Hit
            label="Refresh rankings"
            icon="refresh-cw"
            disabled={query.isFetching}
            onClick={refresh}
          />
          <Hit
            label="Previous page"
            icon="chevron-left"
            disabled={
              research
                ? !currentWindow || currentWindow.page <= 1 || d.pending || !!d.uncertain
                : !page.cursor
            }
            onClick={() =>
              currentWindow
                ? d.browse(currentWindow.order, currentWindow.page - 1)
                : paging.previous()
            }
          />
          Page {currentWindow?.page ?? paging.number ?? "—"}
          <Hit
            label="Next page"
            icon="chevron-right"
            disabled={
              research
                ? !currentWindow ||
                  currentWindow.page * buyerPageSize >= currentWindow.total ||
                  d.pending ||
                  !!d.uncertain
                : !paging.canAdvance
            }
            onClick={() =>
              currentWindow
                ? d.browse(currentWindow.order, currentWindow.page + 1)
                : paging.advance()
            }
          />
        </span>
      </footer>
      {visible && (
        <>
          {mode === "research" && <Research d={d} close={close} />}
          {columns.open && <Configure columns={columns} />}
          {metric && (
            <Modal title={labels[metric.id][0]} close={() => inspect(undefined)}>
              <code>{metric.row.address}</code>
              <p>{metric.reading.detail}</p>
              <Evidence value={metric.reading} title="Exact reading" />
            </Modal>
          )}
          {props.search ? (
            <Search
              key={props.search}
              term={props.search}
              standing={standing}
              close={props.close}
            />
          ) : r.panel === "trader" ? (
            r.active ? (
              <Profile
                key={r.active.address}
                person={r.active}
                market={family}
                standing={standing}
                close={r.close}
              />
            ) : (
              <Modal title="Trader unavailable" close={r.close}>
                Return to the list and check the wallet.
              </Modal>
            )
          ) : (
            r.panel === "compare" && (
              <Modal title="Compare traders" close={r.close} wide>
                <p>Choose + beside up to three traders in the same ranking.</p>
                {c.hiddenBoard && (
                  <p role="alert">
                    Your picks belong to {rankingLabel(c.hiddenBoard)}. Return to that ranking or
                    clear comparison to start over here.
                  </p>
                )}
                {c.picks.map(({ row, board: b }) => (
                  <div key={row.address} className="wrow">
                    <div className="wstack">
                      <b>{nameOf(row)}</b>
                      <code>{row.address}</code>
                      <small>{b.observed_at}</small>
                    </div>
                    <b>
                      {formatDecimal(row[b.sort])} {b.definitions[b.sort].unit}
                    </b>
                  </div>
                ))}
                {c.picks.length >= 1 && (
                  <ComparePlot
                    picks={c.picks}
                    pair={pair}
                    options={windowed.options}
                    setOptions={windowed.setOptions}
                    blocked={
                      !board ||
                      !!board.stale ||
                      !!r.isStale ||
                      comparison?.metric !== board.sort ||
                      c.earlier ||
                      c.earlierSample ||
                      !comparison?.shared ||
                      !!c.hiddenBoard
                    }
                  />
                )}
                {c.picks.length >= 2 &&
                  board &&
                  !r.isStale &&
                  !board.stale &&
                  !pair.dates &&
                  comparison?.metric === board.sort &&
                  !c.earlier &&
                  !c.earlierSample &&
                  comparison?.shared && (
                    <Button
                      onClick={() => {
                        const g = comparisonGroup(
                          c.picks,
                          page,
                          windowed.savedWindow,
                          windowed.options
                        )
                        props.save({ ...g, restore: () => load(g) })
                        tell("Comparison saved for this session.")
                        r.close()
                      }}
                    >
                      Save comparison
                    </Button>
                  )}
                {c.picks.length === 2 && (
                  <>
                    <Button
                      disabled={!!r.isStale || c.earlier || c.earlierSample}
                      onClick={() => pair.check(completedDays(Date.now()))}
                    >
                      Compare 14 closed UTC days
                    </Button>
                    {pair.dates && (
                      <>
                        <p>
                          {pair.dates.from} – {pair.dates.through} UTC ·{" "}
                          {pair.compatible ? "Matched terms" : "Check terms before comparing"} ·
                          Return to recorded replay to save your ranking picks.
                        </p>
                        <Button onClick={pair.reset}>Return to recorded replay</Button>
                        {[pair.left, pair.right].map((item, i) => (
                          <div key={addresses[i]}>
                            <code>{addresses[i]}</code>
                            {item.gap ? (
                              <>
                                <p>{item.gap}</p>
                                {item.retry && (
                                  <Button onClick={() => void item.retry?.()}>Retry report</Button>
                                )}
                              </>
                            ) : (
                              <Evidence title="Closed simulation" value={item.facts} />
                            )}
                          </div>
                        ))}
                      </>
                    )}
                  </>
                )}
                {board?.discovery && addresses.length > 0 && (
                  <BuyerReview sample={board.discovery} addresses={addresses} />
                )}
                {comparison?.reason && <p role="alert">{comparison.reason}</p>}
                {comparison?.gap && (
                  <Pair
                    label={
                      metrics[comparison.metric] +
                      " · " +
                      comparisonNames.name(comparison.gap.first) +
                      (comparison.gap.tied
                        ? " tied with "
                        : comparison.gap.bothLosses
                          ? " lost less than "
                          : " ahead of ") +
                      comparisonNames.name(comparison.gap.next)
                    }
                  >
                    {comparison.gap.value} {board?.definitions[comparison.metric].unit}
                  </Pair>
                )}
                <div className="wflex">
                  {(c.picks.length > 0 || c.hiddenBoard) && (
                    <Button
                      onClick={() => {
                        c.clear()
                        pair.reset()
                      }}
                    >
                      Clear comparison
                    </Button>
                  )}
                  {comparison?.gap && family === "predictions" && !r.isStale && (
                    <Button
                      onClick={() =>
                        build({
                          origin: "Comparison",
                          picks: c.picks.map(({ row, board: b }) => researchPick(row.address, b)),
                        })
                      }
                    >
                      Open Builder
                    </Button>
                  )}
                </div>
              </Modal>
            )
          )}
          {mode === "level" && (
            <Modal title="Table view" close={close}>
              {controls}
            </Modal>
          )}
          {mode === "categories" && (
            <Modal title="Categories" close={close}>
              {keys(topics).map((k) => (
                <button
                  className="menuitem"
                  key={k}
                  onClick={() => {
                    r.adjust({ category: k })
                    close()
                  }}
                >
                  {topics[k]}
                </button>
              ))}
            </Modal>
          )}
          {mode === "filters" && (
            <Modal title="Filters" close={close}>
              <label className="tick">
                <input type="checkbox" checked={profit} onChange={() => filter(!profit)} />
                Positive PnL on this page
              </label>
              {projected && (
                <>
                  <select
                    className="wselect"
                    aria-label="Copy result"
                    value={staged.kind}
                    onChange={(e) =>
                      edit({ ...staged, kind: e.target.value as PageFilter["kind"] })
                    }
                  >
                    {keys(pageFilters).map((k) => (
                      <option key={k} value={k}>
                        {pageFilters[k]}
                      </option>
                    ))}
                  </select>
                  {keys(limits).map((k) => (
                    <Field
                      key={k}
                      label={limits[k]}
                      value={staged.bounds[k] ?? ""}
                      aria-invalid={invalidLimit(k, staged.bounds[k] ?? "")}
                      onChange={(e) =>
                        edit({ ...staged, bounds: { ...staged.bounds, [k]: e.target.value } })
                      }
                    />
                  ))}
                  <Button
                    disabled={keys(limits).some((k) => invalidLimit(k, staged.bounds[k] ?? ""))}
                    onClick={() => {
                      apply(staged)
                      close()
                    }}
                  >
                    Apply filters
                  </Button>
                </>
              )}
              <Button
                onClick={() => {
                  filter(false)
                  apply(unrestricted)
                  if (!research) r.reset()
                  close()
                }}
              >
                Reset filters
              </Button>
            </Modal>
          )}
          {mode === "columns" && (
            <Modal title="Columns" close={close}>
              <label className="tick">
                <input
                  type="checkbox"
                  disabled={family === "combos"}
                  checked={volume && family !== "combos"}
                  onChange={() => setVolume(!volume)}
                />
                Volume
              </label>
              <p className="notice">
                PnL and trader identity stay visible. Additional measurements require their own
                dated evidence.
              </p>
            </Modal>
          )}
          {mode === "basis" && (
            <Modal title="Source and limits" close={close}>
              {board ? (
                <>
                  <p>
                    {board.source} · {board.observed_at}
                  </p>
                  <p>{board.coverage}</p>
                  {fields.map((k) => (
                    <p className="notice" key={k}>
                      {metrics[k]} · {board.definitions[k].unit} · {board.definitions[k].meaning}
                    </p>
                  ))}
                  <p>Provider time · {board.provider_at ?? "Unavailable"}</p>
                </>
              ) : (
                <p>No verified source available.</p>
              )}
            </Modal>
          )}
          {mode === "budget" && (
            <Budget
              scope={page}
              build={(target) => {
                close()
                build(target)
              }}
              close={close}
            />
          )}
        </>
      )}
    </main>
  )
}
