// Self-contained so Vite can run this same resolver before the first stylesheet.
export function applyAppearance(mode?: string, remember = false) {
  const boot = mode === undefined
  const key = "polysia.appearance"
  const root = document.documentElement
  try {
    if (mode === undefined) mode = sessionStorage.getItem(key) ?? undefined
    else if (remember && mode === "workspace") sessionStorage.removeItem(key)
    else if (remember) sessionStorage.setItem(key, mode)
  } catch {
    /* Storage can be disabled. */
  }
  if (mode !== "dark" && mode !== "light" && mode !== "system") mode = undefined
  if (remember || boot) root.dataset.appearance = mode ?? ""
  mode ??= root.dataset.workspaceAppearance
  const dark =
    mode === "dark" ||
    ((!mode || mode === "system") && matchMedia("(prefers-color-scheme: dark)").matches)
  root.classList.toggle("dark", dark)
  root.style.colorScheme = dark ? "dark" : "light"
}
