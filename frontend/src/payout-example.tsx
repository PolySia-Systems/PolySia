import type {IndependentRun} from "./generated/types";
import {amount, signedAmount} from "./display-format";

type Scenario = NonNullable<IndependentRun["settlement_scenarios"]>[string];

export function PayoutExample({scenario,disputed,spendable,reserved}:{
  scenario?:Scenario; disputed:boolean; spendable:string; reserved:string
}) {
  if (disputed || scenario?.status==="disputed") return <p>Settlement is disputed. The payout and net result are unknown.</p>;
  if (scenario?.status!=="illustrated") return <p>{scenario?.status==="previous_sale"
    ? "Some shares were sold. The cost of the remaining shares is unavailable."
    : "A payout example requires an identified binary holding and its recorded purchase cost."}</p>;
  return <details className="entry-illustration">
    <summary>Payout if held to resolution</summary>
    <p>{amount(scenario.shares)} filled shares cost {amount(scenario.purchase_cost_usd)} simulated USD,
      including the modeled purchase fee. This example assumes no further sale and no additional settlement fee.</p>
    <dl>
      <div><dt>Win · 1 USD per share</dt><dd>{amount(scenario.win_gross_usd)} USD gross · {signedAmount(scenario.win_net_usd)} USD net</dd></div>
      <div><dt>Loss · 0 USD per share</dt><dd>{amount(scenario.loss_gross_usd)} USD gross · {signedAmount(scenario.loss_net_usd)} USD net</dd></div>
      <div><dt>Spendable now · whole run</dt><dd>{amount(spendable)} USD</dd></div>
      <div><dt>Reserved now · whole run</dt><dd>{amount(reserved)} USD</dd></div>
    </dl>
    <p>Gross payout becomes receivable at resolution. Spendable cash changes when the simulation records its return.</p>
  </details>;
}
