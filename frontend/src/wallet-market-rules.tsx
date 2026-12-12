import {useEffect, useRef, useState} from "react";
import {ExternalLink, X} from "lucide-react";
import "./market-rules.css";
import {Button} from "./components/ui/button";
import type {MarketRules, WalletPositionPage} from "./generated/types";
import {isMarketRules} from "./generated/isMarketRules.cjs";
import {source, temporary} from "./wallet-api";
import {workspaceJson, WorkspaceRequestError} from "./workspace-request";

type Position = Pick<WalletPositionPage["items"][number],"title"|"asset_id"|"market_identity"|"outcome">;
type Identity = NonNullable<Position["market_identity"]>;

export function WalletMarketRules({row}:{row:Position}) {
  const [open,setOpen] = useState(false);
  const identity = row.market_identity;
  if (!identity || identity.asset_id !== row.asset_id) return <small>Market identity unavailable</small>;
  return <>
    <Button variant="link" className="market-link" aria-haspopup="dialog"
      aria-label={"Market rules for "+row.title+" · "+(row.outcome ?? "Unknown outcome")} onClick={()=>setOpen(true)}>Market rules</Button>
    {open && <RulesDialog identity={identity} row={row} close={()=>setOpen(false)}/>}
  </>;
}

function RulesDialog({identity,row,close}:{identity:Identity;row:Position;close:()=>void}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [receipt,setReceipt] = useState<MarketRules|null>(null);
  const [attempt,setAttempt] = useState(0);
  const [pending,setPending] = useState(true);
  const [notice,setNotice] = useState("");
  useEffect(()=>{
    const element = dialog.current!;
    element.showModal();
    return ()=>element.close();
  },[]);
  useEffect(()=>{
    const request = new AbortController();
    async function read() {
      try {
        const result = await workspaceJson<unknown>("market-rules?"+new URLSearchParams(identity),{signal:request.signal});
        if (!isMarketRules(result) || result.slug !== identity.slug || result.condition_id !== identity.condition_id
            || result.asset_id !== identity.asset_id || (row.outcome !== null && result.outcome !== row.outcome)
            || result.source_url !== "https://gamma-api.polymarket.com/markets/slug/"+identity.slug
            || !Number.isFinite(Date.parse(result.observed_at))
            || (result.scheduled_end !== null && !Number.isFinite(Date.parse(result.scheduled_end)))) {
          throw new WorkspaceRequestError("The source did not verify this market and outcome.",409);
        }
        if (!request.signal.aborted) {setReceipt(result);setNotice("")}
      } catch (error) {
        if (request.signal.aborted) return;
        if (temporary(error)) {
          setReceipt(previous=>previous && {...previous,stale:true});
          setNotice("The market source is temporarily unavailable.");
        } else {
          setReceipt(null);
          setNotice(error instanceof WorkspaceRequestError && error.status === 404
            ? "Polymarket no longer supplies this market." : "The source did not verify this market and outcome.");
        }
      } finally {
        if (!request.signal.aborted) setPending(false);
      }
    }
    void read();
    return ()=>request.abort();
  },[identity,row.outcome,attempt]);
  return <dialog ref={dialog} className="wallet-rules" aria-labelledby="market-question" onClose={close}>
    <div className="rules-heading"><p>Market rules · {receipt?.outcome ?? row.outcome ?? "Unknown outcome"}</p>
      <Button variant="ghost" size="icon" aria-label="Close market rules" onClick={()=>dialog.current?.close()}><X aria-hidden="true"/></Button></div>
    <h2 id="market-question">{receipt?.question || row.title}</h2>
    {receipt && <>
      <p className="rules-text">{receipt.rules || "The source did not provide resolution rules."}</p>
      <dl className="market-facts">
        <div><dt>Scheduled end</dt><dd>{receipt.scheduled_end ? <time dateTime={receipt.scheduled_end}>{new Date(receipt.scheduled_end).toISOString()}</time> : "Unavailable"}</dd></div>
        <div><dt>Reported market status</dt><dd>{receipt.closed === null ? "Unavailable" : receipt.closed ? "Closed" : "Open"}</dd></div>
      </dl>
      <a className="market-source" href={receipt.source_url} target="_blank" rel="noreferrer">{receipt.source}<ExternalLink aria-hidden="true"/></a>
      <p className="scope"><time dateTime={receipt.observed_at}>{source(receipt)}</time></p>
    </>}
    <p role="status">{pending ? "Reading resolution rules…" : notice}</p>
    <Button variant="outline" disabled={pending} onClick={()=>{setPending(true);setAttempt(n=>n+1)}}>{notice ? "Retry market rules" : "Refresh market rules"}</Button>
    <details><summary>Market identifiers</summary><dl className="market-facts">
      <div><dt>Condition</dt><dd><code>{identity.condition_id}</code></dd></div>
      <div><dt>Outcome token</dt><dd><code>{identity.asset_id}</code></dd></div>
    </dl></details>
  </dialog>;
}
