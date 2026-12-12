import {useEffect,useRef,useState} from "react";
import {useInfiniteQuery,useQuery} from "@tanstack/react-query";
import {api,directory,replayDraftsQuery,isAccountId} from "./joint-forward-api";
import {isJointReplayReport} from "./generated/isJointReplayReport.cjs";
import {isRecordedSource} from "./generated/isRecordedSource.cjs";
import type {JointReplayReport as Report} from "./generated/types";
import {Navigation} from "./navigation";
import {WorkspaceRequestError} from "./workspace-request";
import {decimalText} from "./strategy-api";
import {ReplayEvidence,windowText,sourceLabel} from "./replay-evidence";

const replayMode="joint_shadow_replay";
const submissionKey="polysia-joint-submission";
const reason=(e:unknown)=>e instanceof Error ? e.message : "The request was interrupted.";

function verified(data:unknown,id:string) {
  if (!isJointReplayReport(data) || data.shared_account_id!==id)
    throw new Error("The shared replay evidence is incomplete or belongs to a different account.");
  const members=Object.keys(data.config.members), s=data.state;
  if (members.length!==2 || Object.keys(s.members).length!==2 || members.some(k=>!isAccountId(k) || !Object.hasOwn(s.members,k)) ||
      (s.pending && !members.includes(s.pending.member)) || s.cursor>data.config.schedule.length ||
      s.journal.some(j=>j.member && !members.includes(j.member)))
    throw new Error("The replay allocation or decision does not match the recorded strategy revisions.");
  return data;
}

async function read(id:string,signal?:AbortSignal) {
  if (!isAccountId(id)) throw new Error("Choose a saved replay.");
  const value=await api("joint-report?"+new URLSearchParams({shared_account_id:id}),undefined,signal);
  if (value && typeof value==="object" && "shared_account_id" in value && value.shared_account_id===id &&
      "config" in value && value.config && typeof value.config==="object" && "mode" in value.config &&
      value.config.mode==="joint_shadow_forward") location.replace("/joint-shadow?forward="+id);
  return verified(value,id);
}
async function submission(payload:object) {
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(payload)));
  const input=Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,"0")).join("");
  const raw=sessionStorage.getItem(submissionKey);
  const old=raw ? JSON.parse(raw) : null;
  if (old?.input===input && isAccountId(old.id)) return {id:old.id as string,retry:true};
  const id=crypto.randomUUID();sessionStorage.setItem(submissionKey,JSON.stringify({input,id}));
  return {id,retry:false};
}

export function JointReplay() {
  const params=new URLSearchParams(location.search);
  const [source]=useState(()=>params.get("source"));
  const [report,setReport]=useState<Report|null>(null),[selected,setSelected]=useState(()=>params.get("replay") ?? "");
  const [first,setFirst]=useState(""),[second,setSecond]=useState(""),[cash,setCash]=useState(""),[start,setStart]=useState("");
  const [file,setFile]=useState<File|null>(null),[windowId,setWindowId]=useState("");
  const [message,setMessage]=useState(""),[busy,setBusy]=useState(false),[playing,setPlaying]=useState(false);
  const [blocked,setBlocked]=useState(false), [setupOpen,setSetupOpen]=useState(!params.get("replay"));
  const stop=useRef(false),lock=useRef(false),heading=useRef<HTMLHeadingElement>(null),saved=useRef<HTMLSelectElement>(null);
  const list=useInfiniteQuery({queryKey:["shared-directory",replayMode],initialPageParam:null as string|null,
    queryFn:({signal,pageParam})=>directory(pageParam,signal,replayMode),getNextPageParam:p=>p.next});
  const accounts=list.data?.pages.flatMap(p=>p.accounts) || [];
  const strategies=useQuery(replayDraftsQuery);
  const origin=useQuery({queryKey:["recorded-source",source],enabled:!!source,queryFn:async({signal})=>{
    if (!isAccountId(source)) throw new Error("Select a saved source run.");
    const value=await api("joint-source?run="+source,undefined,signal);
    if (!isRecordedSource(value) || value.run!==source || value.windows.some(w=>w.run!==source || w.leader!==value.leader))
      throw new Error("The recorded windows do not match this run.");
    return value;
  }});
  const choices=(strategies.data || []).filter(d=>!source || d.address===origin.data?.leader);
  const chosen=origin.data?.windows.find(w=>w.digest===windowId) ?? origin.data?.windows[0];

  function show(r:Report) {
    setReport(r);setSelected(r.shared_account_id);setBlocked(false);
    history.replaceState(null,"","/joint-shadow?replay="+r.shared_account_id);
  }
  useEffect(()=>{
    const id=new URLSearchParams(location.search).get("replay");
    const controller=new AbortController();
    if (id) read(id,controller.signal).then(r=>{if (!controller.signal.aborted) show(r)})
      .catch(e=>{if (!controller.signal.aborted) setMessage(reason(e))});
    return ()=>{stop.current=true;controller.abort()};
  },[]);
  async function act(work:()=>Promise<void>) {
    if (lock.current) return;
    lock.current=true;setBusy(true);
    try {await work();}
    catch(e) {
      let text=reason(e);
      if (report) {
        try {show(await read(report.shared_account_id));text+=" The latest saved evidence is shown.";}
        catch {setBlocked(true);text+=" Showing the last loaded evidence. Refresh before retrying.";}
      } else text+=" Check the original request before retrying.";
      setMessage(text);
    } finally {lock.current=false;setBusy(false);}
  }
  async function create() {
    const a=choices.find(d=>d.id===first),b=choices.find(d=>d.id===second);
    if (!a || !b || a.id===b.id) throw new Error("Choose two distinct saved drafts.");
    const revisions=[[a.id,a.revision],[b.id,b.revision]];
    if (source && !chosen) throw new Error("Select a recorded observation window.");
    if (!source && (!file || file.size>262144)) throw new Error("Choose a JSON file of up to 256 KiB.");
    const input={drafts:revisions,cash:cash.trim(),...(source ? {source,window:chosen!.digest} :
      {tape:await file!.text(),start_ms:Date.parse(start+"Z")})};
    const key=await submission(input);
    let r:Report;
    if (key.retry) {
      // The saved identity is read back before retrying a post whose outcome is unknown.
      // Reusing the same id and body is safe under the server's frozen-input comparison.
      try {r=await read(key.id);}
      catch (error) {
        if (!(error instanceof WorkspaceRequestError) || error.status!==404) throw error;
        r=verified(await api("joint-start",{shared_account_id:key.id,...input}),key.id);
      }
    } else r=verified(await api("joint-start",{shared_account_id:key.id,...input}),key.id);
    if (r.config.members[a.id]?.revision!==a.revision || r.config.members[b.id]?.revision!==b.revision ||
        decimalText(r.request.starting_cash_usd)!==decimalText(input.cash) ||
        r.request.recorded?.digest!==(source ? chosen?.digest : undefined))
      throw new Error("The returned replay does not contain the selected revisions and observation source.");
    sessionStorage.removeItem(submissionKey);show(r);setSetupOpen(false);
    setMessage("Shared account saved. Step once to inspect its next decision.");heading.current?.focus();
  }
  async function mutate(action:string,member?:string) {
    if (!report || blocked) return;
    const r=verified(await api("joint-"+action,{shared_account_id:report.shared_account_id,version:report.version,...(member ? {member} : {})}),report.shared_account_id);
    show(r);setMessage(action==="release" ? "Restored replay released. Member entry pauses are preserved." : "Saved replay evidence updated.");
  }
  async function play() {
    if (!report || blocked) return;
    stop.current=false;setPlaying(true);
    let version=report.version,count=0,done=false;
    try {
      while (!done && !stop.current && count<257) {
        const v=await api("joint-step",{shared_account_id:report.shared_account_id,version,compact:true});
        if (!v || typeof v!=="object" || !("version" in v) || typeof v.version!=="string" ||
            !("shared_account_id" in v) || v.shared_account_id!==report.shared_account_id || !("finished" in v) ||
            typeof v.finished!=="boolean" || v.version===version && !v.finished) throw new Error("Cannot verify the latest replay step.");
        version=v.version;done=v.finished;setMessage("Processed "+(++count)+" steps.");
      }
      show(await read(report.shared_account_id));setMessage(done ? "Replay finished." : "Playback stopped. Confirmed steps are saved.");
    } finally {setPlaying(false);}
  }
  async function older() {
    const result=await list.fetchNextPage();
    if (result.isFetchNextPageError) setMessage("Previously loaded replays are still available.");
    else {setMessage("Older replays added to Saved replays.");saved.current?.focus();}
  }
  return <><Navigation area="shadow"/><main id="content" className="frame forward-workspace"><h1>Shared-account replays</h1>
    <p>Replay two saved strategies against one simulated USD balance and the same finite market depth.</p>
    <p id="feedback" role="status">{message}</p><div className="forward-columns evidence-layout">
    <aside className="forward-panel"><h2>Open a replay</h2>
      <form onSubmit={e=>{e.preventDefault();void act(async()=>{show(await read(selected));setSetupOpen(false);heading.current?.focus();})}}>
        <label>Saved replays<select ref={saved} required value={selected} onChange={e=>setSelected(e.target.value)} disabled={busy}>
          <option value="">Select a replay</option>{accounts.map(a=><option key={a.id} value={a.id}>{a.names.join(" + ")} · {a.id}</option>)}
          {report && !accounts.some(a=>a.id===report.shared_account_id) && <option value={report.shared_account_id}>{report.shared_account_id}</option>}
        </select></label><button disabled={busy}>Open replay</button>
        {list.hasNextPage && <button type="button" aria-disabled={list.isFetchingNextPage} onClick={()=>{if (!list.isFetchingNextPage) void older()}}>
          {list.isFetchNextPageError ? "Retry older replays" : "Load older replays"}</button>}</form>
      {list.isError && !list.data && <p role="alert">{reason(list.error)} <button onClick={()=>void list.refetch()}>Retry directory</button></p>}
      <details id="setup" open={setupOpen} onToggle={e=>setSetupOpen(e.currentTarget.open)}><summary>Create a replay</summary>
      <form onSubmit={e=>{e.preventDefault();void act(create)}}><fieldset disabled={busy}><legend>Strategy revisions and capital</legend>
        {([["First strategy",first,setFirst],["Second strategy",second,setSecond]] as const).map(([label,id,change])=><label key={label}>{label}
          <select required value={id} onChange={e=>change(e.target.value)}><option value="">Select a saved strategy</option>
            {choices.map(d=><option key={d.id} value={d.id}>{d.name} (revision {d.revision}) · {d.id}</option>)}</select></label>)}
        {strategies.isError && <p role="alert">{reason(strategies.error)} <button type="button" onClick={()=>void strategies.refetch()}>Retry drafts</button></p>}
        {!strategies.isLoading && choices.length<2 && <p>Save two eligible strategy drafts before creating a replay.</p>}
        <label>Shared starting cash (USD)<input required inputMode="decimal" pattern="[0-9]+([.][0-9]{1,2})?" value={cash} onChange={e=>setCash(e.target.value)}/></label>
        {source ? <><label>Recorded observation window<select required value={chosen?.digest || ""} onChange={e=>setWindowId(e.target.value)}>
          {origin.data?.windows.map((w,i)=><option key={w.digest} value={w.digest}>Window {i+1} · {w.count} observations</option>)}</select></label>
          {chosen && <p>{windowText(chosen)}</p>}{origin.data && <p id="source-info">{sourceLabel(origin.data.source)} · {origin.data.gaps} recorded gaps or conflicts · {origin.data.excluded} observations excluded. Missing data between windows is unknown.</p>}
          {origin.isError && <p role="alert">{reason(origin.error)} <button type="button" onClick={()=>void origin.refetch()}>Retry source</button></p>}
          <a href="/joint-shadow">Use a JSON file instead</a></> : <>
          <label>Start time (UTC)<input required type="datetime-local" step="0.001" value={start} onChange={e=>setStart(e.target.value)}/></label>
          <label>Observation file (JSON)<input required type="file" accept=".json,application/json" onChange={e=>setFile(e.target.files?.[0] ?? null)}/></label>
          <p>Use 1 to 64 recorded observations, up to 256 KiB. At equal receipt times, eligible buys use ascending draft UUID.</p></>}
        <button disabled={choices.length<2 || (!!source && !chosen)}>Create simulated replay</button>
        <p>Each confirmed creation starts a separate simulated account.</p></fieldset></form></details>
      <a href="/joint-shadow?forward">Open shared Shadow accounts</a> · <a href="/saved">Manage saved drafts</a></aside>
      <section className="forward-panel"><h2 ref={heading} tabIndex={-1}>Account evidence</h2>
        {report ? <><div className="run-actions">{!report.finished && <>
          <button disabled={busy || blocked || report.state.restore_hold} onClick={()=>void act(()=>mutate("step"))}>Step once</button>
          <button disabled={busy || blocked || report.state.restore_hold} onClick={()=>void act(play)}>Run remaining tape</button></>}
          {playing && <button onClick={()=>{stop.current=true}}>Stop after this step</button>}
          <button disabled={busy} onClick={()=>void act(async()=>{show(await read(report.shared_account_id));setMessage("Evidence refreshed.")})}>Refresh evidence</button>
          {report.state.restore_hold && <button disabled={busy || blocked} onClick={()=>void act(()=>mutate("release"))}>Release restored replay</button>}</div>
          <ReplayEvidence r={report} blocked={busy || blocked} control={(a,m)=>void act(()=>mutate(a,m))}/></> :
          <p>Open a saved replay or create one to inspect the shared account.</p>}</section></div></main></>;
}
