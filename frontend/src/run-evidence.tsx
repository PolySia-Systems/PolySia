import {Fragment, useEffect, useRef, useState} from "react";
import type {ReactNode} from "react";
import {Button} from "./components/ui/button";
import {api} from "./joint-forward-api";
import {periodSkips} from "./period-decisions";
import type {IndependentPeriod, IndependentRun} from "./generated/types";
import {isIndependentPeriod} from "./generated/isIndependentPeriod.cjs";

export const utc = (ms:number) => new Date(ms).toISOString();
const dollars = (v:string) => "$"+v;

export function Ledger({rows}:{rows:[string, ReactNode][]}) {
  return <dl className="forward-ledger">{rows.map(([label,value])=>
    <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}

export function Coverage({coverage}:{coverage:IndependentRun["observation_coverage"]}) {
  const polls = coverage.public_polls;
  const rows:[string,ReactNode][] = [["Distinct recorded observations",coverage.recorded_observations],
    ["Recorded gap declarations",coverage.gap_declarations]];
  if (polls) {
    rows.unshift(["Completed public polls",polls.completed]);
    if (polls.completed) {
      const tally = (value:number|null,receipts:number)=> value===null ? "Not recorded" :
        value+" · "+receipts+" of "+polls.completed+" polls reported";
      rows.push(["First public batch received",polls.first_receipt_ms===null ? "Unknown" : utc(polls.first_receipt_ms)],
        ["Last public batch received",polls.last_receipt_ms===null ? "Unknown" : utc(polls.last_receipt_ms)],
        ["Incomplete activity pages",tally(polls.incomplete_pages,polls.page_receipts)],
        ["Duplicate deliveries",tally(polls.duplicate_deliveries,polls.duplicate_receipts)]);
    }
  }
  return <section className="observation-coverage"><h4>Observation coverage</h4>
    <p>{polls ? polls.provider+" public activity, with resolution checks for open holdings." :
      "Replay input uses its recorded clock. Public polling does not apply."}</p>
    <Ledger rows={rows}/>{polls && <p>UTC periods group completed polls by the time their public data arrived. Deferred attempts are not journaled. Missed events and continuous coverage are unknown.</p>}
  </section>;
}

const skipPageSize = 5;
type SkippedRows = ReturnType<typeof periodSkips>;

function SkippedJournal({rows, page, setPage}:{rows:SkippedRows;page:number;setPage:(page:number)=>void}) {
  const first = page * skipPageSize;
  return <section aria-label="Skipped decision journal">
    <h5>Skipped decision journal</h5>
    {!rows.length ? <p>No skipped decisions recorded in this period.</p> : <>
      <p aria-live="polite">Showing {first+1}–{Math.min(first+skipPageSize, rows.length)} of {rows.length} recorded skips.</p>
      <ol start={first+1}>{rows.slice(first,first+skipPageSize).map(row=><li key={row.seq}>
        <strong>{row.reason}</strong><br/>Journal #{row.seq} · <time dateTime={utc(row.occurred_ms)}>{utc(row.occurred_ms)}</time><br/>
        {row.source_id ? <>Source event <code>{row.source_id}</code></> : "Source event ID unavailable"}
      </li>)}</ol>
      {rows.length>skipPageSize && <div className="run-actions">
        <Button type="button" variant="outline" disabled={page===0} onClick={()=>setPage(page-1)}>Previous skips</Button>
        <Button type="button" variant="outline" disabled={first+skipPageSize>=rows.length} onClick={()=>setPage(page+1)}>Next skips</Button>
      </div>}
    </>}
  </section>;
}

function Statement({period:p, children}:{period:IndependentPeriod["period"];children:ReactNode}) {
  const f=p.activity;
  const decisions=p.decision_summary;
  const labels={unresolved:"Unresolved",awaiting_return:"Awaiting return",returned:"Settled",disputed:"Settlement disputed"};
  return <section><h4>{p.first_utc} through {p.last_utc} UTC</h4>
    <p>Exported {p.exported_at_utc} · Journal through #{p.journal_through_seq ?? "unknown"}</p><p>{p.basis}</p>
    {p.evidence_issue && <p>Incomplete history ({p.evidence_issue.kind}). {p.evidence_issue.message}</p>}
    {p.cash_receipts.missing>0 && <p>Cash receipts unavailable for {p.cash_receipts.missing} recorded matches.</p>}
    {decisions && <section><h5>Follower result and decisions</h5>
      <Ledger rows={[["Simulated follower result",decisions.follower_result_usd===null ? "Unavailable" : dollars(decisions.follower_result_usd)],
        ["Orders with fills",decisions.filled_orders],["Orders without fills",decisions.unfilled_orders]]}/>
      <p>{decisions.result_basis}</p>
      {decisions.skipped.length>0 && <><h5>Skipped decisions</h5><ul>{decisions.skipped.map(item=>
        <li key={item.reason}>{item.reason} · {item.count}</li>)}</ul></>}{children}</section>}
    {f && <><h5>Activity during the period</h5><Ledger rows={[["Capital allocated",dollars(f.allocated_usd)],
      ["Buy notional",dollars(f.buy_gross_usd)],["Sale proceeds before fees",dollars(f.sale_gross_usd)],
      ["Fees paid",dollars(f.fees_usd)],["Settlement cash returned",dollars(f.returned_usd)],["Net cash change",dollars(f.cash_usd)]]}/></>}
    {([["Opening balances",p.opening],["Closing balances",p.closing]] as const).map(([label,b])=><Fragment key={label}><h5>{label}</h5>
      {b ? <><Ledger rows={[["Cash",dollars(b.cash_usd)],["Reserved cash",dollars(b.reserved_usd)],["Spendable cash",dollars(b.spendable_usd)],
        ["Pending intents",b.pending_intents],["Awaiting settlement",dollars(b.receivable_usd)]]}/>
        {Object.keys(b.assets).length===0 && <p>No recorded outcome holdings.</p>}
        {Object.entries(b.assets).map(([asset,h])=><section key={asset}><strong>{asset}</strong>
          <Ledger rows={[["Open shares",h.open_units],["Historical purchase cost",dollars(h.purchase_cost_usd)],
            ["Cumulative fees",dollars(h.fees_usd)],["Settlement",labels[h.settlement]],["Receivable",dollars(h.receivable_usd)],
            ["Cash returned",dollars(h.returned_usd)]]}/></section>)}</> : <p>Unavailable from the recorded evidence.</p>}</Fragment>)}
    <Coverage coverage={p.observation_coverage}/><p>{p.corrections}</p></section>;
}

export function RunPeriod({id,source,day}:{id:string;source:"public"|"replay";day:string}) {
  const [first,setFirst]=useState(day), [last,setLast]=useState(day);
  const [receipt,setReceipt]=useState<{data:IndependentPeriod;skips:SkippedRows}|null>(null);
  const [page,setPage]=useState(0), [url,setUrl]=useState("");
  const data=receipt?.data;
  const [status,setStatus]=useState(""), [pending,setPending]=useState(false);
  const read=useRef<AbortController|null>(null);
  useEffect(()=>()=>read.current?.abort(),[]);
  useEffect(()=>{
    if (!data) return;
    const blob=URL.createObjectURL(new Blob([JSON.stringify(data)],{type:"application/json"}));
    setUrl(blob);return ()=>URL.revokeObjectURL(blob);
  },[data]);
  function change() {
    read.current?.abort();setPending(false);
    setStatus(data ? "Showing the last report. Submit the dates to update it." : "");
  }
  async function submit() {
    if (first>last) {setStatus("Choose an end date on or after the first date.");return}
    read.current?.abort();const controller=new AbortController();read.current=controller;
    setPending(true);setStatus("Reading period evidence…");
    try {
      const value=await api("run-export?"+new URLSearchParams({run:id,from:first,through:last}),undefined,controller.signal);
      if (!isIndependentPeriod(value))
        throw new Error("The returned report does not match this run and UTC range.");
      const skips=periodSkips(value,id,source,first,last);
      if (!controller.signal.aborted) {
        setReceipt({data:value,skips});setPage(0);setStatus("Report ready. All amounts are simulated USD.");
      }
    } catch (e) {
      if (!controller.signal.aborted) setStatus((e instanceof Error ? e.message : "Report unavailable.")+
        (data ? " The previous report is still available." : " Try again."));
    } finally {if (!controller.signal.aborted) setPending(false);}
  }
  return <details><summary>Inspect or download a UTC date range</summary>
    <form onSubmit={e=>{e.preventDefault();void submit();}}><div className="forward-pair">
      <label>First UTC date<input type="date" required min="1970-01-01" max="2099-12-31" value={first}
        onChange={e=>{setFirst(e.target.value);change()}}/></label>
      <label>Last UTC date<input type="date" required min="1970-01-01" max="2099-12-31" value={last}
        onChange={e=>{setLast(e.target.value);change()}}/></label></div>
      <button disabled={pending}>Show period evidence</button></form>
    <p role="status">{status}</p>{data && <>{url && <a href={url} download={"polysia-shadow-"+id+"-"+data.period.first_utc+"-"+data.period.last_utc+".json"}>Download this period report</a>}
      <Statement period={data.period}><SkippedJournal rows={receipt.skips} page={page} setPage={setPage}/></Statement></>}</details>;
}
