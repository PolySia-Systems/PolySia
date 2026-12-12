import {useEffect,useLayoutEffect,useRef,useState,type RefObject} from "react";
import {useQueryClient} from "@tanstack/react-query";
import {activateDraft,confirmedRevision,previewDraft,readDraft,saveDraft,type Definition} from "./strategy-api";

import {Button} from "./components/ui/button";
import {WorkspaceRequestError} from "./workspace-request";
import {localTime} from "./display-format";
import type {ResearchWorkspace} from "./generated/types";

type Handoff = {
  preferences:Pick<Definition,"budget_usd"|"entry_usd"|"policy">;
  trader:{address:string;name?:string};origin:HTMLButtonElement;item?:unknown;
  mode:"edit"|"duplicate"|"activate";refresh:()=>Promise<ResearchWorkspace|undefined>;announce:(message:string)=>void;
};
type Session = {handoff:Handoff;draft:Definition;generation:number};
type Leave = {continue:()=>void;reason:"dirty"|"pending"};
const exitRules={
  hold_to_resolution:"Hold through resolution",
  exit_on_later_sale:"Exit on a later observed sale",
};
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

async function startRun(draft:Definition,current:()=>boolean) {
  const id=await activateDraft(draft);
  if (!current()) return;
  location.assign("/runs?run="+encodeURIComponent(id));
}

export function StrategyBuilder({notice=""}:{notice?:string}) {
  const [session,setSession]=useState<Session|null>(null);
  const generation=useRef(0);
  const requestLeave=useRef<(proceed:()=>void)=>void>(proceed=>proceed());
  useLayoutEffect(()=>{
    function clear() { ++generation.current;setSession(null); }
    function open(event:Event) {
      event.preventDefault();
      const handoff=(event as CustomEvent<Handoff>).detail;
      requestLeave.current(()=>{
        clear();
        const atOpen=generation.current;
        handoff.announce("");
        try {
          const draft=initialDraft(handoff);
          if (handoff.mode==="activate") {
            handoff.origin.disabled=true;
            void startRun(draft,()=>generation.current===atOpen)
              .catch(error=>{if (generation.current===atOpen) handoff.announce(message(error))})
              .finally(()=>{handoff.origin.disabled=false});
          } else setSession({handoff,draft,generation:atOpen});
        } catch(error) {handoff.announce(message(error))}
      });
    }
    window.addEventListener("strategy-open",open);
    return ()=>window.removeEventListener("strategy-open",open);
  },[]);
  if (!session) return null;
  function close() {
    requestLeave.current(()=>{
      ++generation.current;
      setSession(null);
      const origin=session?.handoff.origin;
      // Modal teardown restores native focus first. A successful save can replace its launcher.
      requestAnimationFrame(()=>{
        const address=session?.draft.address;
        const target=origin?.isConnected ? origin :
          document.getElementById("assessment-"+address) ??
          document.getElementById("saved-predictions-"+address) ??
          document.getElementById("content");
        target?.focus();
      });
    });
  }
  return <Editor notice={notice} key={session.generation} session={session} current={()=>generation.current===session.generation} close={close} requestLeave={requestLeave}/>;
}

function Editor({session,current,close,requestLeave,notice}:{
  notice:string;
  session:Session;current:()=>boolean;close:()=>void;requestLeave:RefObject<(proceed:()=>void)=>void>;
}) {
  const {handoff}=session;
  const [draft,setDraft]=useState(session.draft);
  const [saved,setSaved]=useState<Definition|null>(draft.revision ? draft : null);
  const [attempt,setAttempt]=useState(0);
  const [preview,setPreview]=useState<{definition:Definition;text:string;readAt:string}|null>(null);
  const [failure,setFailure]=useState<{definition:Definition;reason:string}|null>(null);
  const [busy,setBusy]=useState("");
  const [writeError,setWriteError]=useState("");
  const [uncertain,setUncertain]=useState<Definition|null>(null);
  const [leave,setLeave]=useState<Leave|null>(null);
  const leaveDialog=useRef<HTMLDialogElement>(null);
  const fromReceipt=useRef<Definition|null>(null);
  const confirmation=useRef<HTMLParagraphElement>(null);
  const heading=useRef<HTMLHeadingElement>(null);
  const editorDialog=useRef<HTMLDialogElement>(null);
  const activeWrite=useRef(false);
  const client=useQueryClient();
  const prior=saved??session.draft;
  const dirty=draft.name!==prior.name || draft.budget_usd!==prior.budget_usd || draft.entry_usd!==prior.entry_usd || draft.policy!==prior.policy;
  useLayoutEffect(()=>{
    const dialog=editorDialog.current;
    dialog?.showModal();
    heading.current?.focus();
    return ()=>dialog?.close();
  },[]);
  useLayoutEffect(()=>{
    requestLeave.current=proceed=>{
      if (activeWrite.current || uncertain) setLeave({continue:proceed,reason:"pending"});
      else if (dirty) setLeave({continue:proceed,reason:"dirty"});
      else proceed();
    };
    function beforeUnload(event:BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue="";
    }
    if (dirty || busy || uncertain) window.addEventListener("beforeunload",beforeUnload);
    return ()=>{
      requestLeave.current=proceed=>proceed();
      window.removeEventListener("beforeunload",beforeUnload);
    };
  },[busy,dirty,requestLeave,uncertain]);
  useLayoutEffect(()=>{
    if (leave && !leaveDialog.current?.open) leaveDialog.current?.showModal();
  },[leave]);
  useLayoutEffect(()=>{
    // Saving disables its trigger. Put the verified result before the next action.
    if (!busy && fromReceipt.current===draft) confirmation.current?.focus();
  },[busy,draft]);
  function endLeave(confirmed:boolean) {
    leaveDialog.current?.close();
    setLeave(null);
    if (confirmed) leave?.continue();
  }
  useEffect(()=>{
    if (fromReceipt.current===draft) return;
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
  const unchanged=!!saved && !dirty;
  const changes=saved ? [
    {label:"Budget (USD)",before:saved.budget_usd,after:draft.budget_usd},
    {label:"Per entry (USD)",before:saved.entry_usd,after:draft.entry_usd},
    {label:"Exit rule",before:exitRules[saved.policy],after:exitRules[draft.policy]},
  ].filter(change=>change.before!==change.after) : [];
  function update(fields:Partial<Definition>) {
    setDraft(old=>({...old,...fields}));setWriteError("");handoff.announce("");
  }
  function accept(receipt:Awaited<ReturnType<typeof saveDraft>>) {
    const {definition,preview:text}=receipt;
    if (current()) {
      fromReceipt.current=definition;
      setSaved(definition);
      setDraft(definition);
      setPreview({definition,text,readAt:new Date().toISOString()});
      setUncertain(null);
      setWriteError("");
    }
  }
  async function reconcile(submitted:Definition) {
    const workspace=await handoff.refresh();
    const item=workspace?.drafts.find(item=>item.id===submitted.id);
    const receipt=confirmedRevision(submitted,item);
    if (receipt) {
      accept(receipt);
      handoff.announce("Draft saved. Confirmed revision "+receipt.definition.revision+" of “"+receipt.definition.name+"” in Saved workspace.");
    } else {
      const reading=workspace ? "Saved workspace refreshed. No matching revision is confirmed." :
        "Saved workspace is unavailable. The result is still unconfirmed.";
      if (current()) {
        setUncertain(submitted);
        setWriteError("Could not verify the saved revision. Your inputs are still here.");
        handoff.announce(reading);
      } else {
        handoff.announce("The save for “"+submitted.name+"” is unconfirmed. "+reading);
      }
    }
  }
  async function submit(action:"save"|"activate") {
    if (!reviewed || activeWrite.current || uncertain || (action==="activate" && !unchanged)) return;
    activeWrite.current=true;setBusy(action);setWriteError("");handoff.announce("");
    try {
      if (action==="activate") await startRun(draft,current);
      else {
        const receipt=await saveDraft(draft);
        accept(receipt);
        const workspace=await handoff.refresh();
        const label="Draft saved. “"+receipt.definition.name+"”, revision "+receipt.definition.revision+".";
        handoff.announce(workspace ? label : label+" Saved workspace could not refresh.");
      }
    } catch (problem) {
      if (action==="save" && (!(problem instanceof WorkspaceRequestError) || problem.status>=500)) {
        await reconcile(draft);
      } else if (current()) {
        setWriteError(message(problem));
      } else {
        handoff.announce("Could not confirm the action for “"+draft.name+"”. Check Saved workspace.");
      }
    } finally {activeWrite.current=false;if (current()) setBusy("")}
  }
  return <dialog ref={editorDialog} className="strategy-editor" id="editor" aria-labelledby="edit-title"
    onCancel={event=>{event.preventDefault();if(event.target===event.currentTarget)close()}}>
    <header className="builder-heading"><div><h2 id="edit-title" tabIndex={-1} ref={heading}>Strategy builder</h2>
      <p>Predictions · Independent Shadow account</p></div>
      <Button variant="outline" type="button" onClick={close}>Close editor</Button></header>
    <dialog ref={leaveDialog} className="builder-leave" aria-labelledby="builder-leave-title" aria-describedby="builder-leave-message"
      onCancel={event=>{event.preventDefault();endLeave(false)}}>
      <h3 id="builder-leave-title">{leave?.reason==="pending" ? "Leave while the result is unconfirmed?" : "Discard draft changes?"}</h3>
      <p id="builder-leave-message">{leave?.reason==="pending" ?
        "Check Saved workspace for the result. Leaving the editor cannot cancel the request." :
        "The draft will keep its last saved values."}</p>
      <div className="research-actions">
        <Button type="button" autoFocus variant="outline" onClick={()=>endLeave(false)}>Keep editing</Button>
        <Button type="button" onClick={()=>endLeave(true)}>{leave?.reason==="pending" ? "Leave editor" : "Discard changes"}</Button>
      </div>
    </dialog>
    <div className="builder-body"><form id="draft-form" onSubmit={event=>{
      event.preventDefault();void submit("save");
    }}>
      <div className="builder-trader"><span>Selected trader</span>
        {handoff.trader.name && handoff.trader.name.toLowerCase()!==draft.address && <strong>{handoff.trader.name}</strong>}
        <span className="wallet">{draft.address}</span></div>
      <label>Draft name<input id="draft-name" value={draft.name} required maxLength={80}
        disabled={!!busy || !!uncertain} onChange={event=>update({name:event.target.value})}/></label>
      <div className="fields"><label>Budget (USD)<input id="budget" required min="0.01" step="0.01" type="number" inputMode="decimal"
        value={draft.budget_usd} disabled={!!busy || !!uncertain} onChange={event=>update({budget_usd:event.target.value})}/></label>
      <label>Per entry (USD)<input id="entry" required min="0.01" step="0.01" type="number" inputMode="decimal"
        value={draft.entry_usd} disabled={!!busy || !!uncertain} onChange={event=>update({entry_usd:event.target.value})}/></label></div>
      <label>Exit rule<select value={draft.policy} disabled={!!busy || !!uncertain}
        onChange={event=>update({policy:event.target.value==="exit_on_later_sale" ? "exit_on_later_sale" : "hold_to_resolution"})}>
        <option value="hold_to_resolution">{exitRules.hold_to_resolution}</option><option value="exit_on_later_sale">{exitRules.exit_on_later_sale}</option></select></label>
    </form>
    <section className="builder-review" aria-labelledby="preview-title"><h3 id="preview-title">Strategy preview</h3>
      {preview && <div className="preview-sheet">
        <p className="preview-scope">{reviewed ? "Reviewed simulation limits" : "Previous simulation limits"}</p>
        <dl><div><dt>Total budget</dt><dd>{preview.definition.budget_usd} <small>USD</small></dd></div>
          <div><dt>Per entry</dt><dd>{preview.definition.entry_usd} <small>USD</small></dd></div></dl>
        <div className="preview-policy"><span>Exit rule</span><strong>{exitRules[preview.definition.policy]}</strong></div>
      </div>}
      <div id="preview" aria-live="polite">
        {!reviewed && <p className={error ? "builder-error" : "hint"}>{error || "Checking the current rules…"}</p>}
        {preview && <>{!reviewed && <p className="hint">Previous preview · <time dateTime={preview.readAt} title={preview.readAt}>{localTime(preview.readAt)}</time></p>}
          <details className="rule-transcript"><summary>Full strategy rules</summary><p>{preview.text}</p></details></>}
      </div>
      {error && <button className="secondary outline" type="button" onClick={()=>{setFailure(null);setAttempt(n=>n+1)}}>Retry preview</button>}
      {changes.length>0 && <section className="draft-changes" aria-label="Proposed revision changes">
        <h4>Changes from revision {saved?.revision}</h4>
        <dl>{changes.map(change=><div key={change.label}>
          <dt>{change.label}</dt><dd>{change.before} <span aria-label="changes to">→</span> {change.after || "Not entered"}</dd>
        </div>)}</dl>
      </section>}
      <p className="risk-note"><strong>Simulation risk</strong> The entire allocated simulated stake is at risk.</p>
      <p className="builder-effect">Saving records a draft revision. Existing Shadow runs keep their original revision.</p>
      <details><summary>What happens when I start Shadow?</summary><p>Each run follows one trader with simulated funds. Public monitoring starts when you enable it from the run.</p></details>
    </section></div>
    <footer className="builder-footer">
      <div><strong>{draft.revision ? "Revision "+draft.revision : "New draft"}</strong>
        <span className="subline">{uncertain ? "Save unconfirmed" : unchanged ? "Saved for Shadow" : dirty ? "Unsaved changes" : "Ready to preview and save"}</span></div>
      <div className="run-actions">
        <Button form="draft-form" type="submit" variant={unchanged ? "outline" : "default"} disabled={!!busy || !!uncertain || !reviewed}>
          {busy==="save" ? "Saving…" : "Save draft"}
        </Button>
        {unchanged && <Button type="button" disabled={!!busy || !!uncertain || !reviewed}
          onClick={()=>void submit("activate")}>{busy==="activate" ? "Opening run…" : "Start Shadow"}</Button>}
      </div>
    </footer>
    {notice && <p role="status" className="builder-notice" ref={confirmation} tabIndex={-1}>{notice}</p>}
    {writeError && <div className="builder-error builder-write-error"><p role="alert">{writeError}</p>
      <Button type="button" variant="outline" disabled={!!busy} onClick={async()=>{
        if (activeWrite.current) return;
        activeWrite.current=true;
        setBusy("readback");
        try {
          if (uncertain) await reconcile(uncertain);
          else {
            const workspace=await handoff.refresh();
            if (current()) handoff.announce(workspace ? "Saved workspace refreshed. Open Edit to review the saved revision." :
              "Workspace refresh failed. Retry when the connection returns.");
          }
        } finally {activeWrite.current=false;if (current()) setBusy("")}
      }}>Refresh saved workspace</Button></div>}
  </dialog>;
}
