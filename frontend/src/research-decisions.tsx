import {useEffect,useRef,useState} from "react";
import {useQueryClient} from "@tanstack/react-query";
import {Bookmark,SlidersHorizontal} from "lucide-react";
import {Button} from "./components/ui/button";
import {amount,checkBudget,editBookmark,localTime,saveSelection,setPreferences,standingQuery,workspaceQuery,type Budget,type Scope} from "./research-api";
import type {ResearchShortlist,ResearchWorkspace} from "./generated/types";
import type {Launch} from "./research";
const outcomes={observed_fit:"Observed fit",no_match:"No match",insufficient_evidence:"Insufficient evidence"};
const explain=(error:unknown)=>error instanceof Error ? error.message : "The request was interrupted. Read the current workspace before trying again.";
export function BudgetCheck({workspace,selected,scope,launch}:{workspace:ResearchWorkspace;selected:string[];scope:Scope;launch:Launch}) {
  const client=useQueryClient();
  const [{budget_usd,entry_usd,policy},setBudget]=useState<Budget>(()=>{const {budget_usd,entry_usd,policy}=workspace.preferences;return {budget_usd,entry_usd,policy}});
  const [receipt,setReceipt]=useState<{key:string;result:ResearchShortlist}|null>(null),[busy,setBusy]=useState(""),[notice,setNotice]=useState("");
  const key=JSON.stringify([selected,budget_usd,entry_usd,policy,scope]);
  const active=useRef<AbortController|null>(null);
  useEffect(()=>()=>{active.current?.abort()},[]);
  const result=receipt?.key===key ? receipt.result : null;
  const settings={budget_usd,entry_usd,policy};
  async function check() {
    active.current?.abort();const abort=new AbortController();active.current=abort;
    setBusy("check");setNotice("");setReceipt(null);
    try {const result=await checkBudget(selected,settings,abort.signal);if(!abort.signal.aborted)setReceipt({key,result})}
    catch(error){if(!abort.signal.aborted)setNotice(explain(error))}
    finally{if(!abort.signal.aborted)setBusy("")}
  }
  async function persist() {
    setBusy("settings");setNotice("");
    try {await setPreferences(workspace,settings,scope.period);await client.invalidateQueries({queryKey:workspaceQuery.queryKey});setNotice("Budget, entry allowance, exit rule and period saved.")}
    catch(error){setNotice(explain(error));await client.invalidateQueries({queryKey:workspaceQuery.queryKey})}finally{setBusy("")}
  }
  async function build(address:string,origin:HTMLButtonElement) {
    if(!result || busy)return;
    setBusy(address);setNotice("");
    try {
      const reading=await client.fetchQuery({...standingQuery(scope,address),staleTime:0});
      if(!reading.observation_id || reading.stale)throw new Error("A fresh standing is needed. Open the profile and refresh the evidence.");
      const prior=workspace.selections.find(s=>s.family===scope.family && s.address===address);
      if(prior && !prior.visible)throw new Error("This bookmark is hidden. Restore it from the trader profile before building.");
      if(!prior)await saveSelection(reading);
      await client.invalidateQueries({queryKey:workspaceQuery.queryKey});
      launch(origin,{address,name:reading.rows[0]?.name||address},undefined,"edit",{...workspace.preferences,budget_usd:result.budget_usd,entry_usd:result.entry_usd,policy:result.policy});
    } catch(error){setNotice(explain(error));void client.invalidateQueries({queryKey:workspaceQuery.queryKey})}finally{setBusy("")}
  }
  return <details className="budget-check"><summary><SlidersHorizontal aria-hidden="true"/>Check a simulation budget</summary>
    <p>Set a total budget and entry allowance. Select one to three traders using Compare, then check their latest sampled Predictions buys.</p>
    <form onSubmit={e=>{e.preventDefault();void check()}}><div className="budget-fields">
      <label>Total simulation budget (USD)<input type="number" step=".01" min=".01" required value={budget_usd} onChange={e=>setBudget({...settings,budget_usd:e.target.value})}/></label>
      <label>Per-entry allowance (USD)<input type="number" step=".01" min=".01" required value={entry_usd} onChange={e=>setBudget({...settings,entry_usd:e.target.value})}/></label>
      <label>Holding preference<select value={policy} onChange={e=>setBudget({...settings,policy:e.target.value==="exit_on_later_sale"?"exit_on_later_sale":"hold_to_resolution"})}><option value="hold_to_resolution">Hold through resolution</option><option value="exit_on_later_sale">Exit on a later observed sale</option></select></label></div>
      <div className="research-actions"><Button type="submit" disabled={!selected.length || !!busy}>{busy==="check"?"Checking…":"Check selected traders"}</Button>
      <Button type="button" variant="outline" disabled={!!busy} onClick={e=>{if(e.currentTarget.form?.reportValidity())void persist()}}>Save preferences</Button><span>{selected.length} selected</span></div></form>
    {notice && <p role="status">{notice}</p>}
    {result && <section aria-label="Budget assessment"><h3>{result.eligible ? "Observed budget fit" : result.unknown ? "Insufficient evidence" : "No match in this selection"}</h3>
      <p>{result.considered} assessed · {result.eligible} observed fit · {result.excluded} excluded · {result.unknown} unknown. {result.universe}</p>
      <p>{amount(result.budget_usd)} USD total · {amount(result.entry_usd)} USD per entry, including assumed costs.</p>
      {result.results.map(item=><article key={item.address} className="decision-row"><strong>{outcomes[item.status]}</strong><code>{item.address}</code><p>{item.reason}</p>
        {item.sample && <p>{item.sample.sample_size} activity records inspected{item.sample.more ? " · more available" : ""} · {localTime(item.sample.observed_at,workspace.preferences.time_zone)}
        {item.sample.book && <> · Minimum {amount(item.sample.book.minimum)} shares · Estimated cost {amount(item.sample.book.minimum_cost)} USD · Ask depth {amount(item.sample.book.depth)} shares</>}</p>}
        {workspace.drafts.some(d=>d.address===item.address) ? <a href="/saved">Review existing drafts</a> : <Button variant="outline" disabled={!!busy} onClick={e=>void build(item.address,e.currentTarget)}>Save trader and open same-budget Builder</Button>}</article>)}</section>}
  </details>;
}
export function BookmarkEditor({item,zone}:{item:ResearchWorkspace["selections"][number];zone:string}) {
  const [label,setLabel]=useState(item.label),[note,setNote]=useState(item.note),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
  const client=useQueryClient();
  async function save(visible:boolean) {
    setBusy(true);setMessage("");
    try{await editBookmark(item,{label,note,visible});await client.invalidateQueries({queryKey:workspaceQuery.queryKey});setMessage(visible?"Bookmark saved.":"Bookmark hidden. Existing drafts and runs are retained.")}
    catch(error){setMessage(explain(error));await client.invalidateQueries({queryKey:workspaceQuery.queryKey})}finally{setBusy(false)}
  }
  return <details className="budget-check"><summary><Bookmark aria-hidden="true"/>{item.visible?"Saved observation and notes":"Hidden bookmark"}</summary>
    <p>First saved {localTime(item.saved_at,zone)} · {item.evidence.source}. {item.evidence.period} PnL rank {item.evidence.rank??"unranked"}, observed {localTime(item.evidence.observed_at,zone)}.</p>
    <form onSubmit={e=>{e.preventDefault();void save(true)}}><label>Bookmark label<input value={label} maxLength={80} onChange={e=>setLabel(e.target.value)}/></label>
    <label>Research notes<textarea rows={2} maxLength={1000} value={note} onChange={e=>setNote(e.target.value)}/></label><div className="research-actions"><Button disabled={busy} type="submit">{item.visible?"Save notes":"Restore bookmark"}</Button>
    {item.visible && <Button variant="outline" type="button" disabled={busy} onClick={()=>void save(false)}>Hide bookmark</Button>}</div></form>{message && <p role="status">{message}</p>}
  </details>;
}
export function DisplaySettings({workspace}:{workspace:ResearchWorkspace}) {
  const [zone,setZone]=useState(workspace.preferences.time_zone),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
  const client=useQueryClient();
  async function save() {setBusy(true);setMessage("");try{await setPreferences(workspace,{time_zone:zone});await client.invalidateQueries({queryKey:workspaceQuery.queryKey});setMessage("Display time zone saved.")}catch(error){setMessage(explain(error));await client.invalidateQueries({queryKey:workspaceQuery.queryKey})}finally{setBusy(false)}}
  return <details className="budget-check"><summary><SlidersHorizontal aria-hidden="true"/>Display time zone · {workspace.preferences.time_zone}</summary>
    <form onSubmit={e=>{e.preventDefault();void save()}}><label>Research display time zone<input required maxLength={100} value={zone} onChange={e=>setZone(e.target.value)}/></label>
    <p>Use an IANA zone such as UTC or Asia/Tehran. Financial reports keep their UTC periods.</p><Button type="submit" disabled={busy}>Save time zone</Button></form>
    {message && <p role="status">{message}</p>}</details>;
}
