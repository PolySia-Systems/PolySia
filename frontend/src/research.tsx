import {Component,type ReactNode,lazy,Suspense,useCallback,useMemo,useState} from "react";
import {useInfiniteQuery,useQueries,useQuery,useQueryClient} from "@tanstack/react-query";
import {ArrowLeft,ArrowRight,Bookmark,Check,Copy,ExternalLink,GitCompareArrows,ListFilter,Search} from "lucide-react";
import {Button} from "./components/ui/button";
import {Navigation} from "./navigation";
import {addressName,addressPattern,amount,board,detail,families,localTime,periods,saveSelection,search,topic,topics,standingQuery,workspaceQuery,type Scope,type Preferences} from "./research-api";
import {BudgetCheck,BookmarkEditor,DisplaySettings,LinkedPeriods} from "./research-decisions";
import {BoardTable} from "./research-table";
import {StrategyBuilder,openBuilder} from "./strategy-builder";
import type {ResearchDetail,ResearchStanding,ResearchWorkspace} from "./generated/types";
import "./research.css";
const HistoryChart=lazy(()=>import("./research-chart"));
class ChartBoundary extends Component<{children:ReactNode},{failed:boolean}> {
  state={failed:false};
  static getDerivedStateFromError() {return {failed:true}}
  render() {
    return this.state.failed ? <p role="status">Chart unavailable. Open Exact observations below for the reported values, or <a href={location.href}>reload the profile</a>.</p> : this.props.children;
  }
}
const panels={history:"PnL history",positions:"Open positions",activity:"Activity",closed:"Closed positions",statistics:"Wallet statistics"};
const initial=new URLSearchParams(location.search);
const readScope=(period:Scope["period"]):Scope=>({
  family:initial.get("family")==="combos" ? "combos" : initial.get("family")==="perps" ? "perps" : "predictions",
  ...(!["combos","perps"].includes(initial.get("family")??"") && {category:topic(initial.get("category"))}),
  period:Object.hasOwn(periods,initial.get("period")??"") ? initial.get("period") as Scope["period"] : period,
  sort:initial.get("sort")==="volume" ? "volume" : "pnl"
});
function link(path:string,scope:Scope,selected:string[],extra:Record<string,string>={}) {
  const values=new URLSearchParams({...scope,...extra});
  if(scope.family!=="predictions") values.delete("category");
  if(selected.length) values.set("compare",selected.join(","));
  return path+"?"+values;
}
function Notice({error,retry}:{error:Error|null;retry:()=>void}) {return error && <div className="research-error" role="alert">{error.message} <Button variant="outline" onClick={retry}>Retry</Button></div>}
function Stamp({data,zone}:{data:{source:string;observed_at:string;stale:boolean};zone:string}) {return <p className="stamp">{data.stale && <strong>Cached evidence · </strong>}{data.source} · <time dateTime={data.observed_at}>{localTime(data.observed_at,zone)}</time></p>}
function ProfileSearch({scope,selected}:{scope:Scope;selected:string[]}) {
  const term=initial.get("q")?.trim()??"";
  const [input,setInput]=useState(term);
  const [invalid,setInvalid]=useState("");
  const q=useInfiniteQuery({queryKey:["profile-search",term],enabled:!!term,initialPageParam:null as string|null,
    queryFn:({signal,pageParam})=>search(term,pageParam,signal),getNextPageParam:last=>last.next_cursor});
  function submit(e:React.FormEvent) {
    e.preventDefault();let next=input.trim();
    if(next.startsWith("https:") || next.includes("://")){
      try {const url=new URL(next);if(url.protocol!=="https:" || url.host!=="polymarket.com" || url.username || url.password || !/^\/(?:profile\/|@)[\w.-]+\/?$/.test(url.pathname)) throw Error();
        next=url.pathname.replace(/^\/(?:profile\/|@)/,"").replace(/\/$/,"");
      } catch {setInvalid("Use a Polymarket profile URL, a trader name or a public wallet address.");return}
    }
    const normalized=next.toLowerCase();
    if(/^0x/i.test(next) && !addressPattern.test(normalized)) {setInvalid("A public wallet address needs 40 hexadecimal characters after 0x.");return}
    location.href=addressPattern.test(normalized) ? link("/trader",scope,selected,{address:normalized}) : link("/",scope,selected,next?{q:next.replace(/^@/,"")}:{});
  }
  return <section className="search-block"><form onSubmit={submit} role="search"><label htmlFor="find-trader">Find a trader</label>
    <div className="search-field"><Search aria-hidden="true"/><input id="find-trader" value={input} onChange={e=>{setInput(e.target.value);setInvalid("")}} placeholder="Name, profile URL or wallet address" maxLength={240}/><Button type="submit">Search</Button></div>
    </form>{invalid && <p role="alert">{invalid}</p>}{term && <div className="search-results"><h2>Results for “{term}”</h2>
    <Notice error={q.error} retry={()=>void q.refetch()}/>{q.isLoading && <p role="status">Searching public profiles…</p>}
    {q.data?.pages.flatMap(p=>p.profiles).map(r=><a key={r.address} href={link("/trader",scope,selected,{address:r.address,q:term})}>{addressName(r)} <ArrowRight/></a>)}
    {q.data && !q.data.pages.some(p=>p.profiles.length) && <p>No public profile matched this search. Try a wallet address or another name.</p>}
    {q.hasNextPage && <Button variant="outline" onClick={()=>void q.fetchNextPage()}>More profiles</Button>}</div>}</section>;
}
type Shared={scope:Scope;selected:string[];toggle:(address:string)=>void;zone:string};
function Discovery({scope,selected,toggle,zone,workspace,launch,ready}:Shared&{workspace:Work;launch:Launch;ready:boolean}) {
  const pages=useInfiniteQuery({queryKey:["research-board",scope],enabled:ready,initialPageParam:null as string|null,
    queryFn:({signal,pageParam})=>board(scope,pageParam,signal),getNextPageParam:last=>last.next_cursor});
  const first=pages.data?.pages[0],last=pages.data?.pages.at(-1);
  const rows=useMemo(()=>[...new Map(pages.data?.pages.flatMap(p=>p.rows.map(r=>[r.address,r] as const))).values()],[pages.data]);
  const href=useCallback((address:string)=>link("/trader",scope,selected,{address,...initial.has("q") && {q:initial.get("q")!}}),[scope,selected]);
  function filter(change:Partial<Scope>) {location.href=link("/",{...scope,...change},change.family || change.period ? [] : selected,initial.has("q") ? {q:initial.get("q")!} : {})}
  return <><header className="research-heading"><div><h1>Trader discovery</h1><p>Explore public performance and compare the evidence behind each trader.</p></div></header>
    <ProfileSearch scope={scope} selected={selected}/>
    {scope.family==="predictions" && workspace && <BudgetCheck workspace={workspace} selected={selected} scope={scope} launch={launch}/>}
    <div className="research-layout"><section className="research-panel"><header className="panel-title"><h2>Public rankings</h2>{first && <span>{rows.length} loaded</span>}</header>
      <div className="board-filters"><ListFilter aria-hidden="true"/><label>Instrument<select value={scope.family} onChange={e=>filter({family:e.target.value as Scope["family"],sort:"pnl"})}>{Object.entries(families).map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
      {scope.family==="predictions" && <label>Topic<select value={scope.category??"overall"} onChange={e=>filter({category:topic(e.target.value)})}>{Object.entries(topics).map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>}
      <label>Period<select value={scope.period} onChange={e=>filter({period:e.target.value as Scope["period"]})}>{Object.entries(periods).map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
      <label>Rank by<select value={scope.sort} onChange={e=>filter({sort:e.target.value as Scope["sort"]})}><option value="pnl">PnL</option>{scope.family!=="combos" && <option value="volume">Volume</option>}</select></label></div>
      {first && <BoardTable rows={rows} definitions={first.definitions} selected={selected} change={toggle} href={href}/>}
      {pages.isLoading && <p className="loading-state" role="status">Loading public rankings…</p>}
      {first && !rows.length && <p className="panel-copy">No ranked traders returned for this scope. Search for a public profile above.</p>}
      {pages.isFetchNextPageError && pages.error && "status" in pages.error && [400,409].includes(Number(pages.error.status)) ?
        <div className="research-error" role="alert">{pages.error.message} <Button variant="outline" onClick={()=>void pages.refetch()}>Reload first page</Button></div> :
        <Notice error={pages.error} retry={()=>void (pages.isFetchNextPageError?pages.fetchNextPage():pages.refetch())}/>}
      {first && <footer className="table-foot"><Stamp data={first} zone={zone}/>{pages.hasNextPage && <Button variant="outline" disabled={pages.isFetching} onClick={()=>void pages.fetchNextPage()}>Load more</Button>}</footer>}
      {last && (last.stale || pages.isError) && <p className="panel-copy" role="status">Showing the last available rows for this scope.</p>}</section>
      <aside className="research-side"><Comparison scope={scope} selected={selected} toggle={toggle} zone={zone}/>
      {first && <section className="scope-notes"><h2>Reading this board</h2><dl><div><dt>PnL · {first.definitions.pnl.unit}</dt><dd>{first.definitions.pnl.meaning}</dd></div><div><dt>Volume · {first.definitions.volume.unit}</dt><dd>{first.definitions.volume.meaning}</dd></div></dl><p>{first.coverage}</p></section>}</aside></div></>;
}
function Comparison({scope,selected,toggle,zone}:Shared) {
  const data=useQueries({queries:selected.map(address=>standingQuery(scope,address))});
  const base=data.find(q=>q.data)?.data?.definitions;
  return <section className="compare-panel"><h2><GitCompareArrows aria-hidden="true"/>Compare traders</h2>
    {!selected.length ? <p>Select up to three traders to compare their standing in the same period.</p> : <><p>{families[scope.family]} · {periods[scope.period]} · PnL standing</p>
    <div className="comparison-list">{selected.map((addr,i)=>{const q=data[i],s=q.data,r=s?.rows[0];return <div className="comparison-row" key={addr}>
      <a href={link("/trader",scope,selected,{address:addr})}>{addressName(r??{address:addr,name:""})}</a>
      {s && s.definitions.pnl.id===base?.pnl.id && s.definitions.volume.id===base.volume.id ? <><div>Rank {r?.rank??"unranked"} · {amount(r?.pnl)} {s.definitions.pnl.unit}</div><div>Volume · {amount(r?.volume)} {s.definitions.volume.unit}</div><Stamp data={s} zone={zone}/></> : s && <p>These metric definitions differ. Compare each profile separately.</p>}
      {q.isLoading && <p role="status">Reading standing…</p>}<Notice error={q.error} retry={()=>void q.refetch()}/>
      <Button variant="link" onClick={()=>toggle(addr)}>Remove<span className="sr-only"> {addr}</span></Button></div>})}</div></>}</section>;
}
function DetailPanel({family,address,zone}:{family:Scope["family"];address:string;zone:string}) {
  const [panel,setPanel]=useState<ResearchDetail["panel"]>("history");
  const q=useInfiniteQuery({queryKey:["research-detail",family,address,panel],initialPageParam:null as string|null,
    queryFn:({signal,pageParam})=>detail(family,address,panel,pageParam,signal),getNextPageParam:last=>last.next_cursor});
  const page=q.data?.pages[0],rows=q.data?.pages.flatMap(p=>p.rows)??[];
  return <section className="research-panel"><div className="panel-title"><h2>Trader evidence</h2></div>
    <div className="detail-tabs" aria-label="Evidence type">{Object.entries(panels).map(([v,l])=><button type="button" key={v} aria-pressed={v===panel} onClick={()=>setPanel(v as typeof panel)}>{l}</button>)}</div>
    <Notice error={q.error} retry={()=>void (q.isFetchNextPageError?q.fetchNextPage():q.refetch())}/>{q.isLoading && <p className="loading-state" role="status">Reading {panels[panel].toLowerCase()}…</p>}
    {page && <div className="detail-content"><p>{page.coverage}</p>{page.reason && <p>{page.reason}</p>}
      {panel==="history" && <ChartBoundary><Suspense fallback={<p>Loading chart…</p>}><HistoryChart rows={rows} zone={zone}/></Suspense></ChartBoundary>}
      {!rows.length && !page.reason && <p>No observations returned for this panel.</p>}
      {!!rows.length && <details open={panel!=="history"} key={panel}><summary>{panel==="history" ? "Exact observations" : "Reported records"} ({rows.length})</summary><div className="scroll-table"><table><thead><tr><th>Market or measure</th><th>Value</th><th>Time</th></tr></thead><tbody>{rows.map((r,i)=><tr key={i}><td>{r.label}{r.market && r.market!==r.label && <small>{r.market}</small>}{r.action && <small>{r.action}</small>}</td><td>{amount(r.value)} {r.unit}</td><td>{r.at ? localTime(r.at,zone) : "Unavailable"}</td></tr>)}</tbody></table></div></details>}
      <Stamp data={page} zone={zone}/>{q.hasNextPage && <Button variant="outline" disabled={q.isFetching} onClick={()=>void q.fetchNextPage()}>More records</Button>}</div>}</section>;
}
type Work=ResearchWorkspace|undefined;
export type Launch=(origin:HTMLButtonElement,trader:{address:string;name:string},item?:ResearchWorkspace["drafts"][number],mode?:"edit"|"duplicate",preferences?:Preferences)=>void;
function Profile({scope,selected,toggle,zone,workspace,launch}:{workspace:Work;launch:Launch}&Shared) {
  const address=initial.get("address")?.toLowerCase()??"";
  const q=useQuery(standingQuery(scope,address)),s=q.data,r=s?.rows[0];
  const client=useQueryClient();
  const [pending,setPending]=useState(false),[message,setMessage]=useState("");
  const bookmark=workspace?.selections.find(i=>i.address===address && i.family===scope.family);
  const saved=bookmark?.visible;
  const drafts=workspace?.drafts.filter(i=>i.address===address)??[];
  async function save(s:ResearchStanding) {
    setPending(true);setMessage("");
    try {await saveSelection(s);await client.invalidateQueries({queryKey:workspaceQuery.queryKey});setMessage("Trader saved.")}
    catch(problem){await client.invalidateQueries({queryKey:workspaceQuery.queryKey});setMessage(problem instanceof Error ? problem.message+" Check Saved workspace before retrying." : "Check Saved workspace before retrying.")}
    finally {setPending(false)}
  }
  const name=addressName(r??{address,name:bookmark?.name??""});
  const fromSaved=initial.get("from")==="saved";
  return <><a className="back-link" href={fromSaved ? "/saved" : link("/",scope,selected,initial.has("q")?{q:initial.get("q")!}:{})}><ArrowLeft/>{fromSaved ? "Back to saved workspace" : "Back to discovery"}</a>
    {!addressPattern.test(address) ? <p role="alert">This profile needs a valid public wallet address.</p> : <><header className="research-heading"><div><h1>{name}</h1><p>{families[scope.family]} trader · {periods[scope.period]} standing</p></div></header>
    <div className="identity-line"><code>{address}</code><Button aria-label="Copy wallet address" variant="ghost" onClick={()=>void navigator.clipboard.writeText(address).then(()=>setMessage("Wallet address copied.")).catch(()=>setMessage("Select the displayed address to copy it."))}><Copy/></Button>
    <a href={"https://polymarket.com/profile/"+address} rel="noreferrer" target="_blank">Public profile <ExternalLink/></a></div>
    <Notice error={q.error} retry={()=>void q.refetch()}/>{q.isLoading && <p className="loading-state" role="status">Reading the public standing…</p>}
    {bookmark && <BookmarkEditor item={bookmark} zone={zone}/>}
    {s && <><dl className="metric-strip"><div><dt>Official PnL rank</dt><dd>{r?.rank ? "#"+r.rank : "Unranked"}</dd></div><div><dt>PnL · {s.definitions.pnl.unit}</dt><dd className={r?.pnl?.startsWith("-") ? "loss" : "gain"}>{amount(r?.pnl)}</dd></div><div><dt>Volume · {s.definitions.volume.unit}</dt><dd>{amount(r?.volume)}</dd></div></dl>
    <p className="coverage">{s.coverage}</p><Stamp data={s} zone={zone}/><div className="research-actions">
      {!bookmark && <Button disabled={pending || !s.observation_id || !workspace} onClick={()=>void save(s)}><Bookmark/>{pending?"Saving…":"Save trader"}</Button>}
      {saved && <a className="saved-link" href="/saved"><Check/>Saved workspace</a>}
      {saved && scope.family==="predictions" && (drafts.length>1 ? <a href="/saved">View {drafts.length} drafts</a> : <Button onClick={e=>launch(e.currentTarget,{address,name},drafts[0])}>{drafts.length ? "Edit draft" : "Open Strategy Builder"}<ArrowRight/></Button>)}
      <Button variant="outline" disabled={!selected.includes(address) && selected.length>=3} onClick={()=>toggle(address)}><GitCompareArrows/>{selected.includes(address)?"Remove from comparison":"Add to comparison"}</Button></div></>}
      {s && <Button variant="link" disabled={q.isFetching} onClick={()=>void q.refetch()}>Refresh standing</Button>}
      <p role="status">{message}</p><div className="research-layout"><DetailPanel family={scope.family} address={address} zone={zone}/><Comparison scope={scope} selected={selected} toggle={toggle} zone={zone}/></div></>}</>;
}
function Saved({workspace,launch}:{workspace:Work;launch:Launch}) {
  return <><header className="research-heading"><div><h1>Saved workspace</h1><p>Revisit a trader or continue a saved strategy revision.</p></div></header>
    {workspace && <div className="saved-layout"><DisplaySettings workspace={workspace}/><section className="research-panel"><div className="panel-title"><h2>Saved traders</h2><span>{workspace.selections.filter(s=>s.visible).length}</span></div>
    {workspace.selections.filter(s=>s.visible).map(s=><article className="saved-row" key={s.family+s.address}><div><a href={link("/trader",{family:s.family,period:s.evidence.period,sort:"pnl",category:topic(s.evidence.category)},[],{address:s.address,from:"saved"})}>{s.label||addressName(s)}</a><small>{families[s.family]} · {s.address}</small>{s.note && <p>{s.note}</p>}</div>
    {s.family==="predictions" && <div className="research-actions"><a href={"/selection-review?address="+s.address}>Review saved rank</a>{!workspace.drafts.some(d=>d.address===s.address) && <Button variant="outline" onClick={e=>launch(e.currentTarget,s)}>Build draft</Button>}</div>}</article>)}
    {!workspace.selections.some(s=>s.visible) && <p className="panel-copy">Save a public trader from their profile. <a href="/">Discover traders</a></p>}</section>
    {workspace.selections.some(s=>!s.visible) && <details className="budget-check"><summary>Hidden bookmarks</summary>{workspace.selections.filter(s=>!s.visible).map(s=><div key={s.family+s.address}><a href={link("/trader",{family:s.family,period:s.evidence.period,sort:"pnl",category:topic(s.evidence.category)},[],{address:s.address,from:"saved"})}>{s.label||addressName(s)} · {families[s.family]}</a></div>)}</details>}
    <LinkedPeriods runs={workspace.linked_runs??[]}/>
    <section className="research-panel"><div className="panel-title"><h2>Strategy drafts</h2><span>{workspace.drafts.length}</span></div>
    {workspace.drafts.map(d=><article className="saved-row" key={d.id}><div><strong>{d.name}</strong><small>Revision {d.revision} · {d.budget_usd} USD budget · {d.entry_usd} USD per entry</small></div>
    <div className="research-actions">{(["edit","duplicate"] as const).map(mode=><Button variant="outline" key={mode} onClick={e=>launch(e.currentTarget,workspace.selections.find(s=>s.family==="predictions" && s.address===d.address)??{address:d.address,name:d.address},d,mode)}>{mode==="edit"?"Edit":"Duplicate"}</Button>)}</div></article>)}
    {!workspace.drafts.length && <p className="panel-copy">Open Strategy Builder from a saved Predictions trader to create a draft.</p>}</section></div>}</>;
}
export function Research() {
  const ws=useQuery(workspaceQuery),workspace=ws.data;
  const scope=useMemo(()=>readScope(workspace?.period??"week"),[workspace?.period]);
  const [selected,setSelected]=useState(()=>[...new Set((initial.get("compare")??"").split(",").filter(v=>addressPattern.test(v)))].slice(0,3));
  const [notice,setNotice]=useState("");
  const saved=location.pathname==="/saved",profile=location.pathname==="/trader";
  const refresh=async()=>!(await ws.refetch()).error;
  const launch:Launch=(origin,trader,item,mode="edit",preferences=workspace?.preferences)=>{
    if(!preferences) return;
    openBuilder({trader,origin,item,mode,refresh,announce:setNotice,preferences});
  };
  const toggle=useCallback((addr:string)=>{
    const next=selected.includes(addr)?selected.filter(v=>v!==addr):[...selected,addr].slice(0,3);
    const url=new URL(location.href);if(next.length)url.searchParams.set("compare",next.join(","));else url.searchParams.delete("compare");
    history.replaceState(null,"",url);setSelected(next);
  },[selected]);
  const shared={scope,selected,toggle,zone:workspace?.preferences.time_zone??"UTC"};
  return <><Navigation area={saved?"saved":"discovery"}/><main id="content" className="frame research" tabIndex={-1}>
    <Notice error={ws.error} retry={()=>void ws.refetch()}/>
    {saved ? <Saved workspace={workspace} launch={launch}/> : profile ? <Profile {...shared} workspace={workspace} launch={launch}/> : <Discovery {...shared} workspace={workspace} launch={launch} ready={initial.has("period") || !ws.isLoading}/>}
    <p role="status" id="feedback">{notice}</p><StrategyBuilder/></main></>;
}
