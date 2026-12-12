import {useEffect, useEffectEvent, useRef, useState, type FormEvent} from "react";
import {useQuery, useQueryClient} from "@tanstack/react-query";
import {Eye, RefreshCw} from "lucide-react";
import {Navigation} from "./navigation";
import {Button} from "./components/ui/button";
import {WalletLookup} from "./wallet-lookup";
import {WalletAddress} from "./wallet-address";
import {WalletList} from "./wallet-overview";
import {Positions} from "./wallet-positions";
import {message, readReport, source, type PublicReport, type Wallet} from "./wallet-api";
import {workspaceJson, WorkspaceRequestError} from "./workspace-request";
import {isSavedWallet} from "./generated/isSavedWallet.cjs";
import {isWalletDirectory} from "./generated/isWalletDirectory.cjs";
import {isWalletRemoval} from "./generated/isWalletRemoval.cjs";
import "./wallets.css";

const viewedWalletKey = "polysia.wallets.viewed";
const unavailableChoice = "The previously viewed wallet is no longer available. Choose a saved wallet.";

function identity(wallet:Wallet) {
  return wallet.id + ":" + wallet.address;
}

function rememberedChoice() {
  try {return sessionStorage.getItem(viewedWalletKey)}
  catch {return null}
}

function WalletDetails({wallet,onRemoved,onRemove,removing}:{wallet:Wallet;onRemoved:(id:string)=>void;onRemove:()=>void;removing:boolean}) {
  const client = useQueryClient();
  const key = ["watch-report",wallet.id,wallet.address];
  const query = useQuery({queryKey:key, networkMode:"always", queryFn:({signal})=>{
    const last = client.getQueryState<PublicReport>(key);
    return readReport(wallet,last?.status === "success" ? last.data : undefined,signal);
  }});
  const missing = query.error instanceof WorkspaceRequestError && query.error.status === 404;
  useEffect(()=>{if (missing) onRemoved(wallet.id)},[missing,wallet.id,onRemoved]);
  const report = query.isError ? null : query.data;
  const notice = query.isError ? message(query.error) : query.isFetching ? "Reading the public portfolio…" : report?.notice;
  return <section id="wallet-detail" className="account-sheet" aria-labelledby="selected-wallet">
    <h2 id="selected-wallet" tabIndex={-1}>{wallet.label}</h2>
    <WalletAddress address={wallet.address}/>
    <p className="scope authority">Ownership unverified · Trading disabled</p>
    {report && <div className="portfolio-value">
      <h3>Public position value</h3>
      <div>{report.portfolio ? <><strong>{report.portfolio.usdc} USDC</strong>
        <small><time dateTime={report.portfolio.observed_at}>{source(report.portfolio)}</time> · {report.portfolio.source}</small></> : "Value unavailable"}</div>
      <p className="scope">Spendable cash and private orders require authenticated access.</p>
    </div>}
    <p role="status" className="detail-notice">{notice}</p>
    <div className="actions"><Button disabled={query.isFetching} variant="outline" onClick={()=>void query.refetch()}><RefreshCw aria-hidden="true"/>
      {query.isError || report?.notice ? "Retry" : "Refresh public data"}</Button></div>
    {report && (report.positions ? <Positions key={query.dataUpdatedAt} wallet={wallet} first={report.positions}
      disabled={query.isFetching} onRemoved={()=>onRemoved(wallet.id)}/> : <div className="positions"><h3>Open Predictions positions</h3><p>Position data unavailable.</p></div>)}
    <Button className="remove-wallet" variant="link" disabled={removing} onClick={onRemove}>Remove from watched wallets</Button>
  </section>;
}

export function Wallets() {
  const client = useQueryClient();
  const [members,setMembers] = useState<Wallet[]|null>(null);
  const known = useRef<Wallet[]>([]);
  const [selected,setSelected] = useState<string|null>(null);
  const selectedRef = useRef<string|null>(null);
  const choices = useRef(0);
  const listRead = useRef(0);
  const [listError,setListError] = useState("");
  const observed = useRef("");
  const [overviewVersion,setOverviewVersion] = useState(0);
  const [feedback,setFeedback] = useState("");
  const [saving,setSaving] = useState(false);
  const [removing,setRemoving] = useState(false);
  const [address,setAddress] = useState("");
  const [label,setLabel] = useState("");
  const labelInput = useRef<HTMLInputElement>(null);
  const formPanel = useRef<HTMLDetailsElement>(null);

  function choose(wallet:Wallet|null,deliberate=false) {
    if (deliberate) {
      choices.current++;
      // Empty means a former choice was removed. Only a new tab defaults to the first wallet.
      try {sessionStorage.setItem(viewedWalletKey,wallet ? identity(wallet) : "")}
      catch { /* Selection still works when browser storage is disabled. */ }
    }
    selectedRef.current=wallet?.id ?? null;
    setSelected(selectedRef.current);
  }
  function apply(rows:Wallet[], fromOverview=false) {
    const next = new Map(rows.map(w=>[w.id,w]));
    const changed = rows.length !== known.current.length || known.current.some(w=>{
      const member=next.get(w.id);return member?.label !== w.label || member.address !== w.address;
    });
    if (changed && !fromOverview) setOverviewVersion(v=>v+1);
    for (const w of known.current) {
      if (next.get(w.id)?.address !== w.address) {
        client.removeQueries({queryKey:["watch-report",w.id,w.address]});
        if (selectedRef.current===w.id) {choose(null,true);setFeedback(unavailableChoice)}
      }
    }
    known.current = rows;setMembers(rows);
  }
  async function load(auto=false) {
    const version = ++listRead.current;
    try {
      const result = await workspaceJson<unknown>("watched");
      if (!isWalletDirectory(result)) throw new WorkspaceRequestError("The saved wallet list could not be verified.",502);
      if (version !== listRead.current) return;
      apply(result.wallets);setListError("");observed.current = new Date().toISOString();
      if (auto && !selectedRef.current) {
        const saved = rememberedChoice();
        const match = saved === null ? result.wallets[0] : result.wallets.find(w=>identity(w) === saved);
        if (match) choose(match);
        else if (saved) {choose(null,true);setFeedback(unavailableChoice)}
      }
    } catch (error) {
      if (version === listRead.current) setListError(message(error));
    }
  }
  const loadInitial=useEffectEvent(()=>{void load(true)});
  const cancelList=useEffectEvent(()=>{++listRead.current});
  useEffect(()=>{
    loadInitial();
    function returning(event:PageTransitionEvent) {
      if (event.persisted) {
        choose(null);
        loadInitial();
      }
    }
    window.addEventListener("pageshow",returning);
    return ()=>{cancelList();window.removeEventListener("pageshow",returning)};
  },[]);
  function forget(id:string) {
    listRead.current++;
    apply(known.current.filter(w=>w.id !== id));
    void load();
  }
  async function remove(wallet:Wallet) {
    setRemoving(true);setFeedback("");
    try {
      const receipt = await workspaceJson<unknown>("unwatch",{body:{id:wallet.id}});
      if (!isWalletRemoval(receipt)) throw new WorkspaceRequestError("Check the wallet list to confirm removal.",502);
      forget(wallet.id);setFeedback("Wallet removed from your local watch list.");
    } catch (error) {setFeedback(message(error))}
    finally {setRemoving(false)}
  }
  async function save(e:FormEvent) {
    e.preventDefault();
    const atSubmit = choices.current;
    setSaving(true);setFeedback("");
    try {
      const saved = await workspaceJson<unknown>("watch",{body:{address,label}});
      if (!isSavedWallet(saved) || saved.address !== address.toLowerCase() || saved.label !== label.trim())
        throw new WorkspaceRequestError("Check the wallet list to confirm the saved bookmark.",502);
      ++listRead.current;apply([...known.current.filter(w=>w.id !== saved.id),saved]);
      await load();
      setAddress("");setLabel("");if (formPanel.current) formPanel.current.open=false;
      setFeedback("Wallet saved.");
      if (choices.current === atSubmit && known.current.some(w=>identity(w)===identity(saved))) choose(saved,true);
    } catch (error) {setFeedback(message(error))}
    finally {setSaving(false)}
  }
  const wallet = members?.find(w=>w.id===selected);
  return <><Navigation area="wallets"/><main id="content" className="frame wallets" tabIndex={-1}>
    <header className="wallet-heading"><div><h1>Watched wallets</h1><p>Follow public Predictions positions by trading wallet address.</p></div>
      <span className="wallet-mode"><Eye aria-hidden="true"/>View only</span></header>
    <div className="wallet-layout">
      <section className="wallet-directory" aria-labelledby="directory-title">
        <h2 id="directory-title">Watched addresses</h2>
        {listError && <div role="status" className="list-notice">{listError}{observed.current && " Last successful list read "+observed.current+"."}
          <Button variant="outline" onClick={()=>void load(true)}>Retry wallet list</Button></div>}
        {members === null && !listError && <p role="status">Reading saved wallets…</p>}
        {members?.length === 0 && <p>Save a public trading wallet to view its positions.</p>}
        <details id="lookup-wallet"><summary>Find a trading wallet</summary><WalletLookup onUse={value=>{
          setAddress(value);if (formPanel.current) formPanel.current.open=true;labelInput.current?.focus();
        }}/></details>
        <details id="add-wallet" ref={formPanel}><summary>Add or rename a wallet</summary>
          <form onSubmit={save}><label>Trading wallet address<input name="address" required autoComplete="off" spellCheck={false}
            autoCapitalize="none" pattern="0x[0-9a-fA-F]{40}" value={address} onChange={e=>setAddress(e.target.value)}/></label>
            <label>Private label<input ref={labelInput} name="label" required maxLength={60} value={label} onChange={e=>setLabel(e.target.value)}/></label>
            <Button disabled={saving} type="submit">{saving ? "Saving wallet…" : "Save wallet"}</Button></form>
        </details><p id="feedback" role="status">{feedback}</p>
        <WalletList key={overviewVersion} wallets={members ?? []} selected={selected} listError={!!listError}
          onSelect={w=>{
            const origin=document.activeElement;
            setFeedback("");
            choose(w,true);
            requestAnimationFrame(()=>{
              // A newer keyboard action, including manual copy, owns its focus.
              if (selectedRef.current===w.id && document.activeElement===origin)
                document.getElementById("selected-wallet")?.focus();
            });
          }}
          onMembers={rows=>{++listRead.current;apply(rows,true);setListError("");observed.current=new Date().toISOString()}}/>
      </section>
      {wallet ? <WalletDetails key={wallet.id+wallet.address} wallet={wallet} onRemoved={forget}
        removing={removing} onRemove={()=>void remove(wallet)}/> :
        <section id="wallet-detail" className="wallet-empty"><h2>Public account view</h2><p>{members?.length ? "Select a saved wallet to see its public value and positions."
          : "Find a trading wallet from its public signer or profile address, or add a known trading address."}</p></section>}
    </div>
  </main></>;
}
