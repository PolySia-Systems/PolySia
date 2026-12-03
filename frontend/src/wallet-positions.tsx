import {useLayoutEffect, useRef} from "react";
import {createRoot, type Root} from "react-dom/client";
import type {WalletPositionPage} from "./generated/types";
import {Button} from "./components/ui/button";

type PositionsView = {
  heading:string;
  scope:string;
  observation:string;
  items:WalletPositionPage["items"];
  coverage:string;
  message:string;
  actions:{label:string;run:()=>void;disabled:boolean}[];
  focusHeading:boolean;
};

function Positions({view}:{view:PositionsView}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    if (view.focusHeading) heading.current?.focus();
  },[view]);
  return <section aria-label="Open Predictions positions" data-positions-ui="react">
    <h4 ref={heading} tabIndex={-1}>{view.heading}</h4>
    <p>{view.scope}</p>
    <small>{view.observation}</small>
    <dl>{view.items.map(row => <div key={row.asset_id} data-asset={row.asset_id}>
      <dt>{row.title} · {row.outcome || "Unknown outcome"}{row.status === "REDEEMABLE" && " · Redeemable"}</dt>
      <dd>{row.shares} shares · {row.value_usdc} USDC</dd>
    </div>)}</dl>
    <p className="hint">{view.coverage}</p>
    {view.message && <p role="status">{view.message}</p>}
    <div className="run-actions">{view.actions.map(action => <Button key={action.label} type="button"
      className="secondary outline" disabled={action.disabled} onClick={action.run}>{action.label}</Button>)}</div>
  </section>;
}

// The classic page owns the selected wallet, request lifetime and history. The
// module upgrades its position panel even when the first response arrived early.
class WalletPositions extends HTMLElement {
  declare view?:PositionsView;
  private root?:Root;
  connectedCallback() {
    this.root = createRoot(this);
    this.paint();
  }
  paint() {
    if (this.view) this.root?.render(<Positions view={this.view}/>);
  }
  disconnectedCallback() {
    this.root?.unmount();
    this.root = undefined;
  }
}
customElements.define("wallet-position-page", WalletPositions);
