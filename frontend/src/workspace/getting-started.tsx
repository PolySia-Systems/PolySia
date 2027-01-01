import { useContext, useState } from "react"
import { ListChecks } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import { useSession } from "@/platform/preferences/session"
import { ActionCenter } from "./shell"

const steps = {
  identity: "Verify the workspace",
  profile: "Personalize your profile",
  account: "Connect an account",
  orders: "Open the order overview",
} as const

export function GettingStarted() {
  const { setPanel } = useContext(ActionCenter)
  const session = useSession()
  if (!session.active) return null
  return (
    <Button variant="outline" onClick={() => setPanel("Getting started")}>
      <ListChecks aria-hidden />
      Getting started
    </Button>
  )
}

// Personal checklist only. Acknowledging a step never grants access or decides readiness.
export function useGuide(personalized: boolean, masked: boolean) {
  const { connected, openedOrders } = useContext(ActionCenter)
  const [verified, mark] = useState(false)
  const reviewed = new Set<string>()
  if (verified) reviewed.add(steps.identity)
  if (personalized && !masked) reviewed.add(steps.profile)
  if (connected && !masked) reviewed.add(steps.account)
  if (openedOrders && !masked) reviewed.add(steps.orders)
  return { reviewed, mark }
}

export function GuideSteps({
  progress: { reviewed, mark },
  connect,
}: {
  progress: ReturnType<typeof useGuide>
  connect?: () => void
}) {
  const { setPanel } = useContext(ActionCenter)
  const session = useSession()
  const guide = [
    {
      title: steps.identity,
      description: "Compare this installation ID ending with your launcher before connecting.",
      action: <code className="font-semibold">{session.target?.slice(-8) ?? "Unavailable"}</code>,
    },
    {
      title: steps.profile,
      description: "Choose your name, portrait and workspace label for this tab.",
      action: (
        <Button variant="outline" onClick={() => setPanel("Profile and settings")}>
          Edit profile
        </Button>
      ),
    },
    {
      title: steps.account,
      description: "Start with read-only access. Enter keys only in the trusted launcher.",
      action: connect ? (
        <Button
          variant="outline"
          onClick={() => {
            setPanel(undefined)
            connect()
          }}
        >
          Open account setup
        </Button>
      ) : (
        <span>Account setup unavailable</span>
      ),
    },
    {
      title: steps.orders,
      description: "Check holds and review orders that may still fill in Account overview.",
      action: (
        <Button variant="outline" onClick={() => setPanel("Action center")}>
          Open action center
        </Button>
      ),
    },
  ]
  return (
    <div className="grid gap-3">
      <p className="text-sm text-muted-foreground">
        Confirm the installation ID yourself. The remaining steps reflect activity in this tab while
        details are visible. This checklist grants no trading access.
      </p>
      <div className="flex items-center justify-between gap-2 text-sm">
        <span role="status">
          {reviewed.size} of {guide.length} reviewed
        </span>
        <span className="guideProgress flex flex-1 max-w-[145px] gap-1" aria-hidden>
          {guide.map(({ title }) => (
            <i
              key={title}
              className={
                "h-[5px] flex-1 rounded-sm " + (reviewed.has(title) ? "bg-gain" : "bg-divider")
              }
            />
          ))}
        </span>
      </div>
      <ol className="guideList grid divide-y">
        {guide.map(({ title, description, action }) => (
          <li key={title} className="guideItem grid grid-cols-[auto_1fr] gap-x-2.5 gap-y-1 py-3">
            <Label className="col-span-full min-h-target gap-2.5">
              <Checkbox
                checked={reviewed.has(title)}
                disabled={title !== steps.identity || !session.target}
                onCheckedChange={(v) => mark(v === true)}
              />
              {title}
            </Label>
            <p className="col-start-2 text-sm text-muted-foreground">{description}</p>
            <div className="col-start-2 mt-1">{action}</div>
          </li>
        ))}
      </ol>
    </div>
  )
}
