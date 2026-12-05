import {useEffect,useLayoutEffect,useRef,useState} from "react";
import {useQueryClient} from "@tanstack/react-query";
import {activateDraft,previewDraft,readDraft,saveDraft,type Definition} from "./strategy-api";

type Handoff = {
  preferences:Pick<Definition,"budget_usd"|"entry_usd"|"policy">;
  trader:{address:string;name?:string};origin:HTMLButtonElement;item?:unknown;
  mode:"edit"|"duplicate"|"activate";refresh:()=>Promise<boolean>;announce:(message:string)=>void;
};
type Session = {handoff:Handoff;draft:Definition;generation:number};
const message=(problem:unknown)=>problem instanceof Error ? problem.message : "The request was interrupted.";

export function openBuilder(handoff:Handoff) {
  window.dispatchEvent(new CustomEvent("strategy-open",{detail:handoff,cancelable:true}));
}

function initialDraft({trader,item,mode,preferences}:Handoff):Definition {
  if (item!==undefined) {
    const saved=readDraft(item);
    if (saved.address!==trader.address) throw new Error("The draft and selected trader differ. Reload the workspace to verify them.");
    return mode==="duplicate" ? {...saved,id:crypto.randomUUID(),revision:0,name:saved.name.slice(0,74)+" copy"} : saved;
  }
  if (!/^0x[0-9a-f]{40}$/.test(trader.address) || mode!=="edit") throw new Error("Select a saved Predictions trader to open the builder.");
  return {id:crypto.randomUUID(),revision:0,address:trader.address,name:(trader.name || "Trader").slice(0,74)+" draft",
    budget_usd:preferences.budget_usd,entry_usd:preferences.entry_usd,policy:preferences.policy};
}

async function startRun(draft:Definition,current:()=>boolean,origin:HTMLElement) {
  const id=await activateDraft(draft);
  if (!current()) return;
  location.assign("/runs?run="+encodeURIComponent(id));

}

export function StrategyBuilder() {
  const [session,setSession]=useState<Session|null>(null);
  const generation=useRef(0);
  useLayoutEffect(()=>{
    function clear() { ++generation.current;setSession(null); }
    function open(event:Event) {
      event.preventDefault();
      const handoff=(event as CustomEvent<Handoff>).detail;
      clear();
      const atOpen=generation.current;
      handoff.announce("");
      try {
        const draft=initialDraft(handoff);
        if (handoff.mode==="activate") {
          handoff.origin.disabled=true;
          void startRun(draft,()=>generation.current===atOpen,handoff.origin)
            .catch(error=>{if (generation.current===atOpen) handoff.announce(message(error))})
            .finally(()=>{handoff.origin.disabled=false});
        } else setSession({handoff,draft,generation:atOpen});
      } catch(error) {handoff.announce(message(error))}
    }
    window.addEventListener("strategy-open",open);
    window.addEventListener("hashchange",clear);
    return ()=>{++generation.current;window.removeEventListener("strategy-open",open);window.removeEventListener("hashchange",clear)};
  },[]);
  if (!session) return null;
  function close() {
    ++generation.current;
    setSession(null);
    const origin=session?.handoff.origin;
    const fallback=document.getElementById(location.hash==="#saved" ? "saved-title" : "inspect-title");
    (origin?.isConnected ? origin : fallback)?.focus();
  }
  return <Editor key={session.generation} session={session} current={()=>generation.current===session.generation} close={close}/>;
}

function Editor({session,current,close}:{session:Session;current:()=>boolean;close:()=>void}) {
  const {handoff}=session;
  const [draft,setDraft]=useState(session.draft);
  const [saved,setSaved]=useState<Definition|null>(draft.revision ? draft : null);
  const [attempt,setAttempt]=useState(0);
  const [preview,setPreview]=useState<{definition:Definition;text:string;readAt:string}|null>(null);
  const [failure,setFailure]=useState<{definition:Definition;reason:string}|null>(null);
  const [busy,setBusy]=useState("");
  const [writeError,setWriteError]=useState("");
  const heading=useRef<HTMLHeadingElement>(null);
  const activeWrite=useRef(false);
  const client=useQueryClient();
  useLayoutEffect(()=>{heading.current?.focus()},[]);
  useEffect(()=>{
    let active=true;
    const key=["strategy-preview",draft];
    const timer=setTimeout(()=>{
      client.fetchQuery({queryKey:key,queryFn:({signal})=>previewDraft(draft,signal),staleTime:0,
        retry:false,networkMode:"always",gcTime:0})
        .then(result=>{if (active) {setPreview({definition:draft,...result});setFailure(null)}})
        .catch(error=>{if (active) setFailure({definition:draft,reason:message(error)})});
    },180);
    return ()=>{active=false;clearTimeout(timer);void client.cancelQueries({queryKey:key,exact:true})};
  },[draft,attempt,client]);
  const error=failure?.definition===draft ? failure.reason : "";
  const reviewed=preview?.definition===draft && !error;
  const unchanged=saved===draft;
  function update(fields:Partial<Definition>) {
    setDraft(old=>({...old,...fields}));setWriteError("");handoff.announce("");
  }
  async function submit(action:"save"|"activate",origin:HTMLElement) {
    if (!reviewed || activeWrite.current || (action==="activate" && !unchanged)) return;
    activeWrite.current=true;setBusy(action);setWriteError("");handoff.announce("");
    try {
      if (action==="activate") await startRun(draft,current,origin);
      else {
        const receipt=await saveDraft(draft);
        if (current()) {setSaved(receipt);setDraft(receipt)}
        const refreshed=await handoff.refresh();
        if (current()) handoff.announce(refreshed ? "Draft saved. You can reopen it from Saved workspace." :
          "Draft saved. Workspace refresh failed. Retry from Saved workspace.");
      }
    } catch(problem) {if (current()) setWriteError(message(problem))}
    finally {activeWrite.current=false;if (current()) setBusy("")}
  }
  return <section className="panel strategy-editor" id="editor" aria-labelledby="edit-title">
    <header className="builder-heading"><div><h2 id="edit-title" tabIndex={-1} ref={heading}>Strategy builder</h2>
      <p>Predictions · Independent Shadow account</p></div>
      <button className="secondary outline" type="button" onClick={close}>Close editor</button></header>
    <div className="builder-body"><form id="draft-form" onSubmit={event=>{
      event.preventDefault();void submit("save",event.currentTarget);
    }}>
      <div className="builder-trader"><span>Selected trader</span><strong>{handoff.trader.name || "Trading wallet"}</strong>
        <span className="wallet">{draft.address}</span></div>
      <label>Draft name<input id="draft-name" value={draft.name} required maxLength={80}
        disabled={!!busy} onChange={event=>update({name:event.target.value})}/></label>
      <div className="fields"><label>Budget (USD)<input id="budget" required min="0.01" step="0.01" type="number" inputMode="decimal"
        value={draft.budget_usd} disabled={!!busy} onChange={event=>update({budget_usd:event.target.value})}/></label>
      <label>Per entry (USD)<input id="entry" required min="0.01" step="0.01" type="number" inputMode="decimal"
        value={draft.entry_usd} disabled={!!busy} onChange={event=>update({entry_usd:event.target.value})}/></label></div>
      <label>Exit rule<select value={draft.policy} disabled={!!busy}
        onChange={event=>update({policy:event.target.value==="exit_on_later_sale" ? "exit_on_later_sale" : "hold_to_resolution"})}>
        <option value="hold_to_resolution">Hold through resolution</option><option value="exit_on_later_sale">Exit on a later observed sale</option></select></label>
    </form>
    <section className="builder-review" aria-labelledby="preview-title"><h3 id="preview-title">Strategy preview</h3>
      <div id="preview" aria-live="polite">
        {!reviewed && <p className={error ? "builder-error" : "hint"}>{error || "Checking the current rules…"}</p>}
        {preview && <>{!reviewed && <p className="hint">Previous preview · <time dateTime={preview.readAt}>{preview.readAt.slice(0,19).replace("T"," ")} UTC</time></p>}
          <p>{preview.text}</p></>}
      </div>
      {error && <button className="secondary outline" type="button" onClick={()=>{setFailure(null);setAttempt(n=>n+1)}}>Retry preview</button>}
      <details><summary>What happens when I start?</summary><p>Each run follows one trader with simulated funds. Starting a saved revision opens its run. Public monitoring starts only when you enable it. Editing a draft leaves existing runs on their saved revision.</p></details>
    </section></div>
    <footer className="builder-footer">
      <div><strong>{draft.revision ? "Revision "+draft.revision : "New draft"}</strong>
        <span className="subline">{unchanged ? "Saved · Ready for Shadow once verified" : "Unsaved changes"}</span></div>
      <div className="run-actions">
        <button form="draft-form" type="submit" className={unchanged ? "secondary outline" : ""} disabled={!!busy || !reviewed}>{busy==="save" ? "Saving…" : "Save draft"}</button>
        {unchanged && <button type="button" disabled={!!busy || !reviewed}
          onClick={event=>void submit("activate",event.currentTarget)}>{busy==="activate" ? "Opening run…" : "Start Shadow"}</button>}
      </div>
    </footer>
    {writeError && <div className="builder-error builder-write-error"><p role="alert">{writeError}</p>
      <button type="button" className="secondary outline" onClick={async()=>{
        const ok=await handoff.refresh();
        if (current()) handoff.announce(ok ? "Saved workspace refreshed. Open Edit to review the saved revision." :
          "Workspace refresh failed. Retry when the connection returns.");
      }}>Refresh saved workspace</button></div>}
  </section>;
}
