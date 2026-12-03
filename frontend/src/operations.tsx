import {useEffect, useRef, useState} from "react";
import {createRoot} from "react-dom/client";
import {QueryClient, QueryClientProvider, useQuery, useQueryClient} from "@tanstack/react-query";
import {Archive, ArrowDownToLine, Boxes, CircleCheck, CircleAlert, RotateCw, PackageCheck} from "lucide-react";
import {Button} from "./components/ui/button";
import {prepareBackup, releaseStatus, startupHealth} from "./api";
import "./style.css";

const phases: Record<string,string> = {
  unconfigured:"No operator-staged release is configured.", withdrawn:"The operator withdrew this release offer.",
  staged:"Ready to install", requested:"Request saved. You can close this page.",
  applying:"Installing. This workspace may briefly disconnect.", rolling_back:"The operator is restoring the previous release.",
  rollback_failed:"The operator needs to repair release recovery.", rolled_back:"The previous release is running and verified.",
  verified:"Installed and checked on this host.", failed:"Installation needs operator attention."
};
const client = new QueryClient({defaultOptions:{queries:{retry:false, refetchOnWindowFocus:false}}});
const routes = [["Discovery","/"],["Explore","/explore"],["Saved workspace","/#saved"],["Shadow runs","/#runs"],["Wallets","/accounts"]];

function Backup() {
  const [receipt, setReceipt] = useState<Awaited<ReturnType<typeof prepareBackup>>>();
  const [busy, setBusy] = useState(false);
  const [message,setMessage] = useState("");
  const lock=useRef(false);
  useEffect(() => () => {if (receipt) URL.revokeObjectURL(receipt.url);},[receipt]);
  async function prepare() {
    if (lock.current) return;
    lock.current=true; setBusy(true); setMessage("Preparing a consistent database snapshot…");
    try {
      const result = await prepareBackup();
      setReceipt(result); setMessage("Ready to save · " + result.size.toLocaleString() + " bytes");
    } catch (e) {
      setMessage((e instanceof Error ? e.message : "Backup interrupted.") + (receipt ? " Your previous backup is still available." : "") + " You can retry here.");
    } finally {lock.current=false; setBusy(false);}
  }
  return <section className="action-card" aria-labelledby="backup-heading">
    <Archive aria-hidden="true" className="section-icon"/><h2 id="backup-heading">Workspace backup</h2>
    <p>Save your settings, strategies and simulated trading history to a device you control.</p>
    <Button id="backup-download" disabled={busy} onClick={prepare}><ArrowDownToLine aria-hidden="true"/>Prepare backup</Button>
    <p role="status" id="backup-status">{message}</p>
    {receipt && <div className="receipt" id="backup-receipt">
      <a id="backup-file" href={receipt.url} download={"polysia-" + receipt.checksum + ".sql"}>Download SQL backup</a>
      <p>Prepared <time id="backup-time" dateTime={receipt.time}>{new Date(receipt.time).toLocaleString()}</time></p>
      <p>Keep this SHA-256 receipt separately for recovery.</p><code id="backup-sha">{receipt.checksum}</code>
    </div>}
  </section>;
}

function Release() {
  const cache=useQueryClient();
  const key=["operations","release"] as const;
  const [applying,setApplying]=useState(false);
  const [uncertain,setUncertain]=useState<string>();
  const lock=useRef(false);
  const query=useQuery({queryKey:key,queryFn:({signal})=>releaseStatus(undefined, signal), enabled:!applying,
    refetchInterval:q=>q.state.status==="error" || uncertain ? 5000 : ["applying","requested","rolling_back"].includes(q.state.data?.phase || "") ? 3000 : false});
  const notice=query.data;
  const summary=notice ? [phases[notice.phase] || "Unknown update state.",notice.target,notice.detail].filter(Boolean).join(" · ") : "";
  const failure=uncertain || (query.error ? "Waiting for the workspace. " + query.error.message : "");
  const lastGood=query.dataUpdatedAt;
  useEffect(()=>{if (!query.isError && lastGood) setUncertain(undefined);},[lastGood,query.isError]);
  async function install() {
    if (lock.current || !notice?.id || failure || query.isFetching) return;
    lock.current=true; setApplying(true);
    try {
      await cache.cancelQueries({queryKey:key});
      const result=await releaseStatus(notice.id);
      cache.setQueryData(key,result); setUncertain(undefined);
    } catch(e) {setUncertain("Installation request unconfirmed. " + (e instanceof Error ? e.message : ""));}
    finally {lock.current=false; setApplying(false);}
  }
  return <section className="action-card" aria-labelledby="software-heading">
    <PackageCheck aria-hidden="true" className="section-icon"/><h2 id="software-heading">Software update</h2>
    <p role="status" id="update-status">{failure ? failure + (notice ? " Last confirmed " + new Date(lastGood).toISOString() + " (stale): " + summary : "") : summary || "Reading update status…"}</p>
    <div className="actions">{notice?.phase==="staged" && !failure &&
      <Button id="update-apply" disabled={applying || query.isFetching} onClick={install}>Install staged release</Button>}
      <Button id="update-refresh" variant="outline" disabled={applying} onClick={()=>void query.refetch()}><RotateCw aria-hidden="true"/>Refresh update status</Button>
    </div>
  </section>;
}

function Operations({state}:{state:ReturnType<typeof startupHealth>}) {
  const pkg=state.release.packages;
  const rows=[["Execution mode","Shadow"],["NautilusTrader",pkg["nautilus-trader"]],["Polymarket SDK",pkg["polymarket-client"]],["Python",state.python],["PostgreSQL",state.database],["Schema revision",state.schema]];
  return <><a href="#content" className="skip">Skip to operations</a>
    <header className="mast"><div className="frame bar"><a className="brand" href="/" aria-label="PolySia home"><img src="/assets/mark.svg" alt="" width="34" height="34"/>PolySia</a>
    <nav aria-label="Workspace">{routes.map(([label,href])=><a key={href} href={href}>{label}</a>)}</nav>
    <a className="ops" href="/operations" aria-current="page">Operations</a></div></header>
    <main id="content" className="frame ops-workspace" tabIndex={-1} data-ui="react">
      <h1>Operations</h1>
      <section className="readiness" aria-label="Environment status">
        {state.ready ? <CircleCheck aria-hidden="true"/> : <CircleAlert aria-hidden="true"/>}
        <div><h2>Environment status</h2><p>{state.ready ? "Database and schema checks passed." : "Check the database service, then run setup again."} Funded trading is disabled.</p></div>
        <strong data-ready={state.ready}>{state.ready ? "Ready" : "Needs attention"}</strong>
      </section>
      <div className="columns"><div className="operation-actions"><Backup/><Release/></div>
      <section className="runtime" aria-labelledby="runtime-title"><Boxes aria-hidden="true" className="section-icon"/>
        <h2 id="runtime-title">Installed runtime</h2><dl>{rows.map(([key,value])=><div key={String(key)}><dt>{key}</dt><dd>{value ?? "Unavailable"}</dd></div>)}
        <div className="build-id"><dt>Source revision</dt><dd><code>{state.release.source_revision || "Unversioned working copy"}</code></dd></div></dl>
      </section></div></main></>;
}

const root=document.getElementById("operations");
if (root) {
  const state=startupHealth();
  createRoot(root).render(<QueryClientProvider client={client}><Operations state={state}/></QueryClientProvider>);
}
