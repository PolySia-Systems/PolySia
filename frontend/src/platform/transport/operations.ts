export function operationIndex<T extends { method: string; path: string }>(
  operations: Record<string, T>
) {
  const routes = new Map<string, T & { id: string }>()
  for (const [id, op] of Object.entries(operations)) {
    const key = op.method + " " + op.path
    if (routes.has(key)) throw new Error("Duplicate operation " + key)
    routes.set(key, { ...op, id })
  }
  return (method: string, path: string) => routes.get(method + " " + path)
}
