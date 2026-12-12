import {useEffect, useRef, useState} from "react";
import type {WalletPositionPage} from "./generated/types";
import {acceptsPage, source, type Wallet} from "./wallet-api";
import {workspaceJson, WorkspaceRequestError} from "./workspace-request";
import {Button} from "./components/ui/button";
import {WalletMarketRules} from "./wallet-market-rules";

type Destination = {index:number; cursor:string|null};
export function Positions({wallet,first,disabled,onRemoved}:{wallet:Wallet;first:WalletPositionPage;disabled:boolean;onRemoved:()=>void}) {
  const [page,setPage] = useState(first);
  const [history,setHistory] = useState<(string|null)[]>([null]);
  const [pending,setPending] = useState(false);
  const [notice,setNotice] = useState("");
  const [retry,setRetry] = useState<Destination|null>(null);
  const [restart,setRestart] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const active = useRef<AbortController|null>(null);
  useEffect(()=>()=>active.current?.abort(),[]);
  const index = history.length - 1;
  async function read(target:Destination) {
    if (active.current || disabled) return;
    const request = new AbortController();
    active.current = request;
    setPending(true);
    heading.current?.focus();
    setNotice("Reading position page "+(target.index+1)+"…");
    try {
      const params = new URLSearchParams({id:wallet.id});
      if (target.cursor) params.set("cursor",target.cursor);
      const result = await workspaceJson<unknown>("watch-positions?"+params,{signal:request.signal});
      if (request.signal.aborted) return;
      const path = [...history.slice(0,target.index),target.cursor];
      if (!acceptsPage(result,wallet,target.cursor) || (result.next_cursor && path.includes(result.next_cursor)))
        throw new WorkspaceRequestError("Invalid position page.",502);
      setHistory(path); setPage(result); setRetry(null); setRestart(false); setNotice("");
    } catch (error) {
      if (request.signal.aborted) return;
      if (error instanceof WorkspaceRequestError && error.status === 404) {onRemoved();return;}
      const invalid = error instanceof WorkspaceRequestError && [400,409,502].includes(error.status);
      setRestart(invalid); setRetry(target);
      setNotice((invalid ? "The requested page could not be verified. Start again from page 1." :
        "Position page "+(target.index+1)+" could not be read. You can retry.")+" Showing the earlier observation for page "+(index+1)+".");
    } finally {active.current = null; if (!request.signal.aborted) setPending(false);}
  }
  const action = (label:string,index:number,cursor:string|null)=><Button variant="outline" type="button" disabled={pending || disabled}
    onClick={()=>void read({index,cursor})}>{label}</Button>;
  const count = page.items.length;
  return <section className="positions" aria-label="Open Predictions positions">
    <h3 ref={heading} tabIndex={-1}>Open Predictions positions · Page {index+1}</h3>
    <p className="scope">Polymarket shows active, non-archived markets with a 0.1-share minimum, highest current value first.</p>
    <small><time dateTime={page.observed_at}>{source(page)}</time> · {page.source}</small>
    <dl className="position-list">{page.items.map(row=><div key={row.asset_id} data-asset={row.asset_id}>
      <dt>{row.title} · {row.outcome || "Unknown outcome"}{row.status === "REDEEMABLE" && " · Redeemable"}</dt>
      <dd className="position-amount"><strong>{row.value_usdc} USDC</strong><span>{row.shares} shares</span></dd>
      <dd className="position-market"><WalletMarketRules row={row}/></dd>
    </div>)}</dl>
    <p className="scope">{count} {count===1 ? "position" : "positions"} on this page. {page.limit_reached ? "The source limit was reached. More positions may exist."
      : page.more ? "More positions are available." : !index && !count ? "No positions matched this public view." : "The source returned no further page."}
      {(index>0 || page.more) && " Positions can change between reads."}</p>
    <p role="status">{notice}</p>
    <div className="actions">{restart ? action("Return to first page",0,null) : <>
      {index>0 && action("Previous positions",index-1,history[index-1])}
      {retry ? action("Retry positions",retry.index,retry.cursor) : page.next_cursor && action("Next positions",index+1,page.next_cursor)}
    </>}</div>
  </section>;
}
