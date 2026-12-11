import {CartesianGrid,Line,LineChart,ResponsiveContainer,Tooltip,XAxis,YAxis} from "recharts";
import type {ResearchDetail} from "./generated/types";
import {amount,localTime} from "./research-api";
export default function HistoryChart({rows,zone}:{rows:ResearchDetail["rows"];zone:string}) {
  const dates=rows.filter(r=>r.at).map(r=>({...r,epoch:Date.parse(r.at!),number:r.value===null ? null : Number(r.value)})).sort((a,b)=>a.epoch-b.epoch);
  const known=dates.filter(r=>r.number!==null && Number.isFinite(r.number));
  if (known.length<2 || dates.length!==rows.length || new Set(known.map(r=>r.unit)).size!==1 || !known[0].unit) return null;
  const unit=known[0].unit;
  const metric=known[0].label;
  if(known.some(row=>row.label!==metric)) return null;
  const day=new Intl.DateTimeFormat("en-GB",{day:"numeric",month:"short",year:"numeric",timeZone:zone});
  const intraday=day.format(dates[0].epoch)===day.format(dates.at(-1)!.epoch);
  const timeTicks=new Intl.DateTimeFormat("en-GB",intraday
    ? {hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23",timeZone:zone}
    : {day:"numeric",month:"short",timeZone:zone});
  const axisValue=new Intl.NumberFormat("en-GB",{maximumFractionDigits:8});
  return <figure className="history-figure"><figcaption>{metric} · {unit} · {intraday && day.format(dates[0].epoch)+" · "}{zone}{known.length<dates.length && " · Gaps indicate missing values"}</figcaption>
    <ResponsiveContainer width="100%" height={222}><LineChart data={dates} margin={{top:12,right:16,bottom:0,left:8}} accessibilityLayer>
      <CartesianGrid vertical={false} stroke="var(--ps-rule)"/><XAxis dataKey="epoch" type="number" domain={["dataMin","dataMax"]} scale="time" minTickGap={36} tickLine={false} axisLine={false} tickFormatter={v=>timeTicks.format(v)} stroke="var(--ps-subtle)"/>
      <YAxis domain={["auto","auto"]} width="auto" tickLine={false} axisLine={false} tickFormatter={v=>axisValue.format(v)} stroke="var(--ps-subtle)"/>
      <Tooltip content={({active,payload})=>active && payload?.[0] ? <div className="chart-tip">{localTime(payload[0].payload.at,zone)}<br/>{amount(payload[0].payload.value)} {unit}</div> : null}/>
      <Line dataKey="number" name={metric+" ("+unit+")"} stroke="var(--ps-chart)" strokeWidth={2.5} dot={{r:2}} type="linear" connectNulls={false} isAnimationActive={false}/>
    </LineChart></ResponsiveContainer></figure>;
}
