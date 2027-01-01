// Shared session entry. Only the originating Discovery view can resolve the evidence.
export type SavedComparison = {
  key: string
  title: string
  detail: string
  url: string
  restore: () => void
}
