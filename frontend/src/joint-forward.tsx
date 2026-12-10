import {useEffect,useLayoutEffect,useMemo,useRef,useState} from "react";
import {useInfiniteQuery,useQuery,useQueryClient} from "@tanstack/react-query";
import {Button} from "./components/ui/button";
import {Navigation} from "./navigation";
import {accountUrl,control,createAccount,directory,drafts,readAccount,isAccountId,type Control,type CreateInput} from "./joint-forward-api";
import type {JointForwardReport,SavedDraft} from "./generated/types";
import "./joint-forward.css";

const utc=(n:number)=>new Date(n).toISOString().slice(0,19).replace("T"," ")+" UTC";
const usd=(n:string)=>n+" USD";
const errorText=(e:unknown)=>e instanceof Error ? e.message : "The request was interrupted.";

function creationKey(input:CreateInput) {
  const key="polysia-shared-forward-intent";
  const signature=JSON.stringify(input);
  const old=JSON.parse(sessionStorage.getItem(key) || "null");
  if (old?.signature===signature && isAccountId(old.id)) return old.id;
  const id=crypto.randomUUID();sessionStorage.setItem(key,JSON.stringify({id,signature}));return id;
}
function Setup() {
  const list=useInfiniteQuery({queryKey:["forward-directory"],initialPageParam:null as string|null,
    queryFn:({signal,pageParam})=>directory(pageParam,signal),getNextPageParam:page=>page.next});
  const accounts=useMemo(()=>list.data?.pages.flatMap(page=>page.accounts) || [],[list.data]);
  const focusAfterLoad=useRef<{offset:number;trigger:HTMLButtonElement}|null>(null);
  useLayoutEffect(()=>{
    const target=focusAfterLoad.current;
    if (!target || list.isFetchingNextPage) return;
    focusAfterLoad.current=null;
    const first=accounts[target.offset];
    if (first && (document.activeElement===target.trigger ||
        (!target.trigger.isConnected && document.activeElement===document.body)))
      document.getElementById("account-"+first.id)?.focus();
  },[accounts,list.isFetchingNextPage]);
  function older(trigger:HTMLButtonElement) {
    if (list.isFetching || focusAfterLoad.current) return;
    focusAfterLoad.current={offset:accounts.length,trigger};
    void list.fetchNextPage();
  }
  const options=useQuery({queryKey:["forward-drafts"],queryFn:({signal})=>drafts(signal)});
  const [picked,setPicked]=useState(["",""]);
  const [cash,setCash]=useState("");
  const [cap,setCap]=useState("");
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const locked=useRef(false);
  const choices=options.data || [];
  const selected=picked.map(id=>choices.find(d=>d.id===id));
  async function create() {
    if (locked.current) return;
    if (!selected.every((d):d is SavedDraft=>!!d) || picked[0]===picked[1]) {
      setError("Choose two different saved strategies.");return;
    }
    const input:CreateInput={drafts:selected.map(d=>[d.id,d.revision]),cash,asset_cap_usd:cap};
    locked.current=true;setBusy(true);setError("");
    try {
      const id=creationKey(input);await createAccount(id,input);
      sessionStorage.removeItem("polysia-shared-forward-intent");
      location.assign(accountUrl(id));
    } catch(e) {setError(errorText(e)+" Retry with the same settings to check the original request.");locked.current=false;setBusy(false)}
  }
  return <div className="forward-columns">
    <section className="forward-panel"><h2>Create a shared account</h2>
      <p>Two saved strategies share simulated cash and available liquidity. Both start with entries paused and public monitoring off.</p>
      <form onSubmit={e=>{e.preventDefault();void create()}}>
        {["First strategy","Second strategy"].map((label,i)=><label key={label}>{label}
          <select required disabled={busy || options.isError || choices.length<2} value={picked[i]}
            onChange={e=>{setPicked(old=>old.map((v,k)=>k===i ? e.target.value : v));setError("")}}>
            <option value="">Choose a saved strategy</option>
            {choices.map(d=><option key={d.id} value={d.id}>{d.name} · Revision {d.revision} · {d.id.slice(0,8)}</option>)}
          </select>
          {selected[i] && <small>{selected[i]?.address} · Entry {usd(selected[i]!.entry_usd)} · Budget {usd(selected[i]!.budget_usd)}</small>}
        </label>)}
        <p>Choose two strategies using “Exit on a later observed sale”. Together they can follow one or two public wallets.</p>
        <div className="forward-pair">
          <label>Shared starting cash (USD)<input required type="number" step="0.01" min="0.01" inputMode="decimal"
            disabled={busy} value={cash} onChange={e=>setCash(e.target.value)}/></label>
          <label>Per-outcome limit (USD)<input required type="number" step="0.01" min="0.01" inputMode="decimal"
            disabled={busy} value={cap} onChange={e=>setCap(e.target.value)}/></label>
        </div>
        {options.isLoading && <p role="status">Reading saved drafts…</p>}
        {options.isError && <p role="alert">{errorText(options.error)} <Button type="button" variant="outline" onClick={()=>void options.refetch()}>Retry drafts</Button></p>}
        {options.data && choices.length<2 && <p>Save two eligible strategy drafts to create an account. <a href="/saved">Open saved workspace</a></p>}
        {error && <p role="alert" className="forward-warning">{error}</p>}
        <Button type="submit" disabled={busy || options.isError || choices.length<2}>{busy ? "Creating account…" : "Create Shadow account"}</Button>
      </form>
    </section>
    <section className="forward-panel"><h2>Saved shared accounts</h2>
      {list.isLoading && <p role="status">Reading accounts…</p>}
      {list.isError && <p role="alert">{errorText(list.error)} {accounts.length ? "Previously loaded accounts are still shown." :
        <Button type="button" variant="outline" onClick={()=>void list.refetch()}>Retry directory</Button>}</p>}
      {list.isSuccess && !accounts.length && <p>No shared accounts saved yet.</p>}
      <ul>{accounts.map(a=><li key={a.id}><a id={"account-"+a.id} href={accountUrl(a.id)}>{a.names.join(" + ")}</a><small>{a.id}</small></li>)}</ul>
      {list.hasNextPage && <Button type="button" variant="outline" aria-disabled={list.isFetching}
        onClick={e=>older(e.currentTarget)}>{list.isFetchingNextPage ? "Reading older accounts…" : list.isFetchNextPageError ? "Retry older accounts" : "Load older accounts"}</Button>}
      <a href="/joint-shadow">Open recorded replays</a>
    </section></div>;
}

function Summary({entries}:{entries:[string,string][]}) {
  return <dl className="forward-ledger">{entries.map(([name,value])=><div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>;
}
function Evidence({report}:{report:JointForwardReport}) {
  const {config,state,observation_coverage:coverage}=report;
  const receipt=state.receipts.at(-1);
  return <>
    <section className="forward-panel"><h2>Public observations</h2>
      <p>{state.last_poll_ms===null ? "Awaiting the first public poll." : "Last public poll "+utc(state.last_poll_ms)+"."}
        {" "}{state.poll_count} completed polls · {coverage.recent_receipts} recent receipts available.</p>
      {coverage.earlier_unknown>0 && <p>Observation quality is unknown for {coverage.earlier_unknown} earlier completed polls.</p>}
      {coverage.partial_receipts>0 && <p>{coverage.partial_receipts} partial poll receipts recorded.</p>}
      {Object.entries(coverage.wallets).map(([wallet,gap])=><p key={wallet}>
        {Object.values(config.members).filter(m=>m.leader===wallet).map(m=>m.name).join(" + ") || wallet}
        {" · "}{gap.affected_receipts===1 ? "1 receipt with an observation gap" : gap.affected_receipts+" receipts with observation gaps"}. First {utc(gap.first_ms)}.
        {" "}Latest {utc(gap.last_ms)} · {gap.last_reason}.
      </p>)}
      {receipt && <><p>{receipt.new} new observations at {utc(receipt.received_ms)}.</p>
        {Object.entries(receipt.readers).map(([leader,read])=><div className="forward-evidence" key={leader}>
          <strong>{Object.values(config.members).filter(m=>m.leader===leader).map(m=>m.name).join(" + ") || leader}</strong>
          <p>{read.rows} rows · {read.clipped ? "Partial page" : "Page read"} · {utc(read.received_ms)}</p>
          {(receipt.issues[leader] || read.error) && <p className="forward-warning">{receipt.issues[leader] || read.error}</p>}
        </div>)}</>}
    </section>
    <section className="forward-panel"><h2>Recent decisions</h2>
      {!state.journal.length && <p>No strategy decision recorded yet.</p>}
      <ol>{state.journal.slice(-12).reverse().map((entry,i)=><li key={i}>
        <strong>{entry.kind.replaceAll("_"," ")}</strong>
        <span>{entry.member && config.members[entry.member]?.name} {entry.received_ms!==undefined && utc(entry.received_ms)}</span>
        {entry.reason && <small>{entry.reason}</small>}
        {entry.result && <small>{entry.order?.side} · {entry.result.fills.map(f=>f.size+" shares at "+usd(f.price)).join(", ") || "No fill"}{entry.fee_usd && " · Fees "+usd(entry.fee_usd)}</small>}
      </li>)}</ol>
    </section></>;
}
function Detail({id}:{id:string}) {
  const client=useQueryClient();
  const queryKey=["shared-forward",id];
  const query=useQuery({queryKey,queryFn:({signal})=>readAccount(id,signal),retry:false});
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [mustRefresh,setMustRefresh]=useState(false);
  const locked=useRef(false);
  const report=query.data;
  async function change(action:Control,member?:string) {
    if (!report || locked.current || query.isFetching || query.isError || mustRefresh) return;
    locked.current=true;setBusy(true);setError("");
    try {const next=await control(report,action,member);client.setQueryData(queryKey,next)}
    catch(e){setError(errorText(e));setMustRefresh(true)}
    finally {locked.current=false;setBusy(false)}
  }
  async function refresh() {
    if (locked.current) return;
    const result=await query.refetch();
    if (result.isSuccess) {setMustRefresh(false);setError("")}
  }
  const disabled=busy || query.isFetching || query.isError || mustRefresh;
  const state=report?.state;
  return <>
    <div className="forward-toolbar"><a href={accountUrl("")}>All shared accounts</a>
      <Button variant="outline" disabled={busy || query.isFetching} onClick={()=>void refresh()}>{query.isFetching ? "Reading account…" : "Refresh account"}</Button></div>
    {(query.isError || error) && <div role="alert" className="forward-warning">{query.isError ? errorText(query.error) : error}
      {report && " Showing the last verified account read at "+utc(query.dataUpdatedAt)+"."} Refresh the account before changing controls.</div>}
    {report && state && <>
      <section className="forward-balance"><div><h2>{state.restore_hold ? "Restored account on hold" : Object.keys(state.disputes || {}).length ? "Settlement disputed" : state.capacity_reached ? "Observation capacity reached" :
        state.supervised ? "Public monitoring enabled" : "Public monitoring off"}</h2><p>{id}</p></div>
        <p>{state.restore_hold ? "Review the allocations and pending commitments below before releasing this account."
          : !state.supervised ? "Enable monitoring to read new public activity. Each strategy requires a separate decision to resume entries."
          : "The worker checks new public activity. Stopping monitoring pauses both strategies and cancels any pending simulated buy. Existing positions stay open."}</p>
        <Summary entries={[["Shared cash",usd(state.cash_usd)],["Spendable",usd(report.shared_spendable_usd)],["Reserved",usd(report.reserved_usd)],
          ["Fees paid",usd(state.fees_usd)],["Per-outcome limit",usd(report.request.asset_cap_usd)]]}/>
        {Object.entries(state.disputes || {}).map(([asset, dispute])=><p className="forward-warning" key={asset}>
          Outcome {asset} · {dispute.reason}. New entries and this outcome’s capital return are held.
          Previously returned {usd(dispute.restricted_return_usd)}.
        </p>)}
        {state.capacity_reached && <p>{state.omitted} observations omitted. New entries are held. Monitoring can still process eligible sales and settlement.</p>}
        {state.pending && <p>Pending {state.pending.order.side} · {report.config.members[state.pending.member].name} · {state.pending.order.size} shares at {usd(state.pending.order.limit)}</p>}
        <div className="actions">{state.restore_hold ? <Button disabled={disabled} onClick={()=>void change("release")}>Release restore hold</Button> :
          <Button disabled={disabled} variant={state.supervised ? "outline" : "default"} onClick={()=>void change(state.supervised ? "unsupervise" : "supervise")}>
            {state.supervised ? "Stop monitoring and pause entries" : "Enable public monitoring"}</Button>}
          <a href={"/joint-period?"+new URLSearchParams({forward:id,
            day:new Date(state.last_poll_ms ?? report.request.start_ms).toISOString().slice(0,10)})}>View UTC period report</a>
          <a download={"shared-shadow-"+id+".json"} href={"/api/joint-report?"+new URLSearchParams({shared_account_id:id})}>Download account evidence</a></div>
      </section>
      <h2 className="forward-section-title">Strategy allocations</h2><div className="forward-columns equal">
        {Object.entries(report.config.members).map(([key,m])=>{
          const member=state.members[key];
          return <section className="forward-panel" key={key}><h3>{m.name}</h3>
            <p>Revision {m.revision} · {member.gap ? "Observation gap · Entries paused" : member.paused ? "Entries paused" : "Entries enabled"}</p>
            <small>Trading wallet {m.leader}</small>
            <Summary entries={[["Budget",usd(m.budget_usd)],["Per entry",usd(m.entry_usd)],["Available allocation",usd(member.available_usd)],["Fees",usd(member.fees_usd)]]}/>
            {!Object.keys(member.lots).length && <p>No positions recorded.</p>}
            {Object.entries(member.lots).map(([asset,lot])=><p key={asset}>{asset} · {state.disputes?.[asset] ? "Settlement disputed" : lot.returned_ms!==undefined ? "Settled" : lot.receivable_usd!==undefined ? "Awaiting return" : lot.shares+" shares"}
              {lot.receivable_usd!==undefined && lot.returned_ms===undefined && " · Receivable "+usd(lot.receivable_usd)}
              {" · Historical purchase cost "+usd(lot.cost_basis_usd)}
              {Number(lot.shares)>0 && state.exit_declines?.[m.leader]?.[asset]?.future_sale_coverage_limited &&
                " / Frequent future-dated receipts can cause distinct sales to be skipped. Keep monitoring for settlement."}
              {Number(lot.shares)>0 && (lot.exit_evidence_bytes ?? 0)>=65536 && " / Sale evidence storage reached its limit. Keep monitoring for settlement."}
              {Number(lot.shares)>0 && (lot.exit_evidence_bytes ?? 0)<65536 && lot.empty_bid && " / Last sale had no fill. Waiting for replenished bids."}</p>)}
            <Button variant="outline" aria-label={(member.paused ? "Resume entries for " : "Pause entries for ")+m.name}
              disabled={disabled || state.restore_hold || !state.supervised || (member.paused && (state.capacity_reached || Boolean(Object.keys(state.disputes || {}).length)))}
              onClick={()=>void change(member.paused ? "resume" : "pause",key)}>{member.paused ? "Resume entries" : "Pause entries"}</Button>
          </section>;
        })}
      </div>
      <div className="forward-columns equal"><Evidence report={report}/></div>
      <details className="forward-panel forward-details"><summary>Account limits and valuation</summary>
        <p>Started {utc(report.request.start_ms)} with {usd(report.request.starting_cash_usd)}.
          {" "}{report.config.reader_slots} public reader {report.config.reader_slots===1 ? "slot" : "slots"} required when monitoring is enabled.</p>
        <p>After 512 observations, entries close. Up to 64 further receipts are shared. Each held wallet and outcome can then process one sale at a time.
          New attempts close when an allocation has retained 64 KiB of further sale evidence for that outcome. Settlement checks continue while monitoring is enabled.</p>
        <p>{report.config.valuation} {report.config.fee_model}. {report.config.settlement_model}</p>
      </details>
    </>}
  </>;
}

export function JointForward() {
  const id=new URLSearchParams(location.search).get("forward") || "";
  useEffect(()=>{document.title=(id ? "Shared account" : "Shared Shadow accounts")+" · PolySia"},[id]);
  return <><Navigation area="shadow"/><main id="content" className="frame forward-workspace">
    <h1>{id ? "Shared Shadow account" : "Shared Shadow accounts"}</h1>
    {id ? <Detail id={id}/> : <Setup/>}
  </main></>;
}
