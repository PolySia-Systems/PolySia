import { useState, useRef, useId } from "react"
import { Camera, Check, ShieldCheck, Undo2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { InputField } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  fields,
  portraits,
  profileTitle,
  thumbnail,
  type Profile,
  type useProfile,
  usePublicText,
} from "@/platform/preferences/profile"
import alpine from "./summit.svg"
import lagoon from "./lagoon.svg"
import dusk from "./dusk.svg"
import orchard from "./orchard.svg"

const images = [alpine, lagoon, dusk, orchard]
export function Portrait({ profile: p, large = false }: { profile: Profile; large?: boolean }) {
  const src = p.photo || images[p.portrait]
  return (
    <span
      aria-hidden
      className={
        "inline-grid place-items-center shrink-0 rounded-full overflow-hidden bg-picked text-primary font-semibold " +
        (large ? "size-[72px] text-xl" : "portrait size-[28px] text-[12px]")
      }
    >
      {src ? (
        <img src={src} className="size-full object-cover" alt="" />
      ) : (
        profileTitle(p)
          .split(/\s+/)
          .slice(0, 2)
          .map((x) => Array.from(x)[0])
          .join("")
          .toUpperCase()
      )}
    </span>
  )
}

export function ProfileEditor({ owner }: { owner: ReturnType<typeof useProfile> }) {
  const prefix = useId()
  const { draft, setDraft, dirty } = owner
  const safe = usePublicText()
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [saved, confirm] = useState(false)
  const issue =
    draft.handle && !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(draft.handle)
      ? "Use letters, numbers, underscores, dots or hyphens. Start with a letter, number or underscore."
      : ""
  function edit(change: Partial<Profile>) {
    setError("")
    confirm(false)
    setDraft((current) => ({ ...current, ...change }))
  }
  function field(key: keyof typeof fields) {
    const [label, maxLength, placeholder] = fields[key]
    return (
      <InputField
        label={label}
        id={prefix + "-profile-" + key}
        autoComplete="off"
        maxLength={maxLength}
        value={draft[key]}
        placeholder={placeholder}
        issue={key === "handle" ? issue : undefined}
        {...safe.field((value) => edit({ [key]: value }))}
      />
    )
  }
  return (
    <form
      className="profileEditor @container grid min-w-0 grid-cols-1 gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (!dirty || busy || issue) return
        const message = owner.save(draft)
        setError(message)
        confirm(!message)
      }}
    >
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h3>Personal profile</h3>
        <span role="status" className="text-caption text-muted-foreground">
          {busy
            ? "Reading photo…"
            : dirty
              ? "Unsaved edits"
              : saved
                ? "Saved in this tab"
                : "This tab only"}
        </span>
      </div>
      <div className="photoEditor flex flex-wrap items-center gap-3">
        <Portrait profile={draft} large />
        <div className="grid gap-1 min-w-0">
          <strong className="wrap-anywhere">{profileTitle(draft)}</strong>
          {draft.handle && (
            <span className="wrap-anywhere text-muted-foreground">@{draft.handle}</span>
          )}
          <Input
            className="hidden"
            id={prefix + "-profile-photo"}
            aria-label="Profile photo"
            ref={input}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={async (event) => {
              const file = event.target.files?.[0]
              event.target.value = ""
              if (!file || busy) return
              setBusy(true)
              try {
                const photo = await thumbnail(file)
                if (input.current) edit({ photo })
              } catch {
                setError("Choose a readable PNG, JPG or WebP up to 2 MB.")
              } finally {
                setBusy(false)
              }
            }}
          />
          <Button
            type="button"
            disabled={busy}
            variant="outline"
            onClick={() => input.current?.click()}
          >
            <Camera aria-hidden />
            Upload photo
          </Button>
        </div>
      </div>
      <p className="text-caption text-muted-foreground">
        PNG, JPG or WebP up to 2 MB. Stays in this tab.
      </p>
      <div className="flex gap-1 flex-wrap" role="group" aria-label="Avatar style">
        {portraits.map((name, i) => (
          <Button
            type="button"
            key={name}
            title={name}
            size="icon"
            aria-label={name}
            variant="ghost"
            disabled={busy}
            aria-pressed={!draft.photo && draft.portrait === i}
            className="aria-pressed:ring-2 aria-pressed:ring-primary"
            onClick={() => edit({ portrait: i, photo: "" })}
          >
            <Portrait profile={{ ...draft, portrait: i, photo: "" }} />
          </Button>
        ))}
      </div>
      <div className="profilePair grid gap-3 @min-[20rem]:grid-cols-2">
        {field("first")}
        {field("last")}
        {field("display")}
        {field("handle")}
      </div>
      <p className="text-caption text-muted-foreground">
        Your handle is local. It does not change sign-in or your Polymarket identity.
      </p>
      <h3 className="border-t pt-3">Workspace</h3>
      <div className="profilePair grid gap-3 @min-[20rem]:grid-cols-2">
        {field("space")}
        {field("server")}
      </div>
      {safe.warning && <p role="alert">{safe.warning}</p>}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={!dirty || busy || !!issue}>
          <Check aria-hidden />
          Save changes
        </Button>
        <Button
          type="button"
          variant="ghost"
          disabled={!dirty || busy}
          onClick={() => edit(owner.profile)}
        >
          <Undo2 aria-hidden />
          Discard changes
        </Button>
      </div>
      <aside className="flex gap-2 rounded-control border bg-surface p-3 text-caption">
        <ShieldCheck className="shrink-0 size-5 text-primary" aria-hidden />
        <p>Separate from trading accounts. Manage wallet names and permissions in Accounts.</p>
      </aside>
    </form>
  )
}
