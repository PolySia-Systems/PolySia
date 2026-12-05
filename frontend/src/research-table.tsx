import {useMemo} from "react";
import {createColumnHelper,tableFeatures,useTable} from "@tanstack/react-table";
import type {ResearchBoard} from "./generated/types";
import {addressName,amount,type Row} from "./research-api";
const features=tableFeatures({});
const column=createColumnHelper<typeof features,Row>();
export function BoardTable({rows,definitions,selected,change,href}:{rows:Row[];definitions:ResearchBoard["definitions"];selected:string[];change:(address:string)=>void;href:(address:string)=>string}) {
  const columns=useMemo(()=>column.columns([
    column.accessor("rank",{header:"Rank",cell:({getValue})=>getValue() ?? "Unranked"}),
    column.accessor("name",{header:"Trader",cell:({row})=><a className="trader-link" href={href(row.original.address)}>{addressName(row.original)}<small>{row.original.address.slice(0,8)}…{row.original.address.slice(-6)}</small></a>}),
    column.accessor("pnl",{header:"PnL · "+definitions.pnl.unit,cell:({getValue})=><span className={getValue()?.startsWith("-") ? "loss" : getValue() && Number(getValue())>0 ? "gain" : ""}>{amount(getValue())}</span>}),
    column.accessor("volume",{header:"Volume · "+definitions.volume.unit,cell:({getValue})=>amount(getValue())}),
    column.display({id:"compare",header:"Compare",cell:({row})=><label className="check-target"><input type="checkbox" aria-label={"Compare "+addressName(row.original)} checked={selected.includes(row.original.address)} disabled={!selected.includes(row.original.address) && selected.length>=3} onChange={()=>change(row.original.address)}/></label>}),
  ]),[definitions,selected,change,href]);
  const table=useTable({features,columns,data:rows,getRowId:r=>r.address});
  return <div className="scroll-table" role="region" aria-label="Ranked traders" tabIndex={0}><table className="leader-table"><thead>{table.getHeaderGroups().map(group=><tr key={group.id}>{group.headers.map(h=><th key={h.id} scope="col"><table.FlexRender header={h}/></th>)}</tr>)}</thead><tbody>
    {table.getRowModel().rows.map(row=><tr key={row.id} data-selected={selected.includes(row.id)}>{row.getAllCells().map(cell=><td key={cell.id}><table.FlexRender cell={cell}/></td>)}</tr>)}</tbody></table></div>;
}
