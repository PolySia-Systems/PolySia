import { useState } from "react"
import { Panel, Button, Field, Feedback, Modal } from "@/components/controls"
import { fields, thumbnail, usePublicText } from "@/platform/preferences/profile"
import { delays, notices, type Options } from "@/platform/preferences/privacy"
import { useSessionReview, type useOwnerAccess } from "@/platform/preferences/owner-access"
type Owner = ReturnType<typeof useOwnerAccess>
export function Profile({ owner }: { owner: Owner }) {
  const { draft, setDraft, save, dirty } = owner.owner
  const text = usePublicText()
  const [notice, tell] = useState("")
  return (
    <>
      <Panel title="Profile in this tab">
        <div className="dataGrid">
          {(Object.keys(fields) as Array<keyof typeof fields>).map((k) => (
            <Field
              key={k}
              label={fields[k][0]}
              value={draft[k]}
              placeholder={fields[k][2]}
              maxLength={fields[k][1]}
              {...text.field((value) => setDraft({ ...draft, [k]: value }))}
            />
          ))}
        </div>
        <div className="wflex">
          <label>
            Photo · up to 2 MB{" "}
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={async (e) => {
                const file = e.target.files?.[0]
                if (!file) return
                try {
                  const photo = await thumbnail(file)
                  setDraft((previous) => ({ ...previous, photo }))
                  tell("")
                } catch {
                  tell("Choose a PNG, JPEG or WebP under 2 MB.")
                }
              }}
            />
          </label>
          <Button disabled={!draft.photo} onClick={() => setDraft({ ...draft, photo: "" })}>
            Remove photo
          </Button>
          <Button
            className="btn primary"
            disabled={!dirty || !!text.warning}
            onClick={() => tell(save(draft) || "Profile saved in this tab.")}
          >
            Save profile
          </Button>
        </div>
        <Feedback>{text.warning || notice}</Feedback>
      </Panel>
      <Panel title="Screen and notifications">
        <label>
          Lock after inactivity{" "}
          <select
            className="wselect"
            value={owner.options.idle}
            onChange={(e) => owner.update({ idle: e.target.value as Options["idle"] })}
          >
            {Object.entries(delays).map(([v, t]) => (
              <option key={v} value={v}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <label className="tick">
          <input
            type="checkbox"
            checked={owner.options.onReturn}
            onChange={(e) => owner.update({ onReturn: e.target.checked })}
          />
          Hide account details on return
        </label>
        {(Object.keys(notices) as Array<keyof typeof notices>).map((k) => (
          <label key={k} className="tick">
            <input
              type="checkbox"
              checked={owner.options[k]}
              onChange={(e) => owner.update({ [k]: e.target.checked })}
            />
            {notices[k]}
          </label>
        ))}
        {!owner.saved && <p role="alert">Browser preferences could not be stored.</p>}
      </Panel>
    </>
  )
}
export function Sessions({ owner }: { owner: Owner }) {
  const sessions = useSessionReview(owner.post)
  return (
    <Panel
      title="Active sessions"
      tools={<Button onClick={() => void sessions.refresh()}>Refresh sessions</Button>}
    >
      {sessions.items?.map((s) => (
        <div className="wrow" key={s.reference}>
          <b>
            {s.current ? "This tab" : "Session"} · {s.reference.slice(-6)}
          </b>
          <Button onClick={() => sessions.review(s)}>End session</Button>
        </div>
      ))}
      {!sessions.items && <p>Session list unavailable. Refresh before choosing a session.</p>}
      <Feedback busy={sessions.busy}>{sessions.message}</Feedback>
      <div className="wflex">
        <Button onClick={owner.lock}>Lock this tab</Button>
        <Button disabled={!sessions.items?.some((s) => !s.current)} onClick={sessions.reviewOthers}>
          End other sessions
        </Button>
        <Button onClick={() => sessions.review("all")}>Sign out everywhere</Button>
      </div>
      {sessions.target && (
        <Modal
          title="End access?"
          close={() => sessions.review()}
          actions={
            <Button disabled={sessions.busy} onClick={() => void sessions.end()}>
              Confirm sign-out
            </Button>
          }
        >
          <p>
            {sessions.target === "all"
              ? "Every session"
              : typeof sessions.target === "object" && "others" in sessions.target
                ? "Other reviewed sessions"
                : typeof sessions.target === "object"
                  ? "Session " + sessions.target.reference.slice(-6)
                  : "Session"}{" "}
            will lose access. Account mandates and outstanding orders are unaffected.
          </p>
        </Modal>
      )}
    </Panel>
  )
}
