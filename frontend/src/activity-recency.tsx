import {useEffect,useState} from "react";
import {instant} from "./observed-time";
import type {ResearchDetail} from "./generated/types";

function age(elapsed:number) {
  const minutes=Math.floor(elapsed/60000);
  if (minutes<1) return "Less than a minute ago";
  const [count,unit]=minutes<60 ? [minutes,"minute"] : minutes<1440 ?
    [Math.floor(minutes/60),"hour"] : [Math.floor(minutes/1440),"day"];
  return count+" "+unit+(count===1 ? "" : "s")+" ago";
}

export function ActivityRecency({pages}:{pages:ResearchDetail[]}) {
  const [now,setNow]=useState(Date.now);
  useEffect(()=>{
    const timer=window.setInterval(()=>setNow(Date.now()),30000);
    return ()=>window.clearInterval(timer);
  },[]);
  let latest:bigint|null=null, exact:string|null=null;
  let future=0, undated=0, trades=0;
  const current=BigInt(now)*1000n;
  const kinds=new Set<string>();
  for (const page of pages) {
    const read=instant(page.observed_at);
    for (const row of page.rows) {
      if (!row.event_kind) {undated++;continue}
      const time=instant(row.at);
      if (time===null || read===null) {undated++;continue}
      if (time>current || time>read) {future++;continue}
      if (["trade","fill"].includes(row.event_kind.toLowerCase())) trades++;
      if (latest!==null && time<latest) continue;
      if (time!==latest) kinds.clear();
      latest=time;exact=row.at;kinds.add(row.event_kind);
    }
  }
  return <section className="activity-recency" aria-label="Latest observed activity">
    <h3>Latest observed activity</h3>
    {exact ? <><strong>{age(now-Date.parse(exact))}</strong><p>{[...kinds].join(" / ")} · <time dateTime={exact}>{exact}</time></p></> :
      <p>No attributable event time in the loaded records.</p>}
    <small>Based on {pages.length===1 ? "this page" : pages.length+" loaded pages"}.
      {trades===0 && " No dated trade or fill confirmed here."}
      {pages.some(page=>page.stale) && " Includes cached source evidence."}
      {future>0 && " Future-dated events excluded: "+future+"."}
      {undated>0 && " Records without a verified kind or time: "+undated+"."}</small>
  </section>;
}
