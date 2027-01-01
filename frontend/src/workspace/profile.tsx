import { profilePortraits } from "@/components/portraits"
import { useRef, useState } from "react"
import { Panel, Button, Field, Feedback, Modal } from "@/components/controls"
import { fields, thumbnail, usePublicText } from "@/platform/preferences/profile"
import { delays, notices, type Options } from "@/platform/preferences/privacy"
import { useSessionReview, type useOwnerAccess } from "@/platform/preferences/owner-access"
type Owner = ReturnType<typeof useOwnerAccess>
export function Profile({ owner }: { owner: Owner }) {
  const { draft, setDraft, save, dirty } = owner.owner
  const text = usePublicText()
  const [notice, tell] = useState("")
  const request = useRef(0)
  const [loading, pending] = useState(false)
  const [reset, confirm] = useState(false)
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
        <div className="wflex" role="group" aria-label="Profile picture">
          <img
            width="44"
            height="44"
            className="avatar"
            alt="Profile preview"
            src={draft.photo || profilePortraits[draft.emblem ?? 0]}
          />
          {profilePortraits.map((image, index) => (
            <Button
              key={index}
              aria-label={index === 0 ? "Default portrait" : "Portrait " + index}
              aria-pressed={!draft.photo && (draft.emblem ?? 0) === index}
              disabled={loading}
              onClick={() => {
                setDraft({ ...draft, emblem: index, photo: "" })
                tell("")
              }}
            >
              <img width="24" height="24" alt="" className="avatar" src={image} />
            </Button>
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
                e.currentTarget.value = ""
                const read = ++request.current
                pending(true)
                try {
                  const photo = await thumbnail(file)
                  if (request.current !== read) return
                  setDraft((previous) => ({ ...previous, photo }))
                  tell("")
                } catch {
                  if (request.current === read) tell("Choose a PNG, JPEG or WebP under 2 MB.")
                } finally {
                  if (request.current === read) pending(false)
                }
              }}
            />
          </label>
          <Button disabled={loading} onClick={() => confirm(true)}>
            Reset profile
          </Button>
          <Button
            disabled={loading || !draft.photo}
            onClick={() => setDraft({ ...draft, photo: "" })}
          >
            Remove photo
          </Button>
          <Button
            className="btn primary"
            disabled={loading || !dirty || !!text.warning}
            onClick={() => tell(save(draft) || "Profile saved in this tab.")}
          >
            Save profile
          </Button>
        </div>
        <Feedback busy={loading}>{text.warning || notice}</Feedback>
        {reset && (
          <Modal
            title="Reset this profile?"
            close={() => confirm(false)}
            actions={
              <Button
                onClick={() => {
                  owner.owner.resetDraft()
                  text.clear()
                  tell("Review the default profile and save to keep it.")
                  confirm(false)
                }}
              >
                Use default profile
              </Button>
            }
          >
            This replaces the unsaved name and photo in this tab. The saved profile stays unchanged
            until you save.
          </Modal>
        )}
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
        <Button
          disabled={!owner.options.events}
          onClick={() =>
            owner.post("events", "Notification preview in this tab. No message was sent.")
          }
        >
          Preview notification
        </Button>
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
