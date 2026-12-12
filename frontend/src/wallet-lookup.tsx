import {useEffect, useRef, useState} from "react";
import {useMutation} from "@tanstack/react-query";
import {Button} from "./components/ui/button";
import {ExternalLink} from "lucide-react";
import {WalletAddress} from "./wallet-address";
import type {WalletLookup as Observation} from "./generated/types";
import {temporary} from "./wallet-api";
import {workspaceJson, WorkspaceRequestError} from "./workspace-request";
import {isWalletLookup} from "./generated/isWalletLookup.cjs";

class LookupFailure extends Error {
  constructor(message:string, readonly temporary:boolean) { super(message); }
}

async function lookup({address,signal}:{address:string;signal:AbortSignal}):Promise<Observation> {
  let value:unknown;
  try {
    value = await workspaceJson("resolve-wallet?"+new URLSearchParams({address}),{signal});
  } catch (error) {
    if (!(error instanceof WorkspaceRequestError)) throw error;
    const retry = temporary(error);
    throw new LookupFailure(retry ? "The public profile service is temporarily unavailable."
      : error.status === 404 ? "No public trading wallet was found for this address."
      : "The public wallet evidence could not be verified.",retry);
  }
  if (!isWalletLookup(value) || !Number.isFinite(Date.parse(value.observed_at)) || value.requested_address !== address
      || (value.trading_wallet === address && value.wallet_type !== null))
    throw new LookupFailure("The public wallet evidence could not be verified.",false);
  return value;
}

export function WalletLookup({onUse}:{onUse:(wallet:string)=>void}) {
  const [input,setInput] = useState("");
  const [evidence,setEvidence] = useState<Observation|null>(null);
  const [failure,setFailure] = useState<LookupFailure|null>(null);
  const [pending,setPending] = useState(false);
  const active = useRef<AbortController|null>(null);
  const addressField = useRef<HTMLInputElement>(null);
  const {mutateAsync} = useMutation({mutationFn:lookup,retry:false,gcTime:0,networkMode:"always"});
  useEffect(() => () => active.current?.abort(),[]);

  async function submit() {
    active.current?.abort();
    const request = new AbortController();
    active.current = request;
    setPending(true);
    setFailure(null);
    try {
      const result = await mutateAsync({address:input.toLowerCase(),signal:request.signal});
      if (!request.signal.aborted) setEvidence(result);
    } catch (error) {
      if (request.signal.aborted) return;
      const problem = error instanceof LookupFailure ? error : new LookupFailure("The lookup was interrupted.",true);
      setFailure(problem);
      setEvidence(previous => previous && problem.temporary ? {...previous,stale:true} : null);
    } finally {
      if (!request.signal.aborted) setPending(false);
    }
  }

  return <div>
    <form onSubmit={event => {event.preventDefault(); void submit();}}>
      <label>Public signer or profile address<input ref={addressField} autoComplete="off" autoCapitalize="none" spellCheck={false}
        required pattern="0x[0-9a-fA-F]{40}" value={input} onChange={event => {
          active.current?.abort();
          setInput(event.target.value); setEvidence(null); setFailure(null); setPending(false);
        }}/></label>
      <Button type="submit" disabled={pending}>Look up wallet</Button>
    </form>
    <div id="lookup-result" aria-live="polite">
      {pending && <p>Reading the Polymarket profile…</p>}
      {evidence && <section aria-label="Public wallet evidence" className="lookup-evidence">
        <strong>Public trading wallet</strong>
        <WalletAddress address={evidence.trading_wallet}>
          {!evidence.stale && <a href={"https://polymarket.com/profile/"+evidence.trading_wallet}
            target="_blank" rel="noreferrer">Public profile <ExternalLink aria-hidden="true"/></a>}
          {!evidence.stale && evidence.wallet_type && <a href={"https://polygonscan.com/address/"+evidence.trading_wallet}
            target="_blank" rel="noreferrer">PolygonScan <ExternalLink aria-hidden="true"/></a>}
        </WalletAddress>
        <p>{evidence.wallet_type ? "SDK address match · "+({DEPOSIT_WALLET:"Deposit wallet",POLY_PROXY:"Proxy wallet",
          GNOSIS_SAFE:"Safe wallet"}[evidence.wallet_type]) : "Signer relationship unverified"}</p>
        <p className="hint">{evidence.stale ? "Last available result · " : "Observed "}<time dateTime={evidence.observed_at}>
          {new Date(evidence.observed_at).toISOString()}</time> · View only</p>
        {!pending && !evidence.stale && <Button type="button" variant="outline"
          onClick={() => onUse(evidence.trading_wallet)}>Use this trading wallet</Button>}
      </section>}
      {failure && <p>{failure.message}</p>}
      {failure?.temporary && <Button type="button" variant="outline" onClick={() => {
        addressField.current?.focus(); void submit();
      }}>Retry lookup</Button>}
    </div>
  </div>;
}
