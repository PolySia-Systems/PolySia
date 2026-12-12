import {EntryCapacity,EntryQuote} from "./entry-illustrations";
import {useEffect,useLayoutEffect,useRef,useState} from "react";
import {useQueryClient} from "@tanstack/react-query";
import {Bookmark,SlidersHorizontal} from "lucide-react";
import {RunPeriod} from "./run-evidence";
import {isResearchSelectionReceipt} from "./generated/isResearchSelectionReceipt.cjs";
import {Button} from "./components/ui/button";
import {checked,amount,checkBudget,editBookmark,localTime,saveSelection,setPreferences,standingQuery,workspaceQuery,type Budget,type Scope} from "./research-api";
import type {ResearchShortlist,ResearchWorkspace} from "./generated/types";
import type {Launch} from "./research";
const outcomes={observed_fit:"Observed sample fit",no_match:"No match",insufficient_evidence:"Insufficient evidence"};
const explain=(error:unknown)=>error instanceof Error ? error.message : "The request was interrupted. Read the current workspace before trying again.";
export function BudgetCheck({workspace,selected,scope,launch,profileOnly=false}:{workspace:ResearchWorkspace;selected:string[];scope:Scope;launch:Launch;profileOnly?:boolean}) {
  const client=useQueryClient();
  const [{budget_usd,entry_usd,policy},setBudget]=useState<Budget>(()=>{const {budget_usd,entry_usd,policy}=workspace.preferences;return {budget_usd,entry_usd,policy}});
  const [receipt,setReceipt]=useState<{key:string;result:ResearchShortlist}|null>(null),[busy,setBusy]=useState(""),[notice,setNotice]=useState("");
  const key=JSON.stringify([selected,budget_usd,entry_usd,policy,scope]);
  const active=useRef<AbortController|null>(null);
  const currentKey=useRef(key);
  useLayoutEffect(()=>{currentKey.current=key},[key]);
  useEffect(()=>()=>{active.current?.abort()},[]);
  const result=receipt?.key===key ? receipt.result : null;
  const settings={budget_usd,entry_usd,policy};
  async function check() {
    if (!selected.length || busy) return;
    active.current?.abort();const abort=new AbortController();active.current=abort;
    setBusy("check");setNotice("");setReceipt(null);
    try {const result=await checkBudget(selected,settings,abort.signal);if(!abort.signal.aborted && currentKey.current===key)setReceipt({key,result})}
    catch(error){if(!abort.signal.aborted && currentKey.current===key)setNotice(explain(error))}
    finally{if(!abort.signal.aborted)setBusy("")}
  }
  async function persist() {
    setBusy("settings");setNotice("");
    try {await setPreferences(client,workspace,settings,scope.period);setNotice("Budget, entry allowance, exit rule and period saved.")}
    catch(error){setNotice(explain(error));await client.invalidateQueries({queryKey:workspaceQuery.queryKey})}finally{setBusy("")}
  }
  async function build(address:string,origin:HTMLButtonElement) {
    if(!result || busy)return;
    setBusy(address);setNotice("");
    try {
      const reading=await client.fetchQuery({...standingQuery(scope,address),staleTime:0});
      if(currentKey.current!==key) return;
      if(!reading.observation_id || reading.stale)throw new Error("A fresh standing is needed. Open the profile and refresh the evidence.");
      const prior=workspace.selections.find(s=>s.family===scope.family && s.address===address);
      if(prior && !prior.visible)throw new Error("This bookmark is hidden. Restore it from the trader profile before building.");
      const saved=prior??await saveSelection(reading);
      const observation=result.results.find(r=>r.address===address)?.observation_id;
      if(observation){
        const receipt=await checked("selection-budget",isResearchSelectionReceipt,{body:{address,revision:saved.revision,observation_id:observation}});
        if(receipt.address!==address || receipt.family!=="predictions" || !receipt.visible)throw new Error("Could not verify the saved budget assessment. Reopen this trader to check.");
      }
      await client.invalidateQueries({queryKey:workspaceQuery.queryKey});
      if (currentKey.current!==key || !origin.isConnected) {
        setNotice("Evidence saved for "+address+". Reopen it from Saved workspace.");
        return;
      }
      launch(origin,{address,name:reading.rows[0]?.name||address},undefined,"edit",{...workspace.preferences,budget_usd:result.budget_usd,entry_usd:result.entry_usd,policy:result.policy});
    } catch(error){setNotice(explain(error));void client.invalidateQueries({queryKey:workspaceQuery.queryKey})}finally{setBusy("")}
  }
  return <details className="budget-check"><summary><SlidersHorizontal aria-hidden="true"/>{profileOnly ? "Check this wallet’s simulation budget" : "Check a simulation budget"}</summary>
    <p>Rank alone cannot establish budget fit. Check recent sampled Predictions buys against these limits.</p>
    <div className="assessment-identities">{selected.length ? selected.map(wallet=><code key={wallet}>{wallet}</code>) : <p>Select a trader in the rankings to check a budget.</p>}</div><form onSubmit={e=>{e.preventDefault();void check()}}><div className="budget-fields">
      <label>Total simulation budget (USD)<input type="number" step=".01" min=".01" required value={budget_usd} onChange={e=>setBudget({...settings,budget_usd:e.target.value})}/></label>
      <label>Per-entry allowance (USD)<input type="number" step=".01" min=".01" required value={entry_usd} onChange={e=>setBudget({...settings,entry_usd:e.target.value})}/></label>
      <label>Simulation exit rule<select value={policy} onChange={e=>setBudget({...settings,policy:e.target.value==="exit_on_later_sale"?"exit_on_later_sale":"hold_to_resolution"})}><option value="hold_to_resolution">Hold through resolution</option><option value="exit_on_later_sale">Exit on a later observed sale</option></select></label></div>
      <div className="research-actions"><Button type="submit" disabled={!selected.length || !!busy}>{busy==="check"?"Checking…":profileOnly?"Check this wallet":"Check selected traders"}</Button>
      <Button type="button" variant="outline" disabled={!!busy} onClick={e=>{if(e.currentTarget.form?.reportValidity())void persist()}}>Save preferences</Button><span>{profileOnly ? "Profile wallet only" : selected.length+" selected"}</span></div></form>
    {notice && <p role="status">{notice}</p>}
    {result && <section aria-label="Budget assessment"><h3>{result.eligible ? "Observed budget fit" : result.unknown ? "Insufficient evidence" : "No match in this selection"}</h3>
      <p>{result.considered} assessed · {result.eligible} observed fit · {result.excluded} excluded · {result.unknown} unknown. {result.universe}</p>
      <p>These observations describe recent samples. A fit does not predict returns or confirm future fills.</p>
      {!result.entry_capacity && <p>{amount(result.budget_usd)} USD total · {amount(result.entry_usd)} USD per entry, including assumed costs.</p>}
      <EntryCapacity value={result.entry_capacity} basis="initial_budget"/>
      {result.results.map(item=><article key={item.address} className="decision-row" id={"assessment-"+item.address} tabIndex={-1}><strong>{outcomes[item.status]}</strong><code>{item.address}</code><p className="assessment-reason">{item.reason}</p>
        {!item.observation_id && <p>No recorded budget observation is available to attach. A same-budget draft is exploratory.</p>}
        {item.sample && <p>{item.sample.sample_size} activity records inspected{item.sample.more ? " · more available" : ""}</p>}
        <EntryQuote item={item}/>
        {workspace.drafts.some(d=>d.address===item.address) ? <a href="/saved">Review existing drafts</a> : <Button variant="outline" disabled={!!busy} onClick={e=>void build(item.address,e.currentTarget)}>Save trader and open same-budget Builder</Button>}</article>)}</section>}
  </details>;
}
export function BookmarkEditor({item,zone}:{item:ResearchWorkspace["selections"][number];zone:string}) {
  const [edit,setEdit]=useState<Pick<typeof item,"label"|"note"|"revision">|null>(null);
  const [busy,setBusy]=useState(false),[message,setMessage]=useState("");
  const draft=edit??item, changed=draft.revision!==item.revision;
  const client=useQueryClient();
  async function save(visible:boolean) {
    if (busy || changed) return;
    setBusy(true);setMessage("");
    try {
      await editBookmark(item,{label:draft.label,note:draft.note,visible});
      await client.invalidateQueries({queryKey:workspaceQuery.queryKey});
      setEdit(null);
      setMessage(visible?"Bookmark saved.":"Bookmark hidden. Existing drafts and runs are retained.");
    } catch(error) {
      setMessage(explain(error));
      await client.invalidateQueries({queryKey:workspaceQuery.queryKey});
    } finally {setBusy(false)}
  }
  return <details className="budget-check"><summary><Bookmark aria-hidden="true"/>{item.visible?"Saved observation and notes":"Hidden bookmark"}</summary>
    <p>First saved {localTime(item.saved_at,zone)} · {item.evidence.source}. {item.evidence.period} PnL rank {item.evidence.rank??"unranked"}, observed {localTime(item.evidence.observed_at,zone)}.</p>
    {[...(item.first_budget_review && item.first_budget_review.observation_id!==item.budget_review?.observation_id ? [{title:"First budget assessment",review:item.first_budget_review}] : []),...(item.budget_review?[{title:"Last saved budget assessment",review:item.budget_review}]:[])].map(({title,review})=><section key={title}><h3>{title}</h3>
      <p>{outcomes[review.status]} · {amount(review.budget_usd)} USD total · {amount(review.entry_usd)} USD per entry · {review.policy==="hold_to_resolution"?"Hold through resolution":"Exit on a later observed sale"}.</p>
      <p className="assessment-reason">{review.reason}</p><p>{review.source} · Sample acquired {localTime(review.observed_at,zone)}{review.market && " · "+review.market}{review.minimum_cost!==null && " · Estimated minimum "+amount(review.minimum_cost)+" USD"}</p></section>)}
    <form onSubmit={e=>{e.preventDefault();void save(true)}}><label>Bookmark label<input value={draft.label} disabled={busy} maxLength={80} onChange={e=>setEdit({...draft,label:e.target.value})}/></label>
    <label>Research notes<textarea rows={2} maxLength={1000} value={draft.note} disabled={busy} onChange={e=>setEdit({...draft,note:e.target.value})}/></label><div className="research-actions">{changed && <section aria-label="Bookmark changed"><h3>Saved revision {item.revision}</h3>
      <p>Label: {item.label || "None"}</p><p>Notes: {item.note || "None"}</p>
      <Button type="button" variant="outline" onClick={()=>setEdit(null)}>Use saved version</Button>
      <Button type="button" variant="outline" onClick={()=>setEdit({...draft,revision:item.revision})}>Keep my edits</Button></section>}
    <Button disabled={busy || changed} type="submit">{item.visible?"Save notes":"Restore bookmark"}</Button>
    {item.visible && <Button variant="outline" type="button" disabled={busy || changed} onClick={()=>void save(false)}>Hide bookmark</Button>}</div></form>{message && <p role="status">{message}</p>}
  </details>;
}
export function DisplaySettings({workspace}:{workspace:ResearchWorkspace}) {
  const [zone,setZone]=useState(workspace.preferences.time_zone),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
  const client=useQueryClient();
  async function save() {setBusy(true);setMessage("");try{await setPreferences(client,workspace,{time_zone:zone});setMessage("Display time zone saved.")}catch(error){setMessage(explain(error));await client.invalidateQueries({queryKey:workspaceQuery.queryKey})}finally{setBusy(false)}}
  return <details className="budget-check"><summary><SlidersHorizontal aria-hidden="true"/>Display time zone · {workspace.preferences.time_zone}</summary>
    <form onSubmit={e=>{e.preventDefault();void save()}}><label>Research display time zone<input required maxLength={100} value={zone} onChange={e=>setZone(e.target.value)}/></label>
    <p>Use an IANA zone such as UTC or Asia/Tehran. Financial reports keep their UTC periods.</p><Button type="submit" disabled={busy}>Save time zone</Button></form>
    {message && <p role="status">{message}</p>}</details>;
}


export function LinkedPeriods({runs}:{runs:NonNullable<ResearchWorkspace["linked_runs"]>}) {
  const [id,setId]=useState("");
  const run=runs.find(r=>r.run_id===id);
  if(!runs.length)return null;
  return <section className="research-panel"><div className="panel-title"><h2>Review a strategy run</h2></div>
    <div className="detail-content"><label>Saved run<select value={id} onChange={e=>setId(e.target.value)}>
      <option value="">Choose a run</option>{runs.map(r=><option key={r.run_id} value={r.run_id}>{r.name} · Revision {r.draft_revision} · {r.source==="public"?"Forward Shadow":"Recorded Replay"} · {r.run_id.slice(0,8)}</option>)}</select></label>
    {run && <><p>Started {localTime(new Date(run.start_ms).toISOString())} · {run.address}</p><a href={"/runs?run="+run.run_id}>Open this run</a><RunPeriod key={run.run_id} id={run.run_id} source={run.source} day={new Date(run.start_ms).toISOString().slice(0,10)}/></>}</div></section>;
}
