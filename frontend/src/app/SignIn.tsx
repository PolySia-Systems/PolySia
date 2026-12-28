import { useState } from "react"
import { enter, useSession } from "@/platform/preferences/session"
import { Button } from "@/components/ui/button"
import { InputField } from "@/components/ui/field"

export function SignIn({ target }: { target: string }) {
  const { changed, uncertain } = useSession()
  const [failed, setFailed] = useState(false)
  const [pending, setPending] = useState(false)
  return (
    <main className="mx-auto max-w-md px-6 py-16 grid gap-5">
      <h1 className="text-2xl font-semibold">Sign in to PolySia</h1>
      <p>
        Workspace <bdi className="font-mono">{target.slice(-8)}</bdi>
      </p>
      {changed ? (
        <p role="alert">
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
            Match the workspace number in your private connection window. The owner code expires in
            two minutes.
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
            <p role="alert">
              Sign-in failed. Reopen the private connection for a new code and check the number.
            </p>
          )}
          <Button type="submit" disabled={pending}>
            {pending ? "Checking…" : "Sign in"}
          </Button>
        </form>
      )}
      {uncertain && (
        <p role="alert">
          Sign-out could not be confirmed. Revoke sessions from the installation console.
        </p>
      )}
      <p className="text-sm text-muted-foreground">
        Workspace access is separate from Polymarket. Signing out leaves server work and existing
        orders unchanged.
      </p>
    </main>
  )
}
