import {
  useId,
  useState,
  useLayoutEffect,
  useRef,
  type ReactNode,
  type ComponentProps,
} from "react"
import { Icon, type SymbolName } from "./icons"
export function Button({
  icon,
  children,
  className = "btn",
  ...props
}: ComponentProps<"button"> & { icon?: SymbolName }) {
  return (
    <button type="button" className={className} {...props}>
      {icon && <Icon name={icon} size={16} />}
      {children}
    </button>
  )
}
export function Hit({
  icon,
  label,
  className = "",
  ...props
}: Omit<ComponentProps<"button">, "children"> & { icon: SymbolName; label: string }) {
  return (
    <button
      type="button"
      className={"hit " + className}
      aria-label={label}
      title={label}
      {...props}
    >
      <Icon name={icon} />
    </button>
  )
}
export function Address({
  value,
  label,
  deadline,
}: {
  value: string
  label: string
  deadline?: number
}) {
  const [message, tell] = useState("")
  return (
    <div className="wflex">
      <code>{value}</code>
      <Hit
        label={"Copy " + label}
        icon={message === "Copied." ? "check" : "copy"}
        onClick={async () => {
          if (deadline !== undefined && performance.now() >= deadline) {
            tell("Observation expired. Reconnect privately.")
            return
          }
          try {
            await navigator.clipboard.writeText(value)
            tell("Copied.")
          } catch {
            tell("Copy unavailable. Select the address manually.")
          }
        }}
      />
      {message && <span role="status">{message}</span>}
    </div>
  )
}
export function Modal({
  title,
  children,
  close,
  actions,
  wide = false,
}: {
  title: string
  children: ReactNode
  close: () => void
  actions?: ReactNode
  wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault()
        close()
      }}
      className={wide ? "reviewSheet" : ""}
    >
      <div className="dlghead">
        <h2 id={id}>{title}</h2>
        <Hit icon="x" label="Close" onClick={close} />
      </div>
      <div className="body">{children}</div>
      {actions && <div className="actions">{actions}</div>}
    </dialog>
  )
}
export function Feedback({
  error,
  busy,
  retry,
  children,
}: {
  error?: unknown
  busy?: boolean
  retry?: () => void
  children?: ReactNode
}) {
  if (error)
    return (
      <div role="alert" className="notice">
        {error instanceof Error ? error.message : "Unable to verify this information."}{" "}
        {retry && (
          <Button onClick={retry} icon="refresh-cw">
            Retry
          </Button>
        )}
      </div>
    )
  if (busy)
    return (
      <p role="status" className="notice">
        Checking…
      </p>
    )
  return children ? (
    <p className="notice" role="status">
      {children}
    </p>
  ) : null
}
export function Title({ children, tools }: { children: ReactNode; tools?: ReactNode }) {
  return (
    <div className="wtop">
      <div className="wflex">
        <h1>{children}</h1>
      </div>
      <div className="wflex">{tools}</div>
    </div>
  )
}
export function Panel({
  title,
  children,
  tools,
}: {
  title: string
  children: ReactNode
  tools?: ReactNode
}) {
  return (
    <section className="wpanel">
      <div className="wcaption">
        <h3>{title}</h3>
        {tools}
      </div>
      {children}
    </section>
  )
}
export function Field({
  label,
  unit,
  ...props
}: { label: string; unit?: string } & ComponentProps<"input">) {
  const name = useId()
  return (
    <label className="wstack">
      {label}
      <span className="wfield">
        <input name={name} autoComplete="off" {...props} />
        {unit && <small>{unit}</small>}
      </span>
    </label>
  )
}
export function Pair({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="wpair">
      <span>{label}</span>
      <b>{children}</b>
    </div>
  )
}
