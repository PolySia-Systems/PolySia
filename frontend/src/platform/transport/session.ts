// The bearer belongs to this tab and installation. Never persist it in browser storage.
type Access = { installation: string; bearer: string; lifetime: number; version: string }
type Status = {
  target?: string
  active: boolean
  changed?: boolean
  uncertain?: boolean
  version?: string
  expires?: number
}
let status: Status = { active: false }
let access: Access | undefined
let deadline: ReturnType<typeof setTimeout>
let requests = new AbortController()
const listeners = new Set<() => void>()
const channel = new BroadcastChannel("polysia-owner")
channel.onmessage = ({ data }) => {
  if (access && data === access.installation) lock(access.installation)
}

export function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
export const snapshot = () => status
export const sessionSignal = () => requests.signal

function replace(next: Status, value?: Access) {
  const prior = requests
  requests = new AbortController()
  clearTimeout(deadline)
  access = value
  status = next
  prior.abort()
  for (const listener of listeners) listener()
}

export function lock(target: string, uncertain = false) {
  const changed = status.target !== undefined && status.target !== target
  replace({ target: status.target ?? target, active: false, changed, uncertain })
}

export function open(value: Access, started = Date.now()) {
  if (value.installation !== status.target || status.changed) throw new Error("Target changed")
  const expires = started + value.lifetime * 1000
  replace({ target: value.installation, active: true, version: value.version, expires }, value)
  deadline = setTimeout(() => lock(value.installation), Math.max(0, expires - Date.now()))
}

export function leave(uncertain: boolean) {
  if (!access) return
  const target = access.installation
  channel.postMessage(target)
  lock(target, uncertain)
}

export function authorize(request: Request) {
  if (!access) return
  if (new URL(request.url).origin !== window.origin) throw new Error("Unexpected destination")
  request.headers.set("Authorization", "Bearer " + access.bearer)
  request.headers.set("X-PolySia-Installation", access.installation)
}
