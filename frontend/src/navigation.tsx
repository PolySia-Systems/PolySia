const routes = [["Discovery","/"],["Explore","/explore"],["Saved workspace","/#saved"],["Shadow runs","/#runs"],["Wallets","/accounts"]];

export function Navigation({area}:{area:"operations" | "saved" | "wallets" | "shadow"}) {
  return <>
    <a className="skip" href="#content">{area === "operations" ? "Skip to operations" : area === "wallets" ? "Skip to wallets" : area === "shadow" ? "Skip to shared account" : "Skip to rank review"}</a>
    <header className="mast"><div className="frame bar">
      <a className="brand" href="/" aria-label="PolySia home">
        <img src="/assets/mark.svg" alt="" width="34" height="34"/>PolySia
      </a>
      <nav aria-label="Workspace">{routes.map(([label,href])=>
        <a key={href} href={href} aria-current={(area === "saved" && href === "/#saved") || (area === "shadow" && href === "/#runs") ? "location" : area === "wallets" && href === "/accounts" ? "page" : undefined}>{label}</a>
      )}</nav>
      <a className="ops" href="/operations" aria-current={area === "operations" ? "page" : undefined}>Operations</a>
    </div></header>
  </>;
}
