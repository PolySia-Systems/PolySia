import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "@/components/ui/collapsible"
import { Eye, EyeOff, LockKeyhole } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { ChoiceMenu } from "@/components/controls"
import { Privacy } from "@/components/private"
import { useSession, lockThisTab } from "@/platform/preferences/session"

import {
  delays,
  notices,
  type Topic,
  type Options,
  useScreenOptions,
} from "@/platform/preferences/privacy"
import { useProfile } from "@/platform/preferences/profile"
import { Label } from "@/components/ui/label"

const Controls = createContext<{
  owner: ReturnType<typeof useProfile>
  options: Options
  update: (next: Partial<Options>) => void
  post: (topic: Topic, message: string) => void
  lock: () => void
  saved: boolean
  expires?: number
} | null>(null)

export function OwnerScreen({ children }: { children: ReactNode }) {
  const { target, active, expires } = useSession()
  const owner = useProfile(target)
  const { options, update, saved } = useScreenOptions(active, target)
  const [closing, close] = useState(false)
  const [soon, warn] = useState(false)
  const [notice, show] = useState<{ topic: Topic; message: string }>()
  const post = useCallback((topic: Topic, message: string) => show({ topic, message }), [])
  useEffect(() => {
    if (!notice) return
    const handle = window.setTimeout(() => show(undefined), 7000)
    return () => window.clearTimeout(handle)
  }, [notice])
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
    <Controls value={{ owner, options, update, lock, saved, expires, post }}>
      <Privacy value={options.masked}>
        {notice && options[notice.topic] && (
          <p role="status" className="text-center text-caption p-1 bg-primary/10">
            {notice.message}
          </p>
        )}
        {soon && options.expiry && (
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

export function useOwnerProfile() {
  const controls = useContext(Controls)
  if (!controls) throw new Error("Missing owner screen")
  return controls.owner
}
export function ScreenControls({ section }: { section?: "notifications" | "privacy" } = {}) {
  const screen = useContext(Controls)
  if (!screen) return null
  const { options, update, saved, lock, expires } = screen
  if (section === "notifications")
    return <NotificationOptions options={options} update={update} expanded />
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
      {!section && <NotificationOptions options={options} update={update} />}
      {!saved && <p role="alert">This browser cannot retain these settings after you sign out.</p>}
    </section>
  )
}

export function useNotice() {
  return useContext(Controls)?.post
}

// Derive transitions from the same verified snapshot as the Action center.
// Never acknowledge, dismiss or suppress an order or access warning here.
export function useActivityNotices(accounts: string | undefined, service: string | undefined) {
  const post = useNotice()
  const previous = useRef<{ accounts?: string; service?: string }>({})
  useEffect(() => {
    const before = previous.current
    if (service !== undefined) {
      if (before.service !== undefined && before.service !== service)
        post?.("service", "System status changed. Review the latest checks in the Action center.")
      before.service = service
    }
    if (accounts !== undefined) {
      if (before.accounts !== undefined && before.accounts !== accounts)
        post?.("orders", "Account access changed. Check Accounts for current permissions.")
      before.accounts = accounts
    }
  }, [accounts, service, post])
}

export function ReadReminder() {
  const screen = useContext(Controls)
  return screen?.options.expiry ? (
    <p role="status" className="text-center text-caption p-1 bg-warning/10">
      A read window ends in under five minutes. Review access in Accounts.
    </p>
  ) : null
}

function NotificationOptions({
  expanded = false,
  options,
  update,
}: {
  expanded?: boolean
  options: Options
  update: (next: Partial<Options>) => void
}) {
  const [preview, setPreview] = useState(false)
  return (
    <Collapsible defaultOpen={expanded} className="border-t pt-3">
      <CollapsibleTrigger>In-app notifications</CollapsibleTrigger>
      <CollapsibleContent className="grid gap-3 pt-3">
        <p className="text-caption text-muted-foreground">
          This tab only. Order warnings, access problems and holds stay visible in the Action
          center.
        </p>
        {(Object.keys(notices) as Topic[]).map((topic) => (
          <Label key={topic} className="flex items-center justify-between gap-3 min-h-8">
            {notices[topic]}
            <Checkbox
              checked={options[topic]}
              onCheckedChange={(checked) => update({ [topic]: checked === true })}
              className="w-8 h-[18px] rounded-full p-0.5 justify-start data-checked:justify-end bg-muted-foreground data-checked:bg-primary after:block after:size-3 after:rounded-full after:bg-background [&>span]:hidden"
            />
          </Label>
        ))}
        <p className="text-caption text-muted-foreground">
          Get a reminder five minutes before your session or a verified read window ends.
        </p>
        <Button variant="outline" aria-expanded={preview} onClick={() => setPreview(!preview)}>
          Preview reminder
        </Button>
        {preview && (
          <p role="status" className="p-3 bg-warning/10 rounded-control">
            Preview · Access ends in five minutes. Your actual session is unchanged.
          </p>
        )}
      </CollapsibleContent>
    </Collapsible>
  )
}
