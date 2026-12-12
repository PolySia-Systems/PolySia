import {useQuery} from "@tanstack/react-query";
import {ArrowLeft, RefreshCw} from "lucide-react";
import {Button} from "./components/ui/button";
import {Navigation} from "./navigation";
import {observationTime} from "./display-format";
import {workspaceResponse} from "./workspace-request";
import {acceptsEvidence} from "./selection-evidence";
import type {SelectionReview as Review} from "./generated/types";

const titles: Record<Review["status"], string> = {
  changed: "Rank changed", unchanged: "Rank unchanged",
  waiting: "Waiting for a new observation", missing_evidence: "Comparison unavailable",
};
const periods = {day:"Daily", week:"Weekly", month:"Monthly", all:"Lifetime"};

function Time({value}:{value:string | null}) {
  return value ? <time dateTime={value}>{observationTime(value,"source")}</time> : <>Time unavailable</>;
}

async function readReview(address: string, signal: AbortSignal) {
  // Removal is conclusive at the headers. Do not wait for or display an error body.
  const response = await workspaceResponse("selection-review?address=" + encodeURIComponent(address), {
    signal, timeoutMs:15000,
  });
  if (response.status === 404) return null;
  const failure = "The workspace could not read this selection.";
  if (!response.ok) throw new Error(failure);
  const value: unknown = await response.json().catch(error=>{
    if (error instanceof SyntaxError) throw new Error(failure);
    throw error;
  });
  if (!acceptsEvidence(value, address)) throw new Error("The response did not match this saved selection.");
  return value;
}

function Observation({title, observation}:{title:string, observation:Review["current"]}) {
  return <section className="rank-observation"><h3>{title}</h3>
    <p className="rank-number">{observation?.rank != null ? "#" + observation.rank.toLocaleString("en-US") : "Unavailable"}</p>
    <p className="observed-time"><Time value={observation?.observed_at ?? null}/></p>
  </section>;
}

function Evidence({review}:{review:Review}) {
  const movement = review.rank_change;
  const delta = movement ? movement.places.toLocaleString("en-US") + (movement.places === 1 ? " place " : " places ")
    + (movement.direction === "toward_first" ? "closer to first" : "further from first") : null;
  return <>
    <section className="rank-panel" aria-labelledby="outcome">
      <div className="rank-outcome"><h2 id="outcome">{titles[review.status]}</h2>{delta && <strong>{delta}</strong>}</div>
      <p className="rank-reason">{review.explanation}</p>
      <div className="rank-pair">
        <Observation title="At selection" observation={review.baseline}/>
        <Observation title={review.reason === "current_stale" ? "Last cached standing" : "Latest read"} observation={review.current}/>
      </div>
    </section>
    <dl className="rank-source">
      <div><dt>Source</dt><dd>{review.context?.source ?? "Unverified"}</dd></div>
      <div><dt>Ranking</dt><dd>{review.context ? periods[review.context.period] + " · "+review.context.category[0].toUpperCase()+review.context.category.slice(1)+" PnL" : "Scope unavailable"}</dd></div>
      <div><dt>Selection saved</dt><dd><Time value={review.saved_at}/></dd></div>
    </dl>
  </>;
}

export function SelectionReview() {
  const values = new URLSearchParams(location.search).getAll("address");
  const address = values.length === 1 && /^0x[0-9a-f]{40}$/i.test(values[0]) ? values[0].toLowerCase() : "";
  const query = useQuery({queryKey:["selection-review",1,address], enabled:Boolean(address), networkMode:"always",
    queryFn:({signal})=>readReview(address,signal)});
  return <><Navigation area="saved"/>
    <main id="content" className="frame rank-review" tabIndex={-1}>
      <a className="back-link" href="/saved"><ArrowLeft aria-hidden="true"/>Saved workspace</a>
      <h1>Saved rank review</h1>
      {address && <p className="rank-identity"><span>Trader</span> <code>{address}</code></p>}
      <div role="status" className="review-status">
        {!address ? "Choose a trader from the saved workspace."
          : query.isError ? (query.data ? "Showing the last successful comparison. " : "") + query.error.message
          : query.isFetching ? "Reading the saved selection and provider standing…"
          : query.data === null ? "This trader is not in the saved workspace." : ""}
      </div>
      {query.data && <Evidence review={query.data}/>}
      {address && <Button variant="outline" aria-disabled={query.isFetching} onClick={()=>{
        if (!query.isFetching) void query.refetch();
      }}><RefreshCw aria-hidden="true"/>Refresh comparison</Button>}
    </main></>;
}
