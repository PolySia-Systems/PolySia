import { useLayoutEffect, useState, useEffect, useRef } from "react"
import { useOwnerAccess } from "@/platform/preferences/owner-access"
import { profileTitle, usePublicText } from "@/platform/preferences/profile"
import { useTabMarks } from "@/platform/preferences/tab-marks"
import { useLocation } from "@/platform/navigation/location"
import type { usePreferences, useTabAppearance } from "@/platform/preferences/settings"
import { useComparisonLibrary } from "./comparison-library"
import { useVisits } from "./visits"
import { destinationUrl, destinations, home, type Destination } from "./destinations"
import type { Target } from "@/domain/target"
import { Brand, Icon, type SymbolName } from "@/components/icons"
import { Button, Hit, Modal } from "@/components/controls"
import { Independent } from "@/features/independent"
import { Shared } from "@/features/shared"
import { Operations } from "@/features/operations"
import { Settings } from "@/features/settings"
import { profilePortraits } from "@/components/portraits"
import { Attention } from "@/workspace/attention"
import { Profile, Sessions } from "@/workspace/profile"
import { Library } from "@/features/library"
import { Builder, Allocation } from "@/features/builder"
import { Discovery } from "@/features/discovery"
import { Accounts, useAccountSelection } from "@/features/wallets"
const pages: Record<Destination, [string, SymbolName]> = {
  discovery: ["Discovery", "compass"],
  library: ["Library", "book-marked"],
  wallets: ["Accounts", "wallet"],
  builder: ["Builder", "drafting-compass"],
  independent: ["Independent", "activity"],
  shared: ["Forward & Replay", "layers"],
  operations: ["Command Center", "activity"],
  settings: ["Settings", "settings-2"],
}
const size = () => ({ w: innerWidth, h: innerHeight })
type Props = {
  preferences: ReturnType<typeof usePreferences>
  theme: ReturnType<typeof useTabAppearance>
  target?: string
  active: boolean
}
export function Workspace({ preferences, theme, target, active }: Props) {
  const { recovery } = preferences
  const prefs = preferences.data
  const standalone = (key: Destination) => ["operations", "settings", "wallets"].includes(key)
  const owner = useOwnerAccess()
  const masked = owner.options.masked
  useLayoutEffect(() => {
    if (!owner.options.onReturn || masked) return
    function conceal() {
      if (document.hidden) owner.update({ masked: true })
    }
    document.addEventListener("visibilitychange", conceal)
    return () => document.removeEventListener("visibilitychange", conceal)
  }, [owner, masked])
  const selection = useAccountSelection()
  const library = useComparisonLibrary()
  const [dialog, open] = useState(""),
    [rail, expand] = useState(false),
    [focus, zoom] = useState(false),
    [dimensions, resize] = useState(size)
  const [query, search] = useState(""),
    [request, lookup] = useState(""),
    [watch, stars] = useState(false),
    [compares, compare] = useState(0)
  const [marks, mark] = useTabMarks("polysia.public.stars", (id) =>
    /^(predictions|combos|perps):0x[a-f0-9]{40}$/.test(id)
  )
  const input = useRef<HTMLInputElement>(null)
  const text = usePublicText()
  const { entry, push } = useLocation(() => {
    open("")
    zoom(false)
  })
  const requested = new URLSearchParams(entry.search).get("tool")
  const wanted = destinations.find((d) => d === requested) ?? home
  const route = recovery && !standalone(wanted) ? "operations" : wanted
  const { request: targetReceipt, dismiss: closeReceipt } = selection
  useLayoutEffect(() => {
    if (targetReceipt && (masked || route !== "wallets")) closeReceipt()
  }, [targetReceipt, masked, route, closeReceipt])
  const visit = useVisits(route, entry.state.visit, !!entry.state.context)
  function go(next: Destination, selection?: Target, run?: string) {
    open("")
    zoom(false)
    if (dimensions.w <= 1100) expand(false)
    if (route === next && !selection && !run) return
    const token = visit.next(
      next,
      selection,
      run,
      document.activeElement?.closest("dialog") ? "switcher" : document.activeElement?.id,
      document.getElementById(route === "discovery" ? "results" : "workspace")?.scrollTop
    )
    push(destinationUrl(next), { visit: token, context: true })
  }
  const close = () => open("")
  const compact =
    prefs?.tableSpacing === "compact" ||
    (prefs?.tableSpacing === "auto" &&
      (dimensions.w < 741
        ? dimensions.h < 680
        : dimensions.h < 845 || dimensions.w - (rail ? 202 : 62) < 1140))
  useLayoutEffect(() => {
    document.body.classList.toggle("compact", compact)
    document.body.classList.toggle("inside", route !== "discovery")
    document.body.classList.toggle("open", rail)
    document.body.classList.toggle("focus", focus)
    document.body.dataset.density = { auto: "Auto", standard: "Standard", compact: "Compact" }[
      prefs?.tableSpacing ?? "auto"
    ]
    return () => {
      document.body.className = ""
      delete document.body.dataset.density
    }
  }, [rail, focus, compact, prefs?.tableSpacing, route])
  const overlay = rail && dimensions.w <= 1100
  useLayoutEffect(() => {
    if (!overlay) return
    const sidebar = document.getElementById("rail")
    const background = document.querySelectorAll<HTMLElement>(
      "header, #workspace, #shell main, .skip"
    )
    background.forEach((el) => {
      el.inert = true
    })
    sidebar?.querySelector<HTMLElement>('[aria-current="page"]')?.focus()
    return () => {
      background.forEach((el) => {
        el.inert = false
      })
      document.getElementById("panel")?.focus({ preventScroll: true })
    }
  }, [overlay])
  useLayoutEffect(() => {
    if (dialog === "find") document.getElementById("public-query")?.focus()
  }, [dialog])
  useEffect(() => {
    const sizing = () => {
      resize(size())
      if (innerWidth <= 1100) zoom(false)
    }
    const key = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        document.querySelector("dialog[open]") ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey
      )
        return
      const k = e.key.toLowerCase()
      if (overlay) {
        if (k === "escape") expand(false)
        if (k === "tab") {
          const links = Array.from(
            document.querySelectorAll<HTMLElement>("#rail a,#rail button:not(:disabled)")
          ).filter((el) => el.getClientRects().length)
          const first = links[0],
            last = links.at(-1)
          if (e.shiftKey ? e.target === first : e.target === last) {
            e.preventDefault()
            ;(e.shiftKey ? last : first)?.focus()
          }
        }
        return
      }
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement ||
        (e.target instanceof HTMLElement && e.target.isContentEditable)
      )
        return
      if (k === "/" && !recovery) {
        e.preventDefault()
        if (input.current?.getClientRects().length) input.current.focus()
        else open("find")
      }
      if (k === "?") open("help")
      if (k === "escape") zoom(false)
      if (route === "discovery" && !e.repeat) {
        if (k === "f" && innerWidth > 1100) zoom((v) => !v)
        if (k === "c") compare((n) => n + 1)
      }
    }
    window.addEventListener("resize", sizing)
    window.addEventListener("keydown", key)
    return () => {
      window.removeEventListener("resize", sizing)
      window.removeEventListener("keydown", key)
    }
  }, [route, overlay, recovery])
  useLayoutEffect(() => {
    const workspace = document.getElementById(route === "discovery" ? "results" : "workspace")
    if (workspace && (route !== "discovery" || visit.current.scroll !== undefined)) {
      workspace.scrollTop = visit.current.scroll ?? 0
      const anchor = visit.current.anchor && document.getElementById(visit.current.anchor)
      const target = anchor && anchor.getClientRects().length ? anchor : workspace
      target.focus({ preventScroll: true })
    }
  }, [route, visit.current])
  function nav(key: Destination, modal = false) {
    const [name, icon] = pages[key]
    if (recovery && !standalone(key)) return null
    return (
      <a
        key={key}
        id={modal ? undefined : "nav-" + key}
        href={destinationUrl(key)}
        aria-label={name}
        title={name}
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return
          e.preventDefault()
          go(key)
        }}
        className={"nav " + (route === key ? "current" : "")}
        aria-current={route === key ? "page" : undefined}
      >
        <Icon name={icon} size={19} />
        <span>{name}</span>
      </a>
    )
  }
  function submit() {
    if (query.trim() && !text.warning) {
      go("discovery")
      lookup(query.trim())
      open("search")
    }
  }
  if (owner.closing)
    return (
      <div id="boot" role="status">
        Locking this tab…
      </div>
    )
  const profile = owner.owner.profile
  return (
    <>
      <a className="skip" href={route === "discovery" ? "#results" : "#workspace"}>
        Skip to content
      </a>
      <header>
        <div className="brand">
          <button
            id="panel"
            aria-controls="rail"
            aria-expanded={rail}
            aria-label={rail ? "Collapse sidebar" : "Expand sidebar"}
            onClick={() => expand(!rail)}
          >
            <Icon name="panel-left" size={19} />
          </button>
          <Brand />
        </div>
        <div id="searchBox" inert={recovery}>
          <span id="glass">
            <Icon name="search" />
          </span>
          <input
            id="query"
            ref={input}
            placeholder="Search trader or wallet"
            aria-label="Search trader or wallet"
            name="query"
            autoComplete="off"
            spellCheck={false}
            value={query}
            {...text.field(search)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault()
                submit()
              }
              if (e.key === "Escape") {
                e.preventDefault()
                if (query) search("")
                else e.currentTarget.blur()
              }
            }}
          />
          <kbd>/</kbd>
          <button aria-label="Clear search" hidden={!query} onClick={() => search("")}>
            ×
          </button>
        </div>
        <button
          className="sample"
          id="switcher"
          onClick={() => open("pages")}
          aria-label="Workspace pages"
        >
          <Icon name="layout-grid" size={16} />
          <span>{profile.space}</span>
          <Icon name="chevron-down" size={14} />
        </button>
        <div id="utils">
          <Hit
            className="phone"
            disabled={recovery}
            label="Search"
            icon="search"
            onClick={() => open("find")}
          />
          <button
            className="sample"
            data-act="data"
            aria-label={"Workspace identity · " + (active ? target?.slice(-8) : "Research")}
            onClick={() => open("identity")}
          >
            <Icon name="shield" size={14} />
            {active ? target?.slice(-8) : "Research"}
          </button>
          <Hit
            className="desk"
            label="Display preferences"
            icon="rows-3"
            onClick={() => go("settings")}
          />
          <Hit
            className="desk"
            icon="circle-help"
            label="How to read Discovery"
            onClick={() => open("help")}
          />
          <Hit
            icon={theme.shown === "light" ? "moon" : "sun"}
            label={"Switch to " + (theme.shown === "light" ? "dark" : "light") + " mode"}
            onClick={() => theme.change(theme.shown === "light" ? "dark" : "light")}
          />
          {active ? (
            <Attention
              post={owner.post}
              masked={masked}
              show={dialog === "alerts"}
              open={() => open("alerts")}
              close={close}
              accounts={(request) => {
                if (request && !masked) selection.locate(request)
                go("wallets")
              }}
              operations={() => go("operations")}
            />
          ) : (
            <Hit icon="bell" label="Account alerts" onClick={() => go("wallets")} />
          )}
          <i />
          <div id="operator">
            <button
              className="systemButton"
              aria-label="System status and Command Center"
              onClick={() => go("operations")}
            >
              <Icon name="activity" />
              <span>System</span>
              <Icon name="chevron-down" size={13} />
            </button>
            <button
              className="connectBtn"
              aria-label="Connect account"
              aria-haspopup="dialog"
              onClick={() => open("connect")}
            >
              <Icon name="wallet" size={16} />
              <span>
                Connect<span className="fullLink"> account</span>
              </span>
            </button>
          </div>
          <button
            className="ownerBtn"
            aria-label={"Profile and settings · " + profileTitle(profile)}
            onClick={() => open("identity")}
          >
            <span className="portrait" aria-hidden="true">
              <img
                width="28"
                height="28"
                alt=""
                src={profile.photo || profilePortraits[profile.emblem ?? 0]}
              />
            </span>
          </button>
        </div>
      </header>
      <div id="shell">
        {overlay && (
          <div className="railShade" aria-hidden="true" onPointerDown={() => expand(false)} />
        )}
        <aside
          id="rail"
          role={overlay ? "dialog" : undefined}
          aria-modal={overlay || undefined}
          aria-label="Sidebar"
        >
          <nav aria-label="Research">
            <div className="rail-h">Research</div>
            {destinations.slice(0, 3).map((key) => nav(key))}
          </nav>
          <hr />
          <nav aria-label="Strategies">
            <div className="rail-h">Strategies</div>
            {destinations.slice(3, 6).map((key) => nav(key))}
          </nav>
          <hr />
          <nav aria-label="Quick access">
            <div className="rail-h">Quick access</div>
            <button
              className="nav"
              aria-label="Watchlist"
              title="Watchlist"
              aria-pressed={watch}
              onClick={() => {
                go("discovery")
                stars(!watch)
              }}
            >
              <Icon name="star" />
              <span>Watchlist</span>
              <small>{marks.size}</small>
            </button>
            <button
              className="nav"
              aria-label="Compare traders"
              title="Compare"
              onClick={() => {
                go("discovery")
                compare((n) => n + 1)
              }}
            >
              <Icon name="git-compare-arrows" />
              <span>Compare</span>
            </button>
          </nav>
          <div className="railtail">
            <hr />
            <div className="rail-h">Workspace</div>
            {destinations.slice(6).map((key) => nav(key))}
            <button className="nav" aria-label="Shortcuts" onClick={() => open("help")}>
              <Icon name="keyboard" />
              <span>Shortcuts</span>
            </button>
          </div>
        </aside>
        <section
          id="workspace"
          role="main"
          aria-label="Workspace"
          tabIndex={-1}
          hidden={route === "discovery"}
        >
          <div className="ws" data-page={route}>
            {recovery && (
              <div role="alert" className="notice">
                Research records unavailable. Check outstanding orders and installation controls
                independently.
                <Button
                  disabled={preferences.isFetching}
                  onClick={() => void preferences.refetch()}
                >
                  Retry workspace
                </Button>
              </div>
            )}
            {route === "wallets" && masked && (
              <p className="notice" role="status">
                Linked accounts and downloads hidden. Use Profile and settings to show private
                details.
              </p>
            )}
            {route === "wallets" && !masked && dialog !== "connect" && (
              <Accounts
                selection={selection}
                connect={false}
                close={close}
                accounts={() => go("wallets")}
                allocate={(wallet) => <Allocation suggested={wallet} drafts={[]} />}
              />
            )}
            {route === "library" && library.groups.length > 0 && (
              <section className="wpanel">
                <h2>Session comparisons</h2>
                {library.groups.map((g) => (
                  <div key={g.key} className="wrow">
                    <div className="wstack">
                      <b>{g.title}</b>
                      <small>{g.detail}</small>
                    </div>
                    <div className="wflex">
                      <Button
                        onClick={() => {
                          g.restore()
                          push(g.url, { visit: visit.next("discovery") })
                        }}
                      >
                        Open comparison
                      </Button>
                      <Button onClick={() => library.remove(g.key)}>Remove</Button>
                    </div>
                  </div>
                ))}
              </section>
            )}
            <div hidden={route !== "library"}>
              <Library active={route === "library"} build={(t) => go("builder", t)} />
            </div>
            {!recovery && prefs && (
              <div hidden={route !== "builder"}>
                <Builder
                  masked={masked}
                  active={route === "builder"}
                  zone={prefs.zone}
                  target={visit.current.target}
                  discover={() => go("discovery")}
                  independent={(id) => go("independent", undefined, id)}
                  shared={() => go("shared")}
                />
              </div>
            )}
            <div hidden={route !== "settings"}>
              {prefs && (!recovery || preferences.independentSettings) ? (
                <Settings
                  active={route === "settings"}
                  resetTheme={() => theme.change("workspace")}
                  compact={compact}
                  savedSpacing={prefs.tableSpacing}
                />
              ) : (
                <p role="status">
                  Settings unverified.{" "}
                  <Button onClick={() => void preferences.retrySettings()}>Check settings</Button>
                </p>
              )}
              {route === "settings" && (
                <>
                  <Profile owner={owner} />
                  {active && <Sessions owner={owner} />}
                </>
              )}
            </div>
            {route === "independent" && (
              <Independent
                initial={visit.current.run}
                select={(id) => go("independent", undefined, id)}
                build={() => go("builder")}
              />
            )}
            {!recovery && (
              <div hidden={route !== "shared"}>
                <Shared
                  active={route === "shared"}
                  selected={visit.current.run}
                  open={(id) => go("shared", undefined, id)}
                />
              </div>
            )}
            <Operations
              masked={masked}
              active={route === "operations"}
              reduced={prefs?.refresh === "reduced"}
              installed={active}
            />
            {visit.current.expired && (
              <p role="alert">
                This visit expired. Reopen the original selection before making changes.
              </p>
            )}
          </div>
        </section>
        {prefs && (
          <Discovery
            mobile={dimensions.w < 741}
            save={library.save}
            zone={prefs.zone}
            visible={route === "discovery"}
            period={prefs.period}
            compareRequest={compares}
            search={dialog === "search" ? request : ""}
            close={close}
            marks={marks}
            toggle={mark}
            watch={watch}
            all={() => stars(false)}
            focus={focus}
            zoom={() => zoom(!focus)}
            available={
              dimensions.w - (rail ? 202 : 62) - Math.max(32, Math.min(dimensions.w * 0.038, 72))
            }
            small={dimensions.w < 1140 || (rail && dimensions.w < 1380)}
            build={(t) => go("builder", t)}
          />
        )}
      </div>
      {dialog === "pages" && (
        <Modal title="Workspace pages" close={close}>
          {destinations.map((key) => nav(key, true))}
        </Modal>
      )}
      {dialog === "find" && (
        <Modal title="Search trader or wallet" close={close}>
          <div className="wfield">
            <input
              id="public-query"
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  submit()
                }
              }}
              aria-label="Public name or wallet"
              value={query}
              {...text.field(search)}
            />
          </div>
          <Button onClick={submit}>Search</Button>
        </Modal>
      )}
      {dialog === "connect" && masked && (
        <Modal title="Private details hidden" close={close}>
          <p>Show private details in Profile and settings to connect an account.</p>
          <Button onClick={close}>Close</Button>
        </Modal>
      )}
      {dialog === "connect" && !masked && (
        <Accounts
          selection={selection}
          connect
          close={close}
          accounts={() => go("wallets")}
          allocate={() => null}
        />
      )}
      {dialog === "identity" && (
        <Modal title={profileTitle(profile)} close={close}>
          <p>
            {profile.space} · {target?.slice(-8) ?? "No private session"}
          </p>
          {owner.expires && <p>Session expires {new Date(owner.expires).toISOString()}</p>}
          <div className="wflex">
            <Button onClick={() => go("settings")}>Profile and settings</Button>
            {active && (
              <Button onClick={() => owner.update({ masked: !masked })}>
                {masked ? "Show private details" : "Hide private details"}
              </Button>
            )}
            {active && <Button onClick={owner.lock}>Lock this tab</Button>}
          </div>
        </Modal>
      )}
      {dialog === "help" && (
        <Modal title="Discovery shortcuts" close={close}>
          <p>
            Press / to search for a public name or wallet. Press C to compare, F for desktop focus
            mode, ? for help and Escape to leave focus mode or close a dialog.
          </p>
          <p className="notice">
            A star marks a public wallet in this tab. Choose + to compare up to three traders on the
            same basis. Open a name for exact values, timing and sources. A public result grants no
            account access.
          </p>
        </Modal>
      )}
      {(text.warning || owner.expiring || owner.notice) && (
        <div id="toast" className="show" role="status">
          {text.warning ||
            (owner.expiring ? "Session expires soon. Save your work." : owner.notice?.message)}
        </div>
      )}
    </>
  )
}
