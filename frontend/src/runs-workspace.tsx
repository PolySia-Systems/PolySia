import {WalletAddress} from "./wallet-address";
import {PayoutExample} from "./payout-example";
import {EntryCapacity} from "./entry-illustrations";
import {useEffect, useRef, useState} from "react";
import type {IndependentRun} from "./generated/types";
import {isIndependentRun} from "./generated/validate.cjs";
import {api,isAccountId} from "./joint-forward-api";
import {Navigation} from "./navigation";
import {Coverage,Ledger,RunPeriod,utc} from "./run-evidence";
import {RunDirectory} from "./run-directory";

function capacity({config,state}:IndependentRun) {
  const a=state.admission;
  if (a && config.capacity.entry_intents!==undefined && config.capacity.sales_per_outcome_per_window!==undefined && config.capacity.window_ms!==undefined) return a.entries+"/"+config.capacity.entry_intents+" entry approvals · "+
    config.capacity.sales_per_outcome_per_window+" sales per holding per "+config.capacity.window_ms/60000+
    " minutes · "+a.omitted_deliveries+" omitted deliveries";
  if (state.intent_limit) return "Order limit reached · settlement and due cash returns continue";
  if (state.truncated) return "Copy result truncated · settlement monitored";
  return state.capacity_reached ? "Observation limit · bounded exits and settlement only" : "Within declared limits";
}

function RunDetail({id,revision,onInspect}:{id:string;revision:number;onInspect:()=>void}) {
  const [receipt,setReceipt]=useState<{data:IndependentRun;time:string}|null>(null);
  const [error,setError]=useState(""), [loading,setLoading]=useState(false),[busy,setBusy]=useState(false);
  const [writeError,setWriteError]=useState("");
  const heading=useRef<HTMLHeadingElement>(null), retry=useRef<HTMLButtonElement>(null),locked=useRef(false);
  const focus=useRef<Element|null>(null);
  useEffect(()=>{
    const controller=new AbortController();
    focus.current=document.activeElement;setError("");setLoading(true);
    async function read() {
      try {
        if (!isAccountId(id)) throw new Error("Choose a saved run with a valid identifier.");
        const data=await api("run?"+new URLSearchParams({run:id}),undefined,controller.signal);
        if (!isIndependentRun(data) || data.run!==id || data.config.source!==data.observation_coverage.source)
          throw new Error("The returned evidence is incomplete or belongs to a different run.");
        if (controller.signal.aborted) return;
        setReceipt({data,time:new Date().toISOString()});
        window.dispatchEvent(new CustomEvent("shadow-run-inspected",{detail:{id,paused:data.state.paused,gap:data.state.gap}}));
      } catch(e) {if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "The run read failed.");}
      finally {if (!controller.signal.aborted) setLoading(false);}
    }
    void read();return ()=>controller.abort();
  },[id,revision]);
  useEffect(()=>{
    if (loading || (!receipt && !error)) return;
    if (document.activeElement===focus.current || document.activeElement===document.body) {
      (error ? retry : heading).current?.focus();
    }
  },[loading,receipt,error]);
  async function control(command:string) {
    if (locked.current || loading || error) return;
    locked.current=true;setBusy(true);setWriteError("");
    try {await api(command,{run:id});}
    catch {setWriteError("The control result is uncertain. Check the refreshed saved state before retrying.");}
    finally {locked.current=false;setBusy(false);onInspect();}
  }
  const goBack=()=>{(document.getElementById("inspect-"+id) || document.getElementById("runs-title"))?.focus();};
  const r=receipt?.data, s=r?.state, c=r?.config;
  const entriesPaused=s?.paused || s?.gap;
  return <section id="run-evidence" className="forward-panel" aria-label="Run evidence">
    {(loading || error) && <p data-read-status="" role="status">{loading ? "Reading run evidence…" :
      (receipt ? "Showing the last verified report, read at "+receipt.time+". " : "Could not read the selected run. ")+error}
      {error && <button ref={retry} onClick={onInspect}>Retry</button>}</p>}
    {r && s && c && <><h3 ref={heading} tabIndex={-1}>{c.draft?.name || "Replay"}</h3>
      <button onClick={goBack}>Back to saved runs</button><div><strong>Leader wallet</strong><WalletAddress address={c.leader}/></div>
      <Ledger rows={[["Input",c.source],["Entry control",s.gap ? "Observation gap" : s.paused ? "Paused" : "Enabled"],
        ["Public monitoring",c.source==="public" ? (s.supervised ? "Subscribed" : "Off") : "Replay clock"],
        ["Run capacity",capacity(r)],...(s.admission?.entry_capture_closed ? [["Entry capture closed",s.admission.entry_capture_closed] as [string,string]] : []),
        ...(s.admission?.last_omission ? [["Latest omission",s.admission.last_omission.reason] as [string,string]] : []),
        ["Draft revision",c.draft?.revision ?? "Replay fixture"],["Exit policy",c.policy==="exit_on_later_sale" ? "Exit on a later observed sale" : "Hold through resolution"],
        ["Last public poll",c.source==="public" ? (s.last_poll_ms===null ? "Awaiting first poll" : utc(s.last_poll_ms)) : "Replay input"],
        ["Last source observation",r.last_observation ? utc(r.last_observation.occurred_ms)+" · "+(r.last_observation.evidence.action ?? "Unknown action") : "None observed"],
        ["Budget",c.budget],["Spendable cash",r.spendable_usd],["Reserved",s.reserved],["Pending settlement",r.pending_settlement_usd],["Simulated fees",s.fees],
        ["Open outcomes",Object.values(s.lots).filter(lot=>!/^0(?:\.0+)?$/.test(lot.size)).length]]}/>
      <EntryCapacity value={r.entry_capacity} basis="run_spendable"/>
      <Coverage coverage={r.observation_coverage}/><h4>Outcome holdings</h4>
      {!Object.keys(s.lots).length && <p>No simulated fills.</p>}
      {Object.entries(s.lots).map(([asset,lot])=><section key={asset}><strong>{asset}</strong>
        <p>{lot.size} shares · {s.disputes?.[asset] ? "Disputed · Trading and return held" : lot.resolved ? "Resolved" : /^0(?:\.0+)?$/.test(lot.size) ? "Closed" : "Open"}</p>
        {(s.disputes?.[asset] || (!lot.resolved && !/^0(?:\.0+)?$/.test(lot.size))) &&
          <PayoutExample scenario={r.settlement_scenarios?.[asset]} disputed={Boolean(s.disputes?.[asset])}
            spendable={r.spendable_usd} reserved={s.reserved}/>}
        {s.receivables.filter(x=>x.asset===asset).map((x,i)=><p key={i}>${x.amount} due {utc(x.due_ms)}</p>)}
        {lot.future_sale_coverage_limited && <p>Some distinct future-dated sales may be excluded. Settlement remains available.</p>}</section>)}
      {Object.entries(s.disputes ?? {}).map(([asset,d])=><p key={asset}>Payout disputed for {asset}. New entries are held. Previously returned: ${d.restricted_return_usd}.</p>)}
      {r.latest_decision && <><h4>Latest decision</h4><p>{r.latest_decision.kind.replaceAll("_"," ")} · {r.latest_decision.evidence.reason} {utc(r.latest_decision.occurred_ms)}</p>
        {(r.latest_decision.evidence.required_entry_usd!==undefined || r.latest_decision.evidence.spendable_usd!==undefined ||
          r.latest_decision.evidence.reason==="fixed entry exceeds remaining spendable cash") &&
          <Ledger rows={[["Spendable at decision",r.latest_decision.evidence.spendable_usd===undefined ? "Unavailable" : r.latest_decision.evidence.spendable_usd+" USD"],
            ["Required at decision",r.latest_decision.evidence.required_entry_usd===undefined ? "Unavailable" : r.latest_decision.evidence.required_entry_usd+" USD"]]}/>}</>}
      {s.gap && r.last_gap && <p>Observation gap · {r.last_gap.evidence.reason || "Review required"}</p>}
      <p>Fixed entry ${c.entry} · {c.fee_model}. {c.settlement_model}.</p><p>Amounts in simulated USD. {r.valuation}</p>
      {c.source==="public" && <div id="run-control-effects">
        {entriesPaused ? <p>After resuming, only new public activity can trigger an entry.</p> :
          <p>Pausing new entries keeps the current monitoring setting.</p>}
        {s.supervised && <p>Stopping monitoring turns off public activity checks and pauses new entries.</p>}
        {(!entriesPaused || s.supervised) && <p>
          {s.supervised && !entriesPaused ?
            "Both actions cancel any approved unsent simulated buy and release its reserved cash." :
            (s.supervised ? "Stopping monitoring" : "Pausing new entries") +
            " cancels any approved unsent simulated buy and releases its reserved cash."}
          {" Pending sales and open positions stay in the run."}
        </p>}
      </div>}
      <div className="run-actions">{c.source==="public" && <>
        <button disabled={busy || loading || !!error || s.capacity_reached || s.intent_limit || !!Object.keys(s.disputes ?? {}).length}
          aria-describedby="run-control-effects" onClick={()=>void control(entriesPaused ? "resume" : "pause")}>
          {entriesPaused ? "Resume new entries" : "Pause new entries"}</button>
        <button disabled={busy || loading || !!error} aria-describedby={s.supervised ? "run-control-effects" : undefined}
          onClick={()=>void control(s.supervised ? "unsupervise" : "supervise")}>
          {s.supervised ? "Stop monitoring" : "Monitor public activity"}</button></>}
        <button onClick={onInspect} disabled={loading || busy}>Refresh</button>
        <a href={"/api/run-export?run="+id} download={"polysia-shadow-"+id+".json"}>Download evidence</a>
        <a href={"/joint-shadow?source="+id}>Use these observations in a shared replay</a></div>
      {writeError && <p role="alert">{writeError}</p>}
      <RunPeriod id={id} source={c.source} day={utc(r.last_observation?.occurred_ms ?? c.start_ms).slice(0,10)}/></>}
  </section>;
}

export function RunsWorkspace() {
  const [id,setId]=useState(()=>new URLSearchParams(location.search).get("run") || "");
  const [revision,setRevision]=useState(0);
  function inspect(run:string) {
    if (run!==id) history.pushState(null,"","/runs?"+new URLSearchParams({run}));
    setId(run);setRevision(n=>n+1);
  }
  useEffect(()=>{
    const pop=()=>setId(new URLSearchParams(location.search).get("run") || "");
    window.addEventListener("popstate",pop);return ()=>window.removeEventListener("popstate",pop);
  },[]);
  return <><Navigation area="shadow"/><main id="content" className="frame forward-workspace"><h1>Shadow runs</h1>
    <p><a href="/joint-shadow?forward">Shared Shadow accounts</a> · <a href="/joint-shadow">Shared-account replays</a></p>
    <div className="forward-columns evidence-layout"><section className="forward-panel" aria-label="Run directory"><RunDirectory onInspect={inspect}/></section>
      {id ? <RunDetail key={id} id={id} revision={revision} onInspect={()=>setRevision(n=>n+1)}/> :
        <section id="run-evidence" className="forward-panel"><h2>Run evidence</h2><p>Select a saved run to inspect its evidence and controls.</p></section>}
    </div></main></>;
}
