import {useEffect, useState} from "react";
import {useQuery, useQueryClient} from "@tanstack/react-query";
import {Activity, Bookmark, Compass, LayoutPanelLeft, MonitorCog, Wallet} from "lucide-react";
import {workspaceQuery, setPreferences} from "./research-api";

const routes = [
  {area:"discovery",label:"Discovery",href:"/",icon:Compass},
  {area:"saved",label:"Saved workspace",href:"/saved",icon:Bookmark},
  {area:"shadow",label:"Shadow runs",href:"/runs",icon:Activity},
  {area:"wallets",label:"Wallets",href:"/accounts",icon:Wallet},
  {area:"operations",label:"Operations",href:"/operations",icon:MonitorCog},
] as const;
export type Area = typeof routes[number]["area"];
export function Navigation({area,research=false}:{area:Area;research?:boolean}) {
  const client=useQueryClient();
  const workspace=useQuery(workspaceQuery);
  const preference=workspace.data?.preferences.appearance;
  const [busy,setBusy]=useState(false), [error,setError]=useState("");
  useEffect(()=>{
    if (preference) window.dispatchEvent(new CustomEvent("workspace-appearance",{detail:preference}));
  },[preference]);
  async function change(choice:string) {
    if (!workspace.data || busy) return;
    setBusy(true);setError("");
    try {
      await setPreferences(client,workspace.data,{appearance:choice});
    } catch (problem) {setError(problem instanceof Error ? problem.message : "Could not save appearance.");void workspace.refetch()}
    finally {setBusy(false)}
  }
  return <><a className="skip" href="#content">Skip to {area==="shadow" ? "Shadow runs" : area}</a>
    <header className={research ? "research-rail" : "workspace-rail"}>
      <a className="workspace-brand" href="/" aria-label="PolySia home">
        {research ? <><img className="brand-light" src="/assets/lockup-on-light.svg" alt="" width="114" height="40"/>
          <img className="brand-dark" src="/assets/lockup-on-dark.svg" alt="" width="114" height="40"/></> : <><img className="brand-symbol" src="/assets/symbol-on-dark.svg" width="34" height="40" alt=""/>
        <img className="brand-wordmark" src="/assets/wordmark-on-dark.svg" width="106" height="28" alt=""/></>}
      </a>
      <nav aria-label="Workspace">{routes.map(({href,label,icon:Icon,area:key})=><a key={key} href={href} aria-current={area===key ? "page" : undefined}><Icon aria-hidden="true"/>{label}</a>)}</nav>
      <div className="appearance"><label htmlFor="workspace-appearance"><LayoutPanelLeft aria-hidden="true"/>Appearance</label>
      <select id="workspace-appearance" value={preference ?? document.documentElement.dataset.appearance ?? "system"} disabled={busy || !workspace.data} onChange={e=>void change(e.target.value)}>
      <option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option></select>
      {error && <span role="alert">{error}</span>}</div>
    </header></>;
}
