import {useMemo} from "react";
import {createColumnHelper,tableFeatures,useTable} from "@tanstack/react-table";
import type {ResearchBoard} from "./generated/types";
import {addressName,amount,type Row} from "./research-api";
import {WalletMark} from "./wallet-mark";
import {amountSign,signedAmount} from "./display-format";

const features=tableFeatures({});
const column=createColumnHelper<typeof features,Row>();
type Props={
  bookmarks:ReadonlySet<string>; rows:Row[]; definitions:ResearchBoard["definitions"]; selected:string[]; active?:string;
  change:(address:string)=>void; inspect:(address:string)=>void; href:(address:string)=>string;
};

export function BoardTable({bookmarks,rows,definitions,selected,active,change,inspect,href}:Props) {
  // Projection is for drawing only. The adjacent number retains the exact provider decimal.
  const scale=useMemo(()=>{
    let low=0,high=0;
    for(const row of rows){
      if(row.pnl===null) continue;
      const value=Number(row.pnl);
      if(Number.isFinite(value)){low=Math.min(low,value);high=Math.max(high,value)}
    }
    return {low,span:high-low};
  },[rows]);
  const columns=useMemo(()=>column.columns([
    column.accessor("rank",{header:"Rank",cell:({getValue})=>getValue() ?? "Unranked"}),
    column.accessor("name",{header:"Trader",cell:({row})=>{
      const trader=row.original;
      return <><div className="trader-identity"><WalletMark address={trader.address}/><a className="trader-link" id={"standing-"+trader.address} href={href(trader.address)}
        onClick={event=>{
          if(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button!==0)return;
          event.preventDefault();inspect(trader.address);
        }}>{addressName(trader)}{trader.name && trader.name.toLowerCase()!==trader.address && <small>{trader.address.slice(0,8)}…{trader.address.slice(-6)}</small>}{bookmarks.has(trader.address) && <small>Saved</small>}</a></div>
        <span className="mobile-pnl" data-sign={amountSign(trader.pnl)}><bdi dir="ltr">{signedAmount(trader.pnl)} {definitions.pnl.unit}</bdi></span></>;
    }}),
    column.accessor("pnl",{header:()=><div className="rank-reading"><span className="rank-scale-label">Relative PnL</span><span>PnL · {definitions.pnl.unit}</span></div>,cell:({getValue})=>{
      const value=getValue();
      const number=Number(value),span=scale.span;
      return <div className="rank-reading"><span className="rank-track" aria-hidden="true">
        <i className="rank-zero" style={{left:(span ? -scale.low/span*100 : 0)+"%"}}/>
        {value!=null && span>0 && Number.isFinite(number) && <i className="rank-fill" data-sign={amountSign(value)}
          style={{left:(Math.min(0,number)-scale.low)/span*100+"%",width:Math.abs(number)/span*100+"%"}}/>}
        </span><span dir="ltr" className="pnl-number" data-sign={amountSign(value)}>{signedAmount(value)}</span></div>;
    }}),
    column.accessor("volume",{header:"Volume · "+definitions.volume.unit,cell:({getValue})=>amount(getValue())}),
    column.display({id:"compare",header:"Compare",cell:({row})=><label className="check-target"><input type="checkbox" aria-label={"Compare "+addressName(row.original)} checked={selected.includes(row.original.address)} disabled={!selected.includes(row.original.address) && selected.length>=3} onChange={()=>change(row.original.address)}/></label>}),
  ]),[bookmarks,definitions,selected,change,href,inspect,scale]);
  const table=useTable({features,columns,data:rows,getRowId:r=>r.address});
  return <div className="scroll-table" role="region" aria-label="Ranked traders" tabIndex={0}><table className="leader-table"><thead>{table.getHeaderGroups().map(group=><tr key={group.id}>{group.headers.map(h=><th key={h.id} className={"col-"+h.column.id} scope="col"><table.FlexRender header={h}/></th>)}</tr>)}</thead><tbody>
    {table.getRowModel().rows.map(row=><tr key={row.id} data-active={row.id===active} data-selected={selected.includes(row.id)}>{row.getAllCells().map(cell=><td className={"col-"+cell.column.id} key={cell.id}><table.FlexRender cell={cell}/></td>)}</tr>)}</tbody></table></div>;
}
