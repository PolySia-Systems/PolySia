import {Component,type ReactNode,lazy,Suspense,useCallback,useEffect,useMemo,useRef,useState} from "react";
import {useInfiniteQuery,useQueries,useQuery,useQueryClient} from "@tanstack/react-query";
import {ArrowLeft,ArrowRight,Bookmark,Check,Copy,ExternalLink,GitCompareArrows,Search} from "lucide-react";
import {Button} from "./components/ui/button";
import {Navigation} from "./navigation";
import {addressName,addressPattern,amount,board,detail,families,localTime,periods,saveSelection,search,topic,topics,standingQuery,workspaceQuery,type Scope,type Preferences} from "./research-api";
import {BudgetCheck,BookmarkEditor,DisplaySettings,LinkedPeriods} from "./research-decisions";
import {BoardTable} from "./research-table";
import {StrategyBuilder,openBuilder} from "./strategy-builder";
import type {ResearchDetail,ResearchStanding,ResearchWorkspace} from "./generated/types";
import {WalletMark} from "./wallet-mark";
import {RankDistribution} from "./rank-distribution";
import {ActivityRecency} from "./activity-recency";
import {amountSign,signedAmount} from "./display-format";
import {ChartNoAxesColumn} from "lucide-react";
import "./research-workspace.css";
const HistoryChart=lazy(()=>import("./research-chart"));
class ChartBoundary extends Component<{children:ReactNode},{failed:boolean}> {
  state={failed:false};
  static getDerivedStateFromError() {return {failed:true}}
  render() {
    return this.state.failed ? <p role="status">Chart unavailable. Open Exact observations below for the reported values, or <a href={location.href}>reload the profile</a>.</p> : this.props.children;
  }
}
const panels={history:"PnL history",positions:"Open positions",activity:"Activity",closed:"Closed positions",statistics:"Wallet statistics"};
const readScope=(params:URLSearchParams,period:Scope["period"]):Scope=>({
  family:params.get("family")==="combos" ? "combos" : params.get("family")==="perps" ? "perps" : "predictions",
  ...(!["combos","perps"].includes(params.get("family")??"") && {category:topic(params.get("category"))}),
  period:Object.hasOwn(periods,params.get("period")??"") ? params.get("period") as Scope["period"] : period,
  sort:params.get("sort")==="volume" ? "volume" : "pnl"
});
function link(path:string,scope:Scope,selected:string[],extra:Record<string,string>={}) {
  const values=new URLSearchParams({...scope,...extra});
  if(scope.family!=="predictions") values.delete("category");
  if(selected.length) values.set("compare",selected.join(","));
  return path+"?"+values;
}
function Notice({error,retry}:{error:Error|null;retry:()=>void}) {return error && <div className="research-error" role="alert">{error.message} <Button variant="outline" onClick={retry}>Retry</Button></div>}
function Stamp({data,zone}:{data:{source:string;observed_at:string;stale:boolean};zone:string}) {return <p className="stamp">{data.stale && <strong>Cached evidence · </strong>}{data.source} · <time dateTime={data.observed_at} title={data.observed_at}>{localTime(data.observed_at,zone)}</time></p>}
function ProfileSearch({scope,selected,term,bookmarks}:{scope:Scope;selected:string[];term:string;bookmarks:ReadonlySet<string>}) {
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
    <div className="search-field"><Search aria-hidden="true"/><input id="find-trader" value={input} onChange={e=>{setInput(e.target.value);setInvalid("")}} placeholder="Name, URL or wallet address" maxLength={240}/><Button type="submit">Search</Button></div>
    </form>{invalid && <p role="alert">{invalid}</p>}{term && <div className="search-results"><h2>Results for “{term}”</h2>
    <Notice error={q.error} retry={()=>void q.refetch()}/>{q.isLoading && <p role="status">Searching public profiles…</p>}
    {q.data?.pages.flatMap(p=>p.profiles).map(r=><a key={r.address} href={link("/trader",scope,selected,{address:r.address,q:term})}>{addressName(r)} {bookmarks.has(r.address) && <small>Saved</small>} <ArrowRight/></a>)}
    {q.data && !q.data.pages.some(p=>p.profiles.length) && <p>No public profile matched this search. Try a wallet address or another name.</p>}
    {q.hasNextPage && <Button variant="outline" onClick={()=>void q.fetchNextPage()}>More profiles</Button>}</div>}</section>;
}
type Shared={scope:Scope;selected:string[];toggle:(address:string)=>void;zone:string};
type Surface={workspace:Work;launch:Launch};
const defaults=(period:Scope["period"]):Scope=>({family:"predictions",category:"overall",period,sort:"pnl"});
const scopeLabel=(scope:Scope)=>[families[scope.family],scope.family==="predictions" && topics[scope.category??"overall"],periods[scope.period]].filter(Boolean).join(" · ");
const searchTerm=(params:URLSearchParams)=>params.get("q")?.trim()??"";
function Discovery({scope,selected,toggle,zone,workspace,launch,ready,term,filter,inspect}:Shared&Surface&{
  ready:boolean;term:string;inspect:(address:string)=>void;filter:(next:Scope)=>void;
}) {
  const pages=useInfiniteQuery({queryKey:["research-board",scope],enabled:ready,initialPageParam:null as string|null,
    queryFn:({signal,pageParam})=>board(scope,pageParam,signal),getNextPageParam:last=>last.next_cursor,staleTime:15000});
  const first=pages.data?.pages[0],last=pages.data?.pages.at(-1);
  const rows=useMemo(()=>[...new Map(pages.data?.pages.flatMap(p=>p.rows.map(r=>[r.address,r] as const))).values()],[pages.data]);
  const href=useCallback((address:string)=>link("/trader",scope,selected,{address,...term && {q:term}}),[scope,selected,term]);
  const baseline=defaults(workspace?.period??"week");
  const filtered=scope.family!==baseline.family || scope.period!==baseline.period || scope.sort!==baseline.sort || (scope.category??"overall")!==baseline.category;
  const bookmarks=useMemo(()=>new Set(workspace?.selections.filter(item=>item.family===scope.family && item.visible).map(item=>item.address)),[workspace?.selections,scope.family]);
  const activeFilters=[scope.category && scope.category!=="overall" && topics[scope.category],scope.sort==="volume" && "Volume"].filter(Boolean).join(" · ");
  const change=(fields:Partial<Scope>)=>filter({...scope,...fields});
  const [moreFilters,setMoreFilters]=useState(false);
  const returnWallet=history.state?.standingWallet;
  const active=rows.find(row=>row.address===selected.at(-1)) ?? rows.find(row=>row.address===returnWallet);
  const restored=useRef(false);
  useEffect(()=>{
    if(!restored.current && returnWallet){
      const target=document.getElementById("standing-"+returnWallet);
      if(target){target.focus();restored.current=true}
    }
    if(!restored.current && returnWallet && !pages.isPending && !pages.isFetching && !rows.some(row=>row.address===returnWallet)){
      document.getElementById("rankings-title")?.focus();
      restored.current=true;
    }
  },[rows,returnWallet,pages.isPending,pages.isFetching]);
  return <>
    <header className="discovery-heading"><div><h1>Trader discovery</h1>
      <p>{families[scope.family]} · {periods[scope.period]} · {scope.family==="predictions" ? topics[scope.category??"overall"]+" category" : "Public standings"}</p></div>
      <ProfileSearch scope={scope} selected={selected} term={term} bookmarks={bookmarks}/></header>
    <div className="research-layout"><section className="research-panel ranking-panel" aria-labelledby="rankings-title"><header className="panel-title">
      <div><h2 id="rankings-title" tabIndex={-1}><ChartNoAxesColumn aria-hidden="true"/>Public rankings</h2>{first && <p className="ranking-count">
        {rows.length} loaded{first.total!=null ? " of "+first.total : (pages.hasNextPage ? " · More available" : "")+" · Total unknown"}
      </p>}</div>
      <a className="comparison-jump" href="#compare-traders">Compare{selected.length ? " "+selected.length+" selected" : <span className="comparison-noun"> traders</span>} <ArrowRight aria-hidden="true"/></a>
    </header>
      <div className="board-filters" data-expanded={moreFilters}><label>Instrument<select value={scope.family} onChange={e=>{
        const family=e.target.value as Scope["family"];
        filter({...scope,family,sort:"pnl",category:family==="predictions" ? "overall" : undefined});
      }}>{Object.entries(families).map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
      {scope.family==="predictions" && <label className="additional-filter" id="board-topic">Topic<select value={scope.category??"overall"} onChange={e=>change({category:topic(e.target.value)})}>{Object.entries(topics).map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>}
      <label>Period<select value={scope.period} onChange={e=>change({period:e.target.value as Scope["period"]})}>{Object.entries(periods).map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
      <label className="additional-filter" id="board-sort">Rank by<select value={scope.sort} onChange={e=>change({sort:e.target.value as Scope["sort"]})}><option value="pnl">PnL</option>{scope.family!=="combos" && <option value="volume">Volume</option>}</select></label>
      <button className="filter-disclosure" type="button" aria-expanded={moreFilters} aria-controls={scope.family==="predictions"?"board-topic board-sort":"board-sort"} onClick={()=>setMoreFilters(value=>!value)}>
        {moreFilters?"Fewer filters":activeFilters ? "Filters · "+activeFilters : "Filters"}
      </button>
      {filtered && <Button variant="link" onClick={()=>filter(baseline)}>Reset filters</Button>}</div>

      {first && <div className="source-line"><p className="coverage">{scopeLabel(scope)} · {first.definitions.pnl.meaning}</p><Stamp data={first} zone={zone}/></div>}
      {first && <BoardTable bookmarks={bookmarks} rows={rows} definitions={first.definitions} selected={selected} active={active?.address} change={toggle} inspect={inspect} href={href}/>}
      {pages.isLoading && <p className="loading-state" role="status">Loading public rankings…</p>}
      {first && !rows.length && <p className="panel-copy">No traders were returned for these filters. Change a filter or search for a public profile.</p>}
      {pages.isFetchNextPageError && pages.error && "status" in pages.error && [400,409].includes(Number(pages.error.status)) ?
        <div className="research-error" role="alert">{pages.error.message} <Button variant="outline" onClick={()=>void pages.refetch()}>Reload first page</Button></div> :
        <Notice error={pages.error} retry={()=>void (pages.isFetchNextPageError?pages.fetchNextPage():pages.refetch())}/>}
      {first && <footer className="table-foot"><div><span>{first.coverage}</span></div>{pages.hasNextPage && <Button variant="outline" disabled={pages.isFetching} onClick={()=>void pages.fetchNextPage()}>Load more</Button>}</footer>}
      {last && (last.stale || pages.isError) && <p className="panel-copy" role="status">Showing the last available rows for this scope.</p>}</section>
      <aside className="research-side">
      {first && rows.length>0 && <RankDistribution rows={rows} scopeLabel={scopeLabel(scope)} meaning={first.definitions.pnl.meaning} unit={first.definitions.pnl.unit} active={active?.address} onInspect={inspect}/>}
      <div className="research-decisions"><Comparison scope={scope} selected={selected} toggle={toggle} zone={zone}/>
      {scope.family==="predictions" && workspace && <BudgetCheck workspace={workspace} selected={selected} scope={scope} launch={launch}/>}</div>
      {first && <details className="scope-notes"><summary>Scope and definitions</summary><dl><div><dt>PnL · {first.definitions.pnl.unit}</dt><dd>{first.definitions.pnl.meaning}</dd></div><div><dt>Volume · {first.definitions.volume.unit}</dt><dd>{first.definitions.volume.meaning}</dd></div></dl><p>{first.coverage}</p></details>}</aside></div>
      </>;

}
function Comparison({scope,selected,toggle,zone}:Shared) {
  const data=useQueries({queries:selected.map(address=>standingQuery(scope,address))});
  const base=data.find(q=>q.data)?.data?.definitions;
  const comparable=(s:ResearchStanding|undefined)=>!!(s && base && s.definitions.pnl.id===base.pnl.id &&
    s.definitions.pnl.unit===base.pnl.unit && s.definitions.volume.id===base.volume.id && s.definitions.volume.unit===base.volume.unit);
  const plotted=data.flatMap(q=>{
    const value=q.data?.rows[0]?.pnl;
    return comparable(q.data) && value!=null && Number.isFinite(Number(value)) ? [value] : [];
  });
  const values=plotted.map(Number);
  const min=Math.min(0,...values),max=Math.max(0,...values),span=max-min;
  return <section className="compare-panel" id="compare-traders" tabIndex={-1} aria-labelledby="compare-title">
    <header className="compare-heading"><h2 id="compare-title"><GitCompareArrows aria-hidden="true"/>Compare traders</h2><span aria-label={selected.length+" of 3 traders selected"}>{selected.length} / 3</span></header>
    {!selected.length ? <p>Select up to three wallets to compare their standing and reported amounts.</p> : <>
    <p>{scopeLabel(scope)} · Official PnL standing</p>{base && <p>{base.pnl.meaning}</p>}
    <div className="comparison-list">{selected.map((addr,i)=>{
      const q=data[i],s=q.data,r=s?.rows[0];
      const name=addressName(r??{address:addr,name:""});
      const compatible=s && comparable(s);
      return <article className="comparison-row" key={addr}>
        <header><div className="trader-identity"><WalletMark address={addr}/><a href={link("/trader",scope,selected,{address:addr})}>{name}</a></div>
          <Button variant="link" onClick={()=>toggle(addr)}>Remove<span className="sr-only"> {name}</span></Button></header>
        {compatible ? <><dl>
          <div><dt>PnL rank</dt><dd>{r?.rank ? "#"+r.rank : "Unranked"}</dd></div>
          <div><dt>PnL · {s.definitions.pnl.unit}</dt><dd data-sign={amountSign(r?.pnl)}>{signedAmount(r?.pnl)}</dd></div>
          <div><dt>Volume · {s.definitions.volume.unit}</dt><dd>{amount(r?.volume)}</dd></div>
        </dl>
          {values.length>1 && span>0 && r?.pnl!=null && Number.isFinite(Number(r.pnl)) &&
            <div className="comparison-mark" aria-hidden="true">
              <i className="zero" style={{left:(0-min)/span*100+"%"}}/>
              <i className="comparison-fill" data-negative={Number(r.pnl)<0} style={{left:(Math.min(0,Number(r.pnl))-min)/span*100+"%",width:Math.abs(Number(r.pnl))/span*100+"%"}}/>
            </div>}
          <p className="coverage">{s.coverage}</p>{r?.volume==null && <p className="coverage">{s.definitions.volume.meaning}</p>}<Stamp data={s} zone={zone}/></> : s && <p>These metric definitions differ. Compare each profile separately.</p>}
        {q.isLoading && <p role="status">Reading standing…</p>}<Notice error={q.error} retry={()=>void q.refetch()}/>
      </article>})}</div>{values.length>1 && span>0 && <p className="plot-scale">Shared PnL scale · {amount(min===0?"0":plotted[values.indexOf(min)])} to {amount(max===0?"0":plotted[values.indexOf(max)])} {base?.pnl.unit}</p>}</>}</section>;
}
function DetailPanel({family,address,zone}:{family:Scope["family"];address:string;zone:string}) {
  const [panel,setPanel]=useState<ResearchDetail["panel"]>("history");
  const q=useInfiniteQuery({queryKey:["research-detail",family,address,panel],initialPageParam:null as string|null,
    queryFn:({signal,pageParam})=>detail(family,address,panel,pageParam,signal),getNextPageParam:last=>last.next_cursor});
  const pages=q.data?.pages??[],page=pages[0],rows=pages.flatMap(p=>p.rows);
  return <section className="research-panel"><div className="panel-title"><h2>Trader evidence</h2></div>
    <div className="detail-tabs" role="group" aria-label="Evidence type">{Object.entries(panels).map(([v,l])=><button type="button" key={v} aria-pressed={v===panel} onClick={()=>setPanel(v as typeof panel)}>{l}</button>)}</div>
    <Notice error={q.error} retry={()=>void (q.isFetchNextPageError?q.fetchNextPage():q.refetch())}/>{q.isLoading && <p className="loading-state" role="status">Reading {panels[panel].toLowerCase()}…</p>}
    {page && <div className="detail-content"><p>{families[family]} · {page.coverage}</p>
      {panel==="activity" && <ActivityRecency pages={pages}/>}
      {pages.map((item,index)=>(item.reason || item.coverage!==page.coverage) && <p key={index}>
        {pages.length>1 && <>Page {index+1} · </>}{item.coverage!==page.coverage && <>{item.coverage} </>}{item.reason}</p>)}
      {panel==="history" && <ChartBoundary><Suspense fallback={<p>Loading chart…</p>}><HistoryChart rows={rows} zone={zone}/></Suspense></ChartBoundary>}
      {!rows.length && !pages.some(item=>item.reason) && <p>No observations returned for this panel.</p>}
      {!!rows.length && <details open={panel!=="history"} key={panel}><summary>{panel==="history" ? "Exact observations" : "Reported records"} ({rows.length})</summary><div className="scroll-table"><table><thead><tr><th>Market or measure</th><th>Value</th><th>Time</th></tr></thead><tbody>{rows.map((r,i)=><tr key={i}><td>{r.label}{r.market && r.market!==r.label && <small>{r.market}</small>}{r.action && <small>{r.action}</small>}</td><td>{amount(r.value)} {r.unit}</td><td>{r.at ? localTime(r.at,zone) : "Unavailable"}</td></tr>)}</tbody></table></div></details>}
      <Stamp data={page} zone={zone}/>{q.hasNextPage && <Button variant="outline" disabled={q.isFetching} onClick={()=>void q.fetchNextPage()}>More records</Button>}</div>}</section>;
}
type Work=ResearchWorkspace|undefined;
export type Launch=(origin:HTMLButtonElement,trader:{address:string;name:string},item?:ResearchWorkspace["drafts"][number],mode?:"edit"|"duplicate",preferences?:Preferences)=>void;
function Profile({scope,selected,toggle,zone,workspace,launch,params,back}:Surface&Shared&{params:URLSearchParams;back:()=>void}) {
  const address=params.get("address")?.toLowerCase()??"";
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
  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(address);
      setMessage("Wallet address copied.");
    } catch {
      setMessage("Select the displayed address to copy it.");
    }
  }
  const name=addressName(r??{address,name:bookmark?.name??""});
  const providerProfile=scope.family==="predictions" && !q.isError && s && !s.stale && r?.address===address
    ? "https://polymarket.com/profile/"+r.address : null;
  const fromSaved=params.get("from")==="saved";
  const identity=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{if(history.state?.researchProfile)identity.current?.focus()},[address]);
  return <><a className="back-link" onClick={event=>{if(history.state?.researchProfile && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey){event.preventDefault();back()}}} href={fromSaved ? "/saved" : link("/",scope,selected,params.has("q")?{q:params.get("q")!}:{})}><ArrowLeft/>{fromSaved ? "Back to saved workspace" : "Back to discovery"}</a>
    {!addressPattern.test(address) ? <p role="alert">This profile needs a valid public wallet address.</p> : <><header className="research-heading profile-heading"><WalletMark address={address}/><div><h1 tabIndex={-1} ref={identity}>{name}</h1><p>{scopeLabel(scope)} standing</p></div></header>
    <div className="identity-line"><code>{address}</code><Button variant="outline" onClick={()=>void copyAddress()}><Copy aria-hidden="true"/>Copy wallet address</Button>
    {providerProfile && <a href={providerProfile} rel="noreferrer" target="_blank">Public profile <ExternalLink/></a>}</div>
    <Notice error={q.error} retry={()=>void q.refetch()}/>{q.isLoading && <p className="loading-state" role="status">Reading the public standing…</p>}
    {s && <><dl className="metric-strip"><div><dt>Official PnL rank</dt><dd>{r?.rank ? "#"+r.rank : "Unranked"}</dd></div><div><dt>PnL · {s.definitions.pnl.unit}</dt><dd><span data-sign={amountSign(r?.pnl)}>{signedAmount(r?.pnl)}</span><small>{s.definitions.pnl.meaning}</small></dd></div><div><dt>Volume · {s.definitions.volume.unit}</dt><dd>{amount(r?.volume)}<small>{s.definitions.volume.meaning}</small></dd></div></dl>
    <div className="standing-tools"><div><p className="coverage">{s.coverage}</p><Stamp data={s} zone={zone}/></div><div className="research-actions">
      {!bookmark && <Button disabled={pending || !s.observation_id || !workspace} onClick={()=>void save(s)}><Bookmark/>{pending?"Saving…":"Save trader"}</Button>}
      {saved && <a className="saved-link" href={"/saved#"+bookmarkAnchor(scope.family,address)}><Check aria-hidden="true"/>View saved trader</a>}
      {saved && scope.family==="predictions" && (drafts.length>1 ? <a href="/saved">View {drafts.length} drafts</a> : <Button onClick={e=>launch(e.currentTarget,{address,name},drafts[0])}>{drafts.length ? "Edit draft" : "Open Strategy Builder"}<ArrowRight/></Button>)}
      <Button variant="outline" disabled={!selected.includes(address) && selected.length>=3} onClick={()=>toggle(address)}><GitCompareArrows/>{selected.includes(address)?"Remove from comparison":"Add to comparison"}</Button>
      <Button variant="link" disabled={q.isFetching} onClick={()=>void q.refetch()}>Refresh standing</Button></div></div></>}
      <p role="status">{message}</p>
      <div className="research-layout"><DetailPanel family={scope.family} address={address} zone={zone}/>
      <aside className="research-side"><div className="research-decisions"><Comparison scope={scope} selected={selected} toggle={toggle} zone={zone}/>
      {workspace && scope.family==="predictions" && (selected.length>0 || s) && <BudgetCheck key={selected.length ? "comparison" : address} workspace={workspace} profileOnly={!selected.length} selected={selected.length ? selected : [address]} scope={scope} launch={launch}/>}{bookmark && <BookmarkEditor key={bookmark.family+bookmark.address} item={bookmark} zone={zone}/>}</div></aside></div></>}</>;
}
const bookmarkAnchor=(family:Scope["family"],address:string)=>"saved-"+family+"-"+address;
function Saved({workspace,launch}:Surface) {
  const focusedBookmark=useRef(false);
  useEffect(()=>{
    if (focusedBookmark.current || !workspace) return;
    const target=document.getElementById(location.hash.slice(1));
    if (target?.classList.contains("saved-row")) target.focus();
    focusedBookmark.current=true;
  },[workspace]);
  return <><header className="research-heading"><div><h1>Saved workspace</h1><p>Revisit a trader or continue a saved strategy revision.</p></div></header>
    {workspace && <div className="saved-layout"><DisplaySettings workspace={workspace}/><section className="research-panel"><div className="panel-title"><h2>Saved traders</h2><span>{workspace.selections.filter(s=>s.visible).length}</span></div>
    {workspace.selections.filter(s=>s.visible).map(s=><article className="saved-row" key={s.family+s.address} id={bookmarkAnchor(s.family,s.address)} tabIndex={-1}><div><a href={link("/trader",{family:s.family,period:s.evidence.period,sort:"pnl",category:topic(s.evidence.category)},[],{address:s.address,from:"saved"})}>{s.label||addressName(s)}</a><small>{families[s.family]} · {s.address}</small>{s.note && <p>{s.note}</p>}</div>
    {s.family==="predictions" && <div className="research-actions"><a href={"/selection-review?address="+s.address}>Review saved rank</a>{!workspace.drafts.some(d=>d.address===s.address) && <Button variant="outline" onClick={e=>launch(e.currentTarget,s)}>Build draft</Button>}</div>}</article>)}
    {!workspace.selections.some(s=>s.visible) && <p className="panel-copy">Save a public trader from their profile. <a href="/">Discover traders</a></p>}</section>
    {workspace.selections.some(s=>!s.visible) && <details className="budget-check"><summary>Hidden bookmarks</summary>{workspace.selections.filter(s=>!s.visible).map(s=><div key={s.family+s.address}><a href={link("/trader",{family:s.family,period:s.evidence.period,sort:"pnl",category:topic(s.evidence.category)},[],{address:s.address,from:"saved"})}>{s.label||addressName(s)} · {families[s.family]}</a></div>)}</details>}
    <LinkedPeriods runs={workspace.linked_runs??[]}/>
    <section className="research-panel"><div className="panel-title"><h2>Strategy drafts</h2><span>{workspace.drafts.length}</span></div>
    {workspace.drafts.map(d=>{
      const trader=workspace.selections.find(s=>s.family==="predictions" && s.address===d.address)??{address:d.address,name:d.address};
      return <article className="saved-row saved-draft" key={d.id} aria-labelledby={"draft-row-name-"+d.id}>
        <div>
          <strong id={"draft-row-name-"+d.id}>{d.name}</strong>
          <small>Revision {d.revision} · {d.budget_usd} USD budget · {d.entry_usd} USD per entry</small>
          <dl className="draft-identity">
            <div><dt>Wallet</dt><dd><code>{trader.address}</code></dd></div>
            <div><dt>Draft ID</dt><dd><code>{d.id}</code></dd></div>
          </dl>
        </div>
        <div className="research-actions">{(["edit","duplicate"] as const).map(mode=>
          <Button variant="outline" key={mode} onClick={e=>launch(e.currentTarget,trader,d,mode)}>{mode==="edit"?"Edit":"Duplicate"}</Button>)}</div>
      </article>;
    })}
    {!workspace.drafts.length && <p className="panel-copy">Open Strategy Builder from a saved Predictions trader to create a draft.</p>}</section></div>}</>;
}
export function Research() {
  const ws=useQuery(workspaceQuery),workspace=ws.data;
  const [params,setParams]=useState(()=>new URLSearchParams(location.search));
  const scope=useMemo(()=>readScope(params,workspace?.period??"week"),[params,workspace?.period]);
  const selected=useMemo(()=>[...new Set((params.get("compare")??"").split(",").filter(v=>addressPattern.test(v)))].slice(0,3),[params]);
  const [notice,setNotice]=useState("");
  useEffect(()=>{
    function restore() {
      setParams(new URLSearchParams(location.search));
      setNotice("");
    }
    window.addEventListener("popstate",restore);
    return ()=>window.removeEventListener("popstate",restore);
  },[]);
  const saved=location.pathname==="/saved",profile=location.pathname==="/trader";
  const refresh=async()=>{
    const result=await ws.refetch();
    return result.error ? undefined : result.data;
  };
  const launch:Launch=(origin,trader,item,mode="edit",preferences=workspace?.preferences)=>{
    if(!preferences) return;
    openBuilder({trader,origin,item,mode,refresh,announce:setNotice,preferences});
  };
  const toggle=useCallback((addr:string)=>{
    const next=selected.includes(addr)?selected.filter(v=>v!==addr):[...selected,addr].slice(0,3);
    const url=new URL(location.href);
    if(next.length) url.searchParams.set("compare",next.join(","));
    else url.searchParams.delete("compare");
    history.replaceState(history.state,"",url);
    setParams(url.searchParams);
  },[selected]);
  function inspect(address:string) {
    const term=searchTerm(params);
    history.replaceState({...history.state,standingWallet:address},"",location.href);
    const next=new URL(link("/trader",scope,selected,{address,...term && {q:term}}),location.origin);
    history.pushState({researchProfile:true},"",next);
    setParams(next.searchParams);
    setNotice("");
  }
  function filter(next:Scope) {
    const incompatible=scope.family!==next.family || scope.period!==next.period;
    const term=searchTerm(params);
    const url=new URL(link("/",next,incompatible ? [] : selected,term ? {q:term} : {}),location.origin);
    if (url.search===location.search) return;
    history.pushState(null,"",url);
    setParams(url.searchParams);
    setNotice(incompatible && selected.length ? "Comparison cleared because the instrument or period changed." : "");
  }
  const shared={scope,selected,toggle,zone:workspace?.preferences.time_zone??"UTC"};
  const surface={workspace,launch};
  return <><Navigation area={saved?"saved":"discovery"}/><main id="content" className="frame research" tabIndex={-1}>
    <Notice error={ws.error} retry={()=>void ws.refetch()}/>
    {saved ? <Saved {...surface}/> : profile ? <Profile {...shared} {...surface} params={params} back={()=>history.back()}/> :
      <Discovery {...shared} {...surface} inspect={inspect} term={searchTerm(params)} filter={filter} ready={params.has("period") || !ws.isLoading}/>}
    <StrategyBuilder notice={notice}/><p role="status" id="feedback">{notice}</p></main></>;
}
