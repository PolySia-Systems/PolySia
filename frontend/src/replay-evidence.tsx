import type {JointReplayReport as Report} from "./generated/types";
import {Ledger,utc} from "./run-evidence";

// The replay journal stores Python Decimal strings. Expand small payouts without rounding.
function plainDecimal(value:string) {
  const [mantissa,exponent]=value.split("E-");
  if (exponent===undefined) return mantissa;
  const [whole,fraction=""]=mantissa.replace(/^-/,"").split(".");
  const digits=whole+fraction;
  const point=whole.length-Number(exponent);
  const expanded=point<=0 ? "0."+"0".repeat(-point)+digits : digits.slice(0,point)+"."+digits.slice(point);
  return (mantissa.startsWith("-") ? "-" : "")+expanded;
}
export const usd=(v:string|undefined)=>v===undefined ? "Unknown" : "$"+plainDecimal(v).replace(/(\.\d*?[1-9])0+$|\.0+$/,"$1");
export const windowText=(w:{count:number;first_ms:number;last_ms:number})=>
  w.count+(w.count===1 ? " observation · " : " observations · ")+utc(w.first_ms)+(w.last_ms!==w.first_ms ? " – "+utc(w.last_ms) : "");
export const sourceLabel=(s:string)=>s==="public" ? "Recorded public observations" : "Recorded replay inputs";
function eventText(j:Report["state"]["journal"][number],r:Report) {
  const name=j.member && r.config.members[j.member]?.name;
  const title=j.kind==="unsent_entry_suppressed" ? "Unsubmitted entry suppressed" : j.kind.replaceAll("_"," ");
  const parts=[title,name,j.source_id];
  if (j.kind==="matched") {
    parts.push(j.result?.fills.map(f=>f.size+" shares at "+usd(f.price)).join(", ") || "0 fills",
      "Fee "+usd(j.fee_usd),"Cash "+usd(j.cash_after_usd),j.order?.side==="SELL" ?
        "Bid shares left "+(j.bid_after ?? "unknown") : "Ask shares left "+(j.ask_after ?? "unknown"));
  } else if (j.kind==="capital_return") parts.push(j.asset,usd(j.returned_usd)+" returned to shared cash");
  return parts.filter(Boolean).join(" | ");
}

export function ReplayEvidence({r,blocked,control}:{r:Report;blocked:boolean;control:(action:string,member?:string)=>void}) {
  const s=r.state,c=r.config, origin=r.request.recorded;
  return <><p id="identity" className="wallet">{r.shared_account_id}</p><p id="phase">
    {s.restore_hold ? "Restored replay held" : r.finished ? "Replay finished" : "Replay in progress"} | Decision {s.cursor} of {c.schedule.length} | {utc(s.clock_ms)}
    {s.pending && " | Pending "+s.pending.order.side+" for "+c.members[s.pending.member].name+", "+s.pending.order.size+" shares at "+usd(s.pending.order.limit)}</p>
    <Ledger rows={[["Starting cash",usd(r.request.starting_cash_usd)],["Shared cash",usd(s.cash_usd)],["Reserved",usd(r.reserved_usd)],
      ["Spendable",usd(r.shared_spendable_usd)],["Fees paid",usd(s.fees_usd)]]}/>
    <h3>Strategy allocations</h3><div id="members">{Object.entries(c.members).map(([id,m])=>{
      const a=s.members[id];return <section key={id}><h4>{m.name} (revision {m.revision})</h4>
        <p>{a.paused ? "Entries paused" : "Entries enabled"} · {m.policy==="exit_on_later_sale" ? "Exit on a later observed sale" : "Hold through resolution"}</p>
        <Ledger rows={[["Fixed entry",usd(m.entry_usd)],["Budget",usd(m.budget_usd)],["Available allocation",usd(a.available_usd)],["Fees",usd(a.fees_usd)]]}/>
        {Object.entries(a.lots).map(([asset,lot])=>{
          let summary=asset+": "+lot.shares+" open shares";
          if (lot.returned_ms!==undefined) {
            const post=s.journal.find(j=>j.kind==="capital_return" && j.member===id && j.asset===asset);
            summary="Settled "+asset+": "+(post ? usd(post.returned_usd)+" returned to shared cash" : "returned amount unavailable");
          } else if (lot.payout!==undefined) summary=/^0(?:\.0+)?$/.test(lot.payout) ? asset+" resolved with zero payout" :
            asset+" resolved: "+usd(lot.receivable_usd)+" awaiting settlement";
          return <p key={asset}>{summary} | Historical purchase cost {usd(lot.cost_basis_usd)}</p>;
        })}
        <details><summary>Draft and leader identifiers</summary><p>Draft {id}</p><p>Leader {m.leader}</p></details>
        {!r.finished && <button disabled={blocked || s.restore_hold} aria-label={(a.paused ? "Resume" : "Pause")+" entries for "+m.name}
          onClick={()=>control(a.paused ? "resume" : "pause",id)}>{a.paused ? "Resume entries" : "Pause entries"}</button>}
      </section>})}</div>
    <h3>Decision history</h3><ol id="history" reversed>{s.journal.slice().reverse().map((j,i)=><li key={s.journal.length-i}>{eventText(j,r)}</li>)}</ol>
    <details><summary>Model and input identity</summary><p>{c.priority} Fee model: {c.fee_model}. {c.valuation}</p>
      <p id="source-origin">{origin ? sourceLabel(origin.source)+" · Run "+origin.run+" · "+windowText(origin)+". Source at selection: "+
        origin.coverage.observations+" recorded, "+origin.coverage.exclusions+" excluded, "+origin.coverage.gaps_or_conflicts+" gaps or conflicts. "+origin.coverage.scope+" "+origin.coverage.clock
        : "Caller-supplied replay observations."}</p><p>{c.evidence_model} | SHA-256 {c.snapshot_sha256}</p></details>
    <a href={"/joint-period?"+new URLSearchParams({replay:r.shared_account_id,day:utc(s.clock_ms).slice(0,10)})}>View UTC period report</a> ·{" "}
    <a href={"/api/joint-report?shared_account_id="+r.shared_account_id} download={"polysia-shared-"+r.shared_account_id+".json"}>Download full replay evidence</a></>;
}
