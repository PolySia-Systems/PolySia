import {useEffect,useLayoutEffect,useRef,useState} from "react";
import {useQueryClient} from "@tanstack/react-query";
import {isRunDirectoryPage} from "./generated/validate.cjs";
import type {RunDirectoryPage} from "./generated/types";

type Cursor = string|null;
type Target = {index:number; cursor:Cursor};
type Listing = {page:RunDirectoryPage; index:number};
type RunState = Pick<RunDirectoryPage["runs"][number],"id"|"paused"|"gap">;
const first:Target = {index:0,cursor:null};

async function readPage(cursor:Cursor,signal:AbortSignal) {
  const params = cursor ? "?"+new URLSearchParams({cursor}) : "";
  const reply = await fetch("/api/runs"+params,{cache:"no-store",signal:AbortSignal.any([signal,AbortSignal.timeout(25000)])});
  if (!reply.ok) throw new Error("Could not read the run directory.");
  const value:unknown = await reply.json();
  if (!isRunDirectoryPage(value) || new Set(value.runs.map(run=>run.id)).size !== value.runs.length ||
      (value.next_cursor !== null && (!value.runs.length || value.next_cursor===cursor)))
    throw new Error("Could not verify this directory page.");
  return value;
}

export function RunDirectory() {
  const client = useQueryClient();
  const [active,setActive] = useState(()=>location.hash==="#runs");
  const [target,setTarget] = useState(first);
  const [listing,setListing] = useState<Listing|null>(null);
  const [error,setError] = useState("");
  const [pending,setPending] = useState(false);
  const duringRead = useRef<Map<string,RunState>|null>(null);
  const route = useRef<Cursor[]>([null]);
  const heading = useRef<HTMLHeadingElement>(null);
  const initiator = useRef<HTMLButtonElement|null>(null);
  useEffect(()=>{
    const visibility = ()=>setActive(location.hash==="#runs");
    const inspectedRun = (event:Event)=>{
      const state = (event as CustomEvent<RunState>).detail;
      duringRead.current?.set(state.id,state);
      setListing(current=>current && {...current,page:{...current.page,
        runs:current.page.runs.map(run=>run.id===state.id ? {...run,...state} : run)}});
    };
    window.addEventListener("hashchange",visibility);
    window.addEventListener("shadow-run-inspected",inspectedRun);
    return ()=>{window.removeEventListener("hashchange",visibility);window.removeEventListener("shadow-run-inspected",inspectedRun)};
  },[]);
  useEffect(()=>{
    if (!active) return;
    let current = true;
    const changes = new Map<string,RunState>();
    duringRead.current = changes;
    const key = ["saved-run-directory",target.cursor];
    setError("");setPending(true);
    client.fetchQuery({queryKey:key,queryFn:({signal})=>readPage(target.cursor,signal),
      networkMode:"always",staleTime:0,retry:false}).then(page=>{
      if (!current) return;
      route.current = [...route.current.slice(0,target.index),target.cursor];
      setListing({page:{...page,runs:page.runs.map(run=>({...run,...changes.get(run.id)}))},index:target.index});
    }).catch(problem=>{
      if (current) setError(problem instanceof Error ? problem.message : "The directory read was interrupted.");
    }).finally(()=>{if (current) {duringRead.current=null;setPending(false)}});
    return ()=>{current=false;duringRead.current=null;void client.cancelQueries({queryKey:key,exact:true})};
  },[active,client,target]);
  useLayoutEffect(()=>{
    if (pending || error || !listing || !initiator.current) return;
    const origin = initiator.current;
    initiator.current=null;
    if (document.activeElement===origin || document.activeElement===document.body) heading.current?.focus();
  },[listing,pending,error]);
  function navigate(next:Target,button:HTMLButtonElement) {
    if (pending) return;
    initiator.current=button;
    setTarget({...next});
  }
  const page = listing?.page;
  const index = listing?.index ?? 0;
  const rows = page?.runs ?? [];
  const count = rows.length;
  const summary = page ? !count && index===0 ? "Start a Shadow run from a saved strategy draft." :
    "Page "+(index+1)+" · "+count+" "+(count===1 ? "run" : "runs")+(page.next_cursor ? " · Older runs available" : " · End of history") : "";
  return <>
    <h2 id="runs-title" ref={heading} tabIndex={-1}>Saved runs</h2>
    <p className="hint" role="status">{pending ? "Reading saved runs…" :
      error ? error+(listing ? " Still showing page "+(index+1)+"." : "") : summary}</p>
    <div className="run-actions">
      {index>0 && <button className="secondary outline" type="button" aria-disabled={pending}
        onClick={e=>navigate({index:index-1,cursor:route.current[index-1]},e.currentTarget)}>Newer runs</button>}
      {page?.next_cursor && <button className="secondary outline" type="button" aria-disabled={pending}
        onClick={e=>navigate({index:index+1,cursor:page.next_cursor},e.currentTarget)}>Older runs</button>}
      {error && <button className="secondary outline" type="button" onClick={e=>navigate(target,e.currentTarget)}>Retry directory</button>}
    </div>
    <div id="runs-list">{rows.map(run=>{
      const date = new Date(run.started_ms).toISOString();
      return <div key={run.id} className="list-item" data-run={run.id}>
        <div><strong>{run.name}</strong>
          <span className="subline">{run.source} · {run.gap ? "Observation gap" : run.paused ? "Entries paused" : "Entries enabled"}</span>
          <small className="subline"><time dateTime={date}>{date.slice(0,19).replace("T"," ")} UTC</time> · <abbr title={run.id}>{run.id.slice(0,8)}</abbr></small></div>
        <button id={"inspect-"+run.id} className="secondary outline" type="button" onClick={e=>{
          window.dispatchEvent(new CustomEvent("shadow-inspect",{detail:{id:run.id,origin:e.currentTarget}}));
        }}>Inspect</button>
      </div>;
    })}</div>
  </>;
}
