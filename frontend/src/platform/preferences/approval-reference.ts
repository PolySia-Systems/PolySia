export { ApprovalReference } from "../workspace/use-directory"

// Only a random client correlation ID can survive a reload. Never retain the
// subject, order, review proof or any server response in browser storage.
const listeners = new Set<() => void>()

function notify() {
  for (const listener of listeners) listener()
}

export const approvalReference = {
  subscribe(listener: () => void) {
    listeners.add(listener)
    window.addEventListener("storage", listener)
    return () => {
      listeners.delete(listener)
      window.removeEventListener("storage", listener)
    }
  },
  current(key: string) {
    try {
      return localStorage.getItem(key) ?? ""
    } catch {
      return null
    }
  },
  begin(key: string, id: string) {
    if (this.current(key) !== "") return false
    try {
      localStorage.setItem(key, id)
      notify()
      return this.current(key) === id
    } catch {
      return false
    }
  },
  resolve(key: string, id: string) {
    try {
      if (this.current(key) === id) localStorage.removeItem(key)
    } catch {
      // Keep the hold if local storage cannot be updated.
    }
    notify()
  },
}
