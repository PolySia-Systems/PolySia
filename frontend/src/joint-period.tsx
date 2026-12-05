import {useEffect,useState} from "react";
import {useMutation} from "@tanstack/react-query";
import {Button} from "./components/ui/button";
import {Navigation} from "./navigation";
import {api,isAccountId} from "./joint-forward-api";
import {isJointPeriodReport} from "./generated/validate.cjs";
import type {JointPeriodReport} from "./generated/types";
import "./joint-forward.css";

type Period = JointPeriodReport["period"];
type Balance = NonNullable<Period["closing"]>;
const unknown="Unavailable";
const dateText=(value:number)=>new Date(value).toISOString().slice(0,19).replace("T"," ")+" UTC";
const usd=(value:string|null|undefined)=>value==null ? unknown : value+" USD";
const phase:Record<string,string>={unresolved:"Unresolved",awaiting_return:"Awaiting return",returned:"Settled",disputed:"Settlement disputed"};

function validDay(day:string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day<"1970-01-01" || day>"2099-12-31") return false;
  const parsed=new Date(day+"T00:00:00Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0,10)===day;
}

// Reconciled projections require a value for every reported financial fact.
function hasUnknownFact(value:unknown):boolean {
  return value===null || (typeof value==="object" && Object.values(value).some(hasUnknownFact));
}

function verifyPeriod(report:JointPeriodReport,previous:JointPeriodReport|null) {
  const {period,revisions}=report;
  const members=Object.keys(revisions);
  const sameMembers=(map:object)=>Object.keys(map).length===members.length && members.every(id=>Object.hasOwn(map,id));
  const projections=[period.opening,period.closing,period.activity];
  if (!sameMembers(report.member_names) || projections.some(row=>row && !sameMembers(row.members)) ||
      period.decisions.some(row=>row.member!==null && !Object.hasOwn(revisions,row.member)))
    throw new Error("The period allocations do not match the saved strategy revisions.");
  if (previous && (previous.policy.snapshot_sha256!==report.policy.snapshot_sha256 ||
      members.some(id=>revisions[id]!==previous.revisions[id])))
    throw new Error("The frozen strategy revisions or account policy changed between period reports.");
  const start=Date.parse(period.from+"T00:00:00Z");
  const stop=Date.parse(period.through+"T00:00:00Z")+86400000;
  const invalidDecision=period.decisions.some((row,index)=>
    row.occurred_ms>period.as_of_ms || row.occurred_ms<start || row.occurred_ms>=stop ||
    (index>0 && (row.sequence<=period.decisions[index-1].sequence ||
      row.occurred_ms<period.decisions[index-1].occurred_ms)));
  if (invalidDecision || period.end_exclusive_ms!==stop ||
      (period.status==="reconciled" && (period.as_of_ms<start || !report.policy.snapshot_sha256 || projections.some(hasUnknownFact))) ||
      (period.status==="incomplete" && (!period.limitations.length || projections.some(row=>row!==null))))
    throw new Error("The period status and its available financial evidence disagree.");
}

function Statement({opening,closing}:{opening:Balance|null;closing:Balance|null}) {
  const rows=[["Cash","cash_usd"],["Spendable","spendable_usd"],["Reserved","reserved_usd"],
    ["Awaiting settlement","receivable_usd"],["Cumulative fees","fees_usd"]] as const;
  return <section className="forward-panel"><h2>Account balances</h2>
    <table className="period-table"><thead><tr><th scope="col">Balance</th><th scope="col">Opening</th><th scope="col">Closing</th></tr></thead>
      <tbody>{rows.map(([label,key])=><tr key={key}><th scope="row">{label}</th>
        <td>{usd(opening?.[key])}</td><td>{usd(closing?.[key])}</td></tr>)}
        <tr><th scope="row">Pending orders</th><td>{opening?.pending_intents ?? unknown}</td><td>{closing?.pending_intents ?? unknown}</td></tr>
      </tbody></table>
  </section>;
}

function Member({id,name,period}:{id:string;name:string;period:Period}) {
  const opening=period.opening?.members[id], closing=period.closing?.members[id];
  const flows=period.activity?.members[id];
  const assets=Array.from(new Set([...Object.keys(opening?.assets || {}),...Object.keys(closing?.assets || {})]));
  return <section className="forward-panel"><h3>{name}</h3><small>{id}</small>
    <dl className="forward-ledger">
      <div><dt>Opening allocation</dt><dd>{usd(opening?.available_usd)}</dd></div>
      <div><dt>Closing allocation</dt><dd>{usd(closing?.available_usd)}</dd></div>
      <div><dt>Reserved at close</dt><dd>{usd(closing?.reserved_usd)}</dd></div>
      <div><dt>Purchases</dt><dd>{usd(flows?.buy_gross_usd)}</dd></div>
      <div><dt>Sales</dt><dd>{usd(flows?.sale_gross_usd)}</dd></div>
      <div><dt>Fees in period</dt><dd>{usd(flows?.fees_usd)}</dd></div>
      <div><dt>Settlement cash returned</dt><dd>{usd(flows?.returned_usd)}</dd></div>
    </dl>
    {assets.length===0 && <p>{closing ? "No outcome holdings recorded at either boundary." : "Closing holdings unavailable."}</p>}
    {assets.map(asset=>{
      const first=opening?.assets[asset],last=closing?.assets[asset];
      return <details key={asset} className="forward-details"><summary>Outcome {asset}</summary>
        <dl className="forward-ledger">
          <div><dt>Opening shares</dt><dd>{first===undefined && opening ? "No recorded holding" : first?.open_units ?? unknown}</dd></div>
          <div><dt>Closing shares</dt><dd>{last===undefined && closing ? "No recorded holding" : last?.open_units ?? unknown}</dd></div>
          <div><dt>Purchase cost at close</dt><dd>{usd(last?.purchase_cost_usd)}</dd></div>
          <div><dt>Settlement at close</dt><dd>{phase[last?.settlement ?? ""] ?? unknown}</dd></div>
          <div><dt>Receivable at close</dt><dd>{usd(last?.receivable_usd)}</dd></div>
          <div><dt>Cash returned to date</dt><dd>{usd(last?.returned_usd)}</dd></div>
        </dl></details>;
    })}
  </section>;
}

function Result({data}:{data:JointPeriodReport}) {
  const {period}=data;
  const [download,setDownload]=useState("");
  const exportable=period.status==="reconciled" || period.as_of_ms<Date.parse(period.from+"T00:00:00Z");
  useEffect(()=>{
    const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:"application/json"}));
    setDownload(url);
    return ()=>URL.revokeObjectURL(url);
  },[data]);
  return <div aria-label="Period results">
    <h2>{period.from} through {period.through} UTC</h2>
    <p>{period.status==="reconciled" ? "Reconciled from the simulated account." : "Some period evidence is incomplete."}
      {" "}As of {dateText(period.as_of_ms)}.</p>
    {period.limitations.map((text,index)=><p key={index} className="forward-warning">{text}</p>)}
    <div className="forward-columns equal"><Statement opening={period.opening} closing={period.closing}/>
      <section className="forward-panel"><h2>Cash activity</h2>
        <dl className="forward-ledger">{([["Purchases","buy_gross_usd"],["Sales","sale_gross_usd"],
          ["Fees paid","fees_usd"],["Settlement cash returned","returned_usd"]] as const).map(([label,key])=>
          <div key={key}><dt>{label}</dt><dd>{usd(period.activity?.[key])}</dd></div>)}</dl>
        <p>Open shares are unmarked. Cash activity alone cannot establish total return.</p>
      </section></div>
    <h2>Strategy allocations</h2><div className="forward-columns equal">
      {Object.entries(data.member_names).map(([id,name])=><Member key={id} id={id} name={name} period={period}/>)}
    </div><p>{period.time_basis}</p>
    {exportable && download && <a href={download} download={"shared-"+data.shared_account_id+"-"+period.from+"-"+period.through+".json"}>Download this period report</a>}
  </div>;
}

export function JointPeriod() {
  const params=new URLSearchParams(location.search);
  const forward=params.has("forward");
  const id=params.get(forward ? "forward" : "replay") ?? "";
  const day=params.get("day") ?? "";
  const initial=validDay(day) ? day : new Date().toISOString().slice(0,10);
  const [first,setFirst]=useState(initial),[last,setLast]=useState(initial);
  const [shown,setShown]=useState<JointPeriodReport|null>(null);
  const [inputError,setInputError]=useState("");
  const account=isAccountId(id) && !(params.has("replay") && forward);
  const read=useMutation({mutationFn:async (dates:{from:string;through:string})=>{
    const params=new URLSearchParams({shared_account_id:id,...dates});
    const result=await api("joint-period?"+params);
    if (!isJointPeriodReport(result) || result.shared_account_id!==id || result.period.from!==dates.from ||
        result.period.through!==dates.through || result.mode!==(forward ? "joint_shadow_forward" : "joint_shadow_replay"))
      throw new Error("Could not verify the account and dates in the period report.");
    verifyPeriod(result,shown);
    return result;
  },onSuccess:setShown,retry:false});
  return <><Navigation area="shadow"/><main id="content" className="frame forward-workspace">
    <a href={account ? "/joint-shadow?"+new URLSearchParams({[forward ? "forward" : "replay"]:id}) : "/#runs"}>
      {account ? "Back to shared "+(forward ? "account" : "replay") : "Back to Shadow runs"}</a>
    <h1>Shared account period report</h1>
    {!account ? <p role="alert">Open a saved shared account or replay to choose a reporting period.</p> : <>
      <p>{forward ? "Public Shadow account" : "Recorded Shadow replay"} · {id}</p>
      <form className="forward-panel period-filters" onSubmit={e=>{
        e.preventDefault();
        if (read.isPending) return;
        if (!validDay(first) || !validDay(last) || last<first) {setInputError("Choose valid UTC dates in chronological order.");return;}
        setInputError("");read.mutate({from:first,through:last});
      }}>
        <label>First UTC date<input type="date" required disabled={read.isPending} min="1970-01-01" max="2099-12-31" value={first} onChange={e=>setFirst(e.target.value)}/></label>
        <label>Last UTC date<input type="date" required disabled={read.isPending} min={first || "1970-01-01"} max="2099-12-31" value={last} onChange={e=>setLast(e.target.value)}/></label>
        <Button type="submit" disabled={read.isPending}>Show period report</Button>
      </form>
      {read.isPending && <p role="status">Reading the selected period…</p>}
      {(inputError || read.isError) && <p role="alert" className="forward-warning">{inputError || read.error?.message}
        {shown && " The last verified report and its download are still available."}</p>}
      {shown && <Result key={shown.version+shown.period.from+shown.period.through+shown.period.as_of_ms} data={shown}/>}
    </>}
  </main></>;
}
