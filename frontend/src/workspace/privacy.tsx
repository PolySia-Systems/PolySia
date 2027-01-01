import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { Eye, EyeOff, LockKeyhole } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { ChoiceMenu } from "@/components/controls"
import { Privacy } from "@/components/private"
import { useSession, lockThisTab } from "@/platform/preferences/session"

import { delays, type Options, useScreenOptions } from "@/platform/preferences/privacy"
import { Label } from "@/components/ui/label"

const Controls = createContext<{
  options: Options
  update: (next: Partial<Options>) => void
  lock: () => void
  saved: boolean
  expires?: number
} | null>(null)

export function OwnerScreen({ children }: { children: ReactNode }) {
  const { target, active, expires } = useSession()
  const { options, update, saved } = useScreenOptions(active, target)
  const [closing, close] = useState(false)
  const [soon, warn] = useState(false)
  const closingRef = useRef(false)
  const lock = useCallback(() => {
    if (!active || closingRef.current) return
    closingRef.current = true
    close(true)
    void lockThisTab()
  }, [active])
  useEffect(() => {
    if (!active || !expires) return
    const deadline = expires
    const interval = Number(options.idle) * 60000
    const warning = window.setTimeout(() => warn(true), Math.max(0, expires - Date.now() - 300000))
    let last = Date.now()
    let stamp = performance.now()
    let timer: number
    function check(event?: Event) {
      clearTimeout(timer)
      const now = Date.now()
      const mono = performance.now()
      const elapsed = Math.max(now - last, mono - stamp)
      if (now >= deadline || (interval && (now < last || elapsed >= interval))) {
        lock()
        return
      }
      if (event?.isTrusted && !document.hidden && event.type !== "visibilitychange") {
        stamp = mono
        last = now
      }
      if (interval)
        timer = window.setTimeout(check, Math.max(1, interval - Math.max(now - last, mono - stamp)))
    }
    const events = ["keydown", "pointerdown", "wheel", "pointermove", "visibilitychange"]
    for (const name of events)
      document.addEventListener(name, check, { capture: true, passive: true })
    window.addEventListener("pageshow", check)
    check()
    return () => {
      clearTimeout(timer)
      clearTimeout(warning)
      for (const name of events) document.removeEventListener(name, check, true)
      window.removeEventListener("pageshow", check)
    }
  }, [active, expires, lock, options.idle])
  if (closing) return <main role="status">Locking this tab…</main>
  return (
    <Controls value={{ options, update, lock, saved, expires }}>
      <Privacy value={options.masked}>
        {soon && (
          <p role="alert" className="text-center text-caption p-1 bg-warning/10">
            Owner access ends in under five minutes. Save your work. Orders and automations
            continue.
          </p>
        )}
        {children}
      </Privacy>
    </Controls>
  )
}

export function ScreenControls() {
  const screen = useContext(Controls)
  if (!screen) return null
  const { options, update, saved, lock, expires } = screen
  const Icon = options.masked ? Eye : EyeOff
  return (
    <section aria-label="Privacy and screen lock" className="grid gap-3">
      <div className="flex items-center gap-2 flex-wrap">
        <Button
          variant="outline"
          aria-pressed={options.masked}
          onClick={() => update({ masked: !options.masked })}
        >
          <Icon aria-hidden />
          {options.masked ? "Show private details" : "Hide private details"}
        </Button>
        <Button variant="outline" onClick={lock}>
          <LockKeyhole aria-hidden /> Lock now
        </Button>
      </div>
      <p className="text-muted-foreground text-caption">
        Hide linked balances, account addresses, orders, server IPs and private downloads. Public
        research remains visible.
      </p>
      <Label className="flex items-center gap-2">
        <Checkbox
          checked={options.onReturn}
          onCheckedChange={(v) => update({ onReturn: v === true })}
        />{" "}
        Hide after unlock
      </Label>
      <div className="flex flex-wrap items-center justify-between gap-2">
        Lock after inactivity
        <ChoiceMenu
          label="Lock after inactivity"
          value={options.idle}
          options={delays}
          onChange={(idle) => update({ idle })}
        />
      </div>
      <p className="text-caption text-muted-foreground">
        Locking closes this tab’s access and clears unsaved edits. Return with a new owner code.
        Orders and runs continue.
      </p>
      {expires && (
        <p className="text-caption">
          Session ends by {new Date(expires).toISOString().slice(11, 19)} UTC
        </p>
      )}
      {!saved && <p role="alert">This browser cannot retain these settings after you sign out.</p>}
    </section>
  )
}
