import {useState,type CSSProperties} from "react";
import {ChartColumn} from "lucide-react";
import {addressName,amount,type Row} from "./research-api";
import {signedAmount} from "./display-format";

type Props={rows:Row[];unit:string;scopeLabel:string;meaning:string;active?:string;onInspect:(address:string)=>void};
const limit=12;

export function RankDistribution({rows,unit,scopeLabel,meaning,active,onInspect}:Props) {
  const [pointer,setPointer]=useState<string|null>(null);
  const sample=rows.slice(0,limit);
  const known=sample.filter(row=>row.pnl!==null && Number.isFinite(Number(row.pnl)));
  if(!known.length) return <section className="distribution" aria-labelledby="distribution-title">
    <header className="card-title"><ChartColumn aria-hidden="true"/><h2 id="distribution-title">PnL by ranking</h2></header>
    <p className="chart-caption">No PnL was reported for the first {sample.length} loaded traders. Their ranks and available volumes remain in the table.</p>
  </section>;
  const min=known.reduce((a,b)=>Number(a.pnl)<Number(b.pnl)?a:b);
  const max=known.reduce((a,b)=>Number(a.pnl)>Number(b.pnl)?a:b);
  const lo=Math.min(0,Number(min.pnl)),hi=Math.max(0,Number(max.pnl)),span=hi-lo;
  const baseline=span ? -lo/span*100 : 0;
  const readout=sample.find(row=>row.address===pointer) ?? sample.find(row=>row.address===active) ?? known[0];
  return <section className="distribution" aria-labelledby="distribution-title">
    <header className="card-title"><ChartColumn aria-hidden="true"/><h2 id="distribution-title">PnL by ranking</h2></header>
    <p className="chart-caption">{scopeLabel} · First {sample.length} loaded · {unit}</p>
    <div className="point-reading"><span>Rank {readout.rank??"unavailable"} · {addressName(readout)}</span>
      <strong dir="ltr">{signedAmount(readout.pnl)} <small>{unit}</small></strong></div>
    <div className="distribution-plot" onMouseLeave={()=>setPointer(null)} onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget))setPointer(null)}} style={{"--zero":baseline+"%"} as CSSProperties}>
      <div aria-hidden="true" className="distribution-zero"/>
      {sample.map(row=>{
        const value=row.pnl===null ? NaN : Number(row.pnl);
        const size=span && Number.isFinite(value) ? Math.abs(value)/span*100 : 0;
        return <button type="button" className="distribution-point" key={row.address}
          aria-label={"Inspect "+addressName(row)+" · Rank "+(row.rank??"unavailable")+" · "+signedAmount(row.pnl)+" "+unit}
          data-empty={!Number.isFinite(value)} data-active={readout.address===row.address}
          onFocus={()=>setPointer(row.address)} onMouseEnter={()=>setPointer(row.address)} onClick={()=>onInspect(row.address)}>
          {Number.isFinite(value) && <i aria-hidden="true" data-negative={value<0} style={{height:size+"%",bottom:(value<0 ? baseline-size : baseline)+"%"}}/>}
        </button>;
      })}
    </div>
    <div className="plot-ranks" aria-hidden="true"><span>Rank {sample[0].rank??"—"}</span><span>Rank {sample.at(-1)?.rank??"—"}</span></div>
    <div className="plot-range"><p>{meaning}</p>Scale · {amount(lo===0?"0":min.pnl)} to {amount(hi===0?"0":max.pnl)} {unit}</div>

  </section>;
}
