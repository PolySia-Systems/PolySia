import { useLayoutEffect, useRef, useState } from "react"
import { fields, type FieldId, type Reading } from "@/domain/study"
import { canScale } from "@/domain/amounts"
import { formatDecimal } from "./decimal"
import { directional, trendPosition } from "./reading"

type Subject = { address: string; name?: string | null }
type Focus = {
  x: number
  y: number
  trader: string
  address: string
  label: string
  value: string
  scope: string
}

function point(series: NonNullable<Reading["series"]>, i: number, daily: boolean) {
  return daily ? (i + 0.5) / series.length : trendPosition(series, i)
}

// The stretched row button covers the reading itself. Never select through
// the first cell, because a pinned identity may cover another column.
export function readingAt(host: HTMLElement, x: number, y: number) {
  for (const el of document.elementsFromPoint(x, y)) {
    if (el instanceof HTMLTableCellElement) break
    if (el instanceof HTMLElement && el.hasAttribute("data-reading") && host.contains(el)) return el
  }
}

// A read-only cursor sits outside the table. The row still owns activation
// and verifies the snapshot captured at pointer-down.
export function ReadingCursor<T extends Subject>({
  table,
  rows,
  read,
  shortAddress,
}: {
  table: HTMLTableElement
  rows: T[]
  shortAddress: (address: string) => string
  read: (row: T, id: FieldId) => Reading
}) {
  const [focus, show] = useState<Focus>()
  const popup = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const subjects = new Map(rows.map((row) => [row.address, row]))
    let current: HTMLElement | undefined
    let index = -1
    let guides: HTMLElement[] = []
    function clear() {
      for (const guide of guides) guide.hidden = true
      guides = []
      current = undefined
      index = -1
      show(undefined)
    }
    function subject(cell: HTMLElement) {
      return subjects.get(cell.closest("tr")?.dataset.wallet ?? "")
    }
    function inspect(cell: HTMLElement, pointer?: number, step = 0) {
      const row = subject(cell)
      const id = cell.dataset.reading as FieldId
      if (!row || !Object.hasOwn(fields, id)) return clear()
      const reading = read(row, id)
      const plot = cell.querySelector<HTMLElement>("[data-plot]")
      const box = (plot ?? cell).getBoundingClientRect()
      const series = plot ? reading.series : undefined
      const daily = id === "daily_copy"
      let i = -1
      let x = box.left + box.width / 2
      if (series?.length) {
        if (pointer === undefined) {
          i =
            cell === current
              ? Math.max(0, Math.min(series.length - 1, index + step))
              : step < 0
                ? series.length - 1
                : 0
        } else {
          const fraction = (pointer - box.left) / box.width
          let best = Infinity
          for (let k = 0; k < series.length; k++) {
            const distance = Math.abs((point(series, k, daily) ?? Infinity) - fraction)
            if (distance < best) {
              best = distance
              i = k
            }
          }
        }
        if (i < 0) return clear()
        x = box.left + box.width * (point(series, i, daily) ?? 0.5)
      }
      if (current === cell && i === index) return
      clear()
      current = cell
      index = i
      const sample = series?.[i]
      const raw = sample?.[1] ?? reading.value
      const numeric = raw?.replace(/^\+/, "")
      const signed = raw?.startsWith("+") || (directional(id) && !!numeric && /[1-9]/.test(numeric))
      const amount = numeric && canScale(numeric) ? formatDecimal(numeric, signed) : raw
      const unit = sample ? (daily ? "USD" : "USDC") : reading.unit
      show({
        x,
        y: box.top,
        trader: row.name?.trim() && row.name !== row.address ? row.name : "",
        address: shortAddress(row.address),
        label: fields[id][0],
        value: amount && amount !== "Missing" ? amount + (unit ? " " + unit : "") : "Unavailable",
        scope: sample
          ? sample[0] + (daily ? " · UTC · simulated" : " · cumulative")
          : fields[id][2],
      })
      if (!sample) return
      // Align by verified observation time, never by ordinal or array length.
      for (const peer of table.querySelectorAll<HTMLElement>("[data-reading=" + id + "]")) {
        const guide = peer.querySelector<HTMLElement>("[data-guide]")
        const other = subject(peer)
        if (!guide || !other) continue
        const data = read(other, id).series
        const at = data?.findIndex(([time]) => time === sample[0]) ?? -1
        if (!data || at < 0) continue
        const pos = point(data, at, daily)
        if (pos === undefined) continue
        guide.style.left = pos * 100 + "%"
        guide.hidden = false
        guides.push(guide)
      }
    }
    function move(event: PointerEvent) {
      if (event.pointerType !== "mouse" || event.buttons) return
      const cell = readingAt(table, event.clientX, event.clientY)
      if (cell) return inspect(cell, event.clientX)
      clear()
    }
    function key(event: KeyboardEvent) {
      if (event.key === "Escape") return clear()
      if (
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.defaultPrevented ||
        !(event.target instanceof HTMLElement) ||
        !table.contains(event.target) ||
        !event.target.id.startsWith("inspect-")
      )
        return
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
      const row = event.target.closest("tr")
      const plot =
        row?.querySelector<HTMLElement>("[data-reading=daily_copy] [data-plot]") ??
        row?.querySelector<HTMLElement>("[data-plot]")
      const cell = plot?.closest<HTMLElement>("[data-reading]")
      if (!cell) return
      event.preventDefault()
      inspect(cell, undefined, event.key === "ArrowLeft" ? -1 : 1)
    }
    window.addEventListener("blur", clear)
    table.addEventListener("pointermove", move)
    table.addEventListener("pointerleave", clear)
    table.addEventListener("pointerdown", clear)
    window.addEventListener("keydown", key)
    table.addEventListener("focusout", clear)
    window.addEventListener("scroll", clear, true)
    window.addEventListener("resize", clear)
    return () => {
      clear()
      window.removeEventListener("blur", clear)
      table.removeEventListener("pointermove", move)
      table.removeEventListener("pointerleave", clear)
      table.removeEventListener("pointerdown", clear)
      window.removeEventListener("keydown", key)
      table.removeEventListener("focusout", clear)
      window.removeEventListener("scroll", clear, true)
      window.removeEventListener("resize", clear)
    }
  }, [table, rows, read, shortAddress])
  useLayoutEffect(() => {
    const el = popup.current
    if (!el || !focus) return
    const { width, height } = el.getBoundingClientRect()
    el.style.left = Math.max(8, Math.min(innerWidth - width - 8, focus.x - width / 2)) + "px"
    const top = focus.y > height + 14 ? focus.y - height - 9 : focus.y + 46
    el.style.top = Math.max(6, Math.min(top, innerHeight - height - 6)) + "px"
  }, [focus])
  return (
    <div role="status" aria-atomic="true">
      {focus && (
        <div
          ref={popup}
          className="fixed z-40 w-max max-w-[min(16rem,94vw)] pointer-events-none rounded-lg border bg-surface px-3 py-2 shadow-lg text-xs"
        >
          <p className="flex items-baseline gap-2 text-muted-foreground">
            {focus.trader && (
              <bdi className="min-w-0 truncate font-medium text-foreground">{focus.trader}</bdi>
            )}
            <bdi className="shrink-0 max-w-full wrap-anywhere tabular-nums">{focus.address}</bdi>
          </p>
          <p className="mt-1 text-muted-foreground">{focus.label}</p>
          <p className="tabular-nums text-base font-semibold leading-7 wrap-anywhere">
            {focus.value}
          </p>
          <p className="text-muted-foreground">{focus.scope}</p>
        </div>
      )}
    </div>
  )
}
