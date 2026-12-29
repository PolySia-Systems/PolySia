import { useState } from "react"
import { SignalMark } from "@/workspace/navigation"
import { enter, useSession } from "@/platform/preferences/session"
import { Button } from "@/components/ui/button"
import { InputField } from "@/components/ui/field"

export function SignIn({ target }: { target: string }) {
  const { changed, uncertain } = useSession()
  const [failed, setFailed] = useState(false)
  const [pending, setPending] = useState(false)
  return (
    <main className="mx-auto grid max-w-md gap-5 px-5 py-[clamp(2rem,14svh,9rem)] wrap-anywhere">
      <header className="grid gap-3 border-b pb-4">
        <h1 className="flex items-center gap-2 text-page-heading">
          <SignalMark />
          Sign in to PolySia
        </h1>
        <p className="flex flex-wrap items-center gap-2 text-caption text-muted-foreground">
          Workspace{" "}
          <bdi className="rounded-md bg-control px-2 py-1 font-mono text-foreground select-all">
            {target.slice(-8)}
          </bdi>
        </p>
      </header>
      {changed ? (
        <p role="alert" className="text-warning">
          The installation changed. Close this tab and reopen the original workspace from its
          shortcut.
        </p>
      ) : (
        <form
          className="grid gap-4"
          onSubmit={async (event) => {
            event.preventDefault()
            if (pending) return
            const input = event.currentTarget.elements.namedItem("code") as HTMLInputElement
            const code = input.value.trim().toLowerCase()
            input.value = ""
            setPending(true)
            setFailed(false)
            try {
              await enter(target, code)
            } catch {
              setFailed(true)
            } finally {
              setPending(false)
            }
          }}
        >
          <p>
            Compare the last eight characters with your private connection window. Stop if they
            differ. The owner code expires in two minutes.
          </p>
          <InputField
            label="One-time owner code"
            required
            type="password"
            autoComplete="off"
            name="code"
            maxLength={16}
            spellCheck={false}
          />
          {failed && (
            <p role="alert" className="text-warning">
              Sign-in failed. Choose New sign-in in the private window for a fresh code. Check the
              workspace again before retrying.
            </p>
          )}
          <Button type="submit" disabled={pending}>
            {pending ? "Checking…" : "Sign in"}
          </Button>
        </form>
      )}
      {uncertain && (
        <p role="alert" className="text-warning">
          Sign-out could not be confirmed. Revoke sessions from the installation console.
        </p>
      )}
      <p className="border-t pt-4 text-caption text-muted-foreground">
        Workspace access is separate from Polymarket. Signing out leaves server work and existing
        orders unchanged.
      </p>
    </main>
  )
}
