import {useEffect, useRef, useState} from "react";
import {isWalletOverview} from "./generated/validate.cjs";
import {Button} from "./components/ui/button";
import {message, temporary, type Overview, type Wallet} from "./wallet-api";
import {workspaceJson, WorkspaceRequestError} from "./workspace-request";

function stamp(value:string) {
  return new Date(value).toISOString().replace("T"," ").replace(/\.\d{3}Z$/," UTC");
}

export function WalletList({wallets,selected,onSelect,onMembers,listError}:{wallets:Wallet[];selected:string|null;
  onSelect:(wallet:Wallet)=>void;onMembers:(wallets:Wallet[])=>void;listError:boolean}) {
  const [overview,setOverview] = useState<Overview|null>(null);
  const [expired,setExpired] = useState(false);
  const [notice,setNotice] = useState("");
  const [pending,setPending] = useState(false);
  const expiry = useRef<number|null>(null);
  const active = useRef<AbortController|null>(null);
  const refresh = useRef<HTMLButtonElement>(null);
  const historical = expired || listError;
  useEffect(()=>{
    function check(){if (expiry.current !== null && Date.now() >= expiry.current) setExpired(true);}
    const timer = expiry.current !== null ? setTimeout(check,Math.max(0,expiry.current-Date.now())) : undefined;
    window.addEventListener("pageshow",check); document.addEventListener("visibilitychange",check);
    return ()=>{clearTimeout(timer);window.removeEventListener("pageshow",check);document.removeEventListener("visibilitychange",check)};
  },[overview]);
  useEffect(()=>()=>active.current?.abort(),[]);

  async function read(page=overview?.page ?? 1) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setPending(true);setNotice("");
    const start = Date.now();
    const groupControl = document.activeElement;
    try {
      const result = await workspaceJson<unknown>("watched?overview=1"+(page>1?"&page="+page:""),{signal:controller.signal});
      if (controller.signal.aborted) return;
      if (!isWalletOverview(result) || result.page > result.pages || result.wallet_count !== result.wallets.length
          || result.fresh_count !== result.wallets.filter(row=>row.status==="fresh").length
          || result.complete !== (result.wallet_count>0 && result.fresh_count===result.wallet_count)
          || (result.subtotal_usdc === null) !== (result.fresh_count === 0)
          || ![result.read_at,result.oldest_observed_at,result.newest_observed_at,...result.wallets.map(w=>w.observed_at)]
            .every(value=>value == null || Number.isFinite(Date.parse(value)))) throw new WorkspaceRequestError("The returned valuation could not be verified.",502);
      const old = new Map(overview?.wallets.map(row=>[row.id,row]));
      result.wallets = result.wallets.map(row=>{
        const last = old.get(row.id);
        return row.status === "unavailable" && last?.address === row.address && last.usdc != null
          ? {...row,status:"stale",usdc:last.usdc,observed_at:last.observed_at} : row;
      });
      expiry.current = result.oldest_observed_at ? start+Date.parse(result.oldest_observed_at)+result.fresh_seconds*1000-Date.parse(result.read_at) : null;
      setExpired(expiry.current !== null && Date.now() >= expiry.current);
      onMembers(result.wallets);setOverview(result);
      if (groupControl?.matches("[data-group]")) requestAnimationFrame(()=>{
        if (!groupControl.isConnected && document.activeElement === document.body) refresh.current?.focus();
      });
    } catch (error) {
      if (controller.signal.aborted) return;
      if (!temporary(error)) setOverview(null);
      setExpired(true);setNotice(message(error));
    } finally {active.current = null;if (!controller.signal.aborted) setPending(false);}
  }
  return <>
    <div id="wallet-list">
      {wallets.map(wallet=>{
        const row = overview?.wallets.find(row=>row.id === wallet.id && row.address === wallet.address);
        return <div key={wallet.id} className="list-item" data-selected={selected === wallet.id}>
          <div><button type="button" className="wallet-choice" aria-pressed={selected === wallet.id} onClick={()=>onSelect(wallet)}>{wallet.label}</button>
            <code title={wallet.address}>{wallet.address.slice(0,6)}…{wallet.address.slice(-4)}</code></div>
          {row && <div className="row-value">{row.usdc != null && row.observed_at ? <>
              <strong>{row.usdc} USDC</strong><small>{row.status === "stale" || historical ? "Last available" : "Read"} · {stamp(row.observed_at)}</small>
            </> : <small>{row.status === "incompatible" ? "Provider value unverified" : row.status === "deferred" ? "Outside this read" : "Temporarily unavailable"}</small>}</div>}
        </div>;
      })}
    </div>
    {wallets.length>0 && <section className="wallet-overview">
      <h3>Watchlist value</h3>
      <p className="scope">Compare Predictions positions across watched wallets. Cash, equity and profit are unavailable from this measure.</p>
      <div id="overview-value" aria-live="polite">
        {overview && <>
          <strong>{overview.subtotal_usdc == null ? "Position value unavailable" : (historical ? "Last report · " : "")
            +(overview.complete ? "Total" : "Partial")+" public position value · "+overview.subtotal_usdc+" USDC"}</strong>
          <p>{overview.fresh_count} of {overview.wallet_count} wallets covered at {stamp(overview.read_at)}.</p>
          {overview.oldest_observed_at && <small>Provider reads {stamp(overview.oldest_observed_at)}{overview.newest_observed_at && overview.newest_observed_at !== overview.oldest_observed_at && " to "+stamp(overview.newest_observed_at)}.</small>}
          {(overview.pages ?? 1)>1 && <p>Group {overview.page} of {overview.pages} · up to {overview.limit} wallets per read, in address order. Other groups contribute while their readings are fresh.</p>}
        </>}
        {notice && <p>{notice}</p>}
      </div>
      <div className="actions">
        {(overview?.page ?? 1)>1 && <Button data-group variant="outline" disabled={pending||listError} onClick={()=>void read(overview!.page!-1)}>Previous group</Button>}
        <Button id="overview-refresh" ref={refresh} variant="outline" disabled={pending||listError} onClick={()=>void read()}>
          {pending ? "Reading position values…" : overview ? "Refresh position values" : "Read position values"}</Button>
        {(overview?.page ?? 1)<(overview?.pages ?? 1) && <Button data-group variant="outline" disabled={pending||listError} onClick={()=>void read(overview!.page!+1)}>Next group</Button>}
      </div>
    </section>}
  </>;
}
