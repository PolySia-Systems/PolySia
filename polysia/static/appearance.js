// The last confirmed server preference is cached for the next document's first paint.
(() => {
  const media = matchMedia("(prefers-color-scheme: dark)");
  const root = document.documentElement;
  let choice = "system";
  try { choice = localStorage.getItem("polysia.appearance") || choice; } catch {}
  function apply() {
    root.dataset.appearance = choice;
    root.dataset.theme = choice === "light" || choice === "dark" ? choice : media.matches ? "dark" : "light";
  }
  window.addEventListener("workspace-appearance", event => {
    if (!["light","dark","system"].includes(event.detail)) return;
    choice = event.detail;
    try { localStorage.setItem("polysia.appearance", choice); } catch {}
    apply();
  });
  media.addEventListener("change", apply);
  apply();
})();
