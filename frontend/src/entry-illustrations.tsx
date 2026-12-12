import type {IndependentRun, ResearchShortlist} from "./generated/types";
import {amount} from "./display-format";
import "./entry-illustrations.css";

type Capacity=NonNullable<IndependentRun["entry_capacity"]>;
type Result=ResearchShortlist["results"][number];
const holds={pending:"Pending intent",paused:"Entries paused",gap:"Observation gap",disputes:"Disputed settlement"};

export function EntryCapacity({value,basis}:{value:Capacity|undefined;basis:Capacity["basis"]}) {
  const running=basis==="run_spendable";
  const title=running ? "Current entry capacity" : "Initial entry capacity";
  if(value?.basis!==basis) return <p>{title} unavailable in this receipt.</p>;
  return <section className="entry-illustration" aria-label={title}>
    <h4>{title}</h4>
    <p><strong>{value.full_allowance_entries} full-allowance {value.full_allowance_entries===1?"entry":"entries"}</strong>
      {value.hold && <> · Held: {holds[value.hold]}</>}</p>
    <dl><div><dt>{running?"Spendable after reservations":"Initial simulation budget"}</dt><dd>{amount(value.spendable_usd)} USD</dd></div>
      <div><dt>Fixed allowance</dt><dd>{amount(value.entry_usd)} USD per entry</dd></div>
      <div><dt>Full allowances covered by cash</dt><dd>{value.cash_allowances}</dd></div>
      <div><dt>Remaining entry approvals</dt><dd>{value.remaining_approvals}</dd></div></dl>
    <p>Assumes each entry uses its full allowance before any cash returns. Each requires a distinct eligible opportunity, available capture capacity and liquidity.</p>
  </section>;
}

export function EntryQuote({item}:{item:Result}) {
  const quote=item.entry_quote;
  const sample=item.sample;
  const price=typeof sample?.price==="string" && /^[0-9]+(?:\.[0-9]+)?$/.test(sample.price) ? sample.price : null;
  const tradeAt=typeof sample?.trade_at==="string" && Number.isFinite(Date.parse(sample.trade_at)) ? sample.trade_at : null;
  const observed=(value:string)=><time dateTime={value}>{value}</time>;
  return <section className="entry-illustration" aria-label="Sampled entry">
    <h4>Sampled entry</h4>
    {sample && <><p>{sample.source} · {observed(sample.observed_at)}{sample.stale && " · Cached evidence"}</p>
      <dl>{typeof sample.market==="string" && <div><dt>Market</dt><dd>{sample.market}</dd></div>}
        {typeof sample.outcome==="string" && <div><dt>Outcome</dt><dd>{sample.outcome}</dd></div>}
        {price && <div><dt>Leader buy</dt><dd>{amount(price)} USD/share {tradeAt && <>· {observed(tradeAt)}</>}</dd></div>}
        {sample.book && <><div><dt>Follower ask</dt><dd>{amount(sample.book.ask)} USD/share · {observed(sample.book.at)}</dd></div>
          <div><dt>Estimated minimum cost</dt><dd>{amount(sample.book.minimum_cost)} USD</dd></div>
          {!quote && <><div><dt>Order minimum</dt><dd>{amount(sample.book.minimum)} shares</dd></div>
            <div><dt>Visible ask depth</dt><dd>{amount(sample.book.depth)} shares</dd></div></>}</>}</dl></>}
    {quote && item.status==="observed_fit" && item.observation_id && sample && !sample.stale ?
      <><p><strong>{amount(quote.requested_shares)} shares requested</strong> at {amount(quote.ask_usd_per_share)} USD/share · {observed(quote.source_at)}</p>
        <dl><div><dt>Gross cost</dt><dd>{amount(quote.gross_usd)} USD</dd></div>
          <div><dt>Assumed fee</dt><dd>{amount(quote.assumed_fee_usd)} USD</dd></div>
          <div><dt>Full reservation</dt><dd>{amount(quote.reserve_usd)} USD</dd></div>
          <div><dt>Order minimum</dt><dd>{amount(quote.minimum_shares)} shares</dd></div>
          <div><dt>Visible ask depth</dt><dd>{amount(quote.ask_depth_shares)} shares</dd></div></dl>
        <p>Requested shares round down to hundredths. The assumed fee rounds up to millionths of a simulated USD. Depth can limit the fill.</p></>
      : <p>Share conversion unavailable for this observation.</p>}
  </section>;
}
