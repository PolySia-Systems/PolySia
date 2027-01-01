import { ApprovalReference, approvalReference } from "@/platform/preferences/approval-reference"
import { createRoot } from "react-dom/client"
import { QueryClientProvider } from "@tanstack/react-query"
import { useLayoutEffect, useRef, useState } from "react"
import { createOwnerClient, useSessionBoundary } from "@/platform/preferences/owner-access"
import { enter } from "@/platform/preferences/session"
import { usePreferences, useTabAppearance } from "@/platform/preferences/settings"
import { Brand } from "@/components/icons"
import { Button, Field, Feedback } from "@/components/controls"
import { Workspace } from "./workspace"
import "./bindings.css"

function SignIn({
  target,
  changed,
  uncertain,
}: {
  target: string
  changed?: boolean
  uncertain?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const [busy, wait] = useState(false),
    [issue, warn] = useState("")
  useLayoutEffect(() => {
    const d = ref.current!
    d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog id="curtain" ref={ref} aria-labelledby="gateTitle" onCancel={(e) => e.preventDefault()}>
      <form
        className="gateInner"
        onSubmit={async (e) => {
          e.preventDefault()
          if (busy || changed) return
          const code = String(new FormData(e.currentTarget).get("code"))
          e.currentTarget.reset()
          wait(true)
          warn("")
          try {
            await enter(target, code)
          } catch {
            warn(
              "Could not verify access. Check the installation and request a new code in the launcher."
            )
          } finally {
            wait(false)
          }
        }}
      >
        <div className="brand gateBrand">
          <Brand />
        </div>
        <h2 id="gateTitle">Sign in to PolySia</h2>
        {changed ? (
          <p role="alert">
            Installation changed. Disconnect and reopen the correct workspace in the private
            launcher.
          </p>
        ) : (
          <>
            <p>
              Match installation <b>{target.slice(-8)}</b> with the private launcher. Disconnect if
              it differs.
            </p>
            {uncertain && (
              <p role="alert">Sign-out unconfirmed. Review active sessions after signing in.</p>
            )}
            <Field
              name="code"
              label="Two-minute owner code"
              type="password"
              maxLength={16}
              pattern="[0-9a-f]{16}"
              required
            />
            <Feedback error={issue ? new Error(issue) : null} />
            <Button className="btn primary" type="submit" disabled={busy}>
              {busy ? "Verifying…" : "Sign in"}
            </Button>
            <small>Never enter a wallet key or recovery phrase here.</small>
          </>
        )}
      </form>
    </dialog>
  )
}

function Load({ target, active }: { target?: string; active: boolean }) {
  const preferences = usePreferences(),
    theme = useTabAppearance(preferences.data)
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme.shown
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", theme.shown === "dark" ? "#0e1117" : "#ffffff")
  }, [theme.shown])
  if (!preferences.data && !preferences.recovery)
    return (
      <div id="boot">
        <Feedback
          busy={preferences.isPending}
          error={preferences.error}
          retry={() => void preferences.refetch()}
        />
      </div>
    )
  return <Workspace preferences={preferences} theme={theme} target={target} active={active} />
}
function Entry() {
  const session = useSessionBoundary()
  if (session.target && !session.active)
    return (
      <SignIn target={session.target} changed={session.changed} uncertain={session.uncertain} />
    )
  return <Load active={session.active} target={session.target} />
}
const query = createOwnerClient()
createRoot(document.body).render(
  <QueryClientProvider client={query}>
    <ApprovalReference value={approvalReference}>
      <Entry />
    </ApprovalReference>
  </QueryClientProvider>
)
