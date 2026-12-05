"use strict";

const evidencePane = document.getElementById("run-evidence");
let periodBlobUrl = null;
function releasePeriodDownload() {
  if (periodBlobUrl) URL.revokeObjectURL(periodBlobUrl);
  periodBlobUrl = null;
}

function evidenceRows(values) {
  const list = element("dl");
  for (const [label, value] of values) {
    const row = element("div");
    row.append(element("dt", label), element("dd", value));
    list.append(row);
  }
  return list;
}

function observationCoverage(coverage) {
  const panel = element("section", undefined, "observation-coverage");
  panel.append(element("h4","Observation coverage"));
  const polls = coverage.public_polls;
  const rows = [["Distinct recorded observations",coverage.recorded_observations],["Recorded gap declarations",coverage.gap_declarations]];
  if (polls) {
    panel.append(element("p",polls.provider + " public activity, with resolution checks for open holdings.", "hint"));
    rows.unshift(["Completed public polls",polls.completed]);
    if (polls.completed) {
      rows.push(["First public batch received",observed(polls.first_receipt_ms)],["Last public batch received",observed(polls.last_receipt_ms)]);
      const tally = (value, receipts) => value === null ? "Not recorded"
        : value + " · " + receipts + " of " + polls.completed + " polls reported";
      rows.push(["Incomplete activity pages",tally(polls.incomplete_pages,polls.page_receipts)],
        ["Duplicate deliveries",tally(polls.duplicate_deliveries,polls.duplicate_receipts)]);
    }
    panel.append(evidenceRows(rows),element("p",
      "UTC periods group completed polls by the time their public data arrived. Deferred attempts are not journaled. Missed events and continuous coverage are unknown.", "hint"));
  } else {
    panel.append(element("p","Replay input uses its recorded clock. Public polling does not apply.", "hint"),evidenceRows(rows));
  }
  return panel;
}

function periodResults(period) {
  const block = element("section");
  block.append(element("h4", period.first_utc + " through " + period.last_utc + " UTC"));
  block.append(element("p", "Exported " + period.exported_at_utc + " · Journal through #" + period.journal_through_seq, "hint"));
  block.append(element("p", period.basis, "hint"));
  if (period.evidence_issue) {
    const issue = period.evidence_issue;
    block.append(element("p", "Incomplete history" + (issue.seq == null ? "" : " at entry #" + issue.seq) + " (" + issue.kind + "). " + issue.message));
  }
  if (period.cash_receipts.missing) {
    block.append(element("p", "Cash receipts unavailable for " + period.cash_receipts.missing +
      " recorded matches. Balances use their journaled fills and fees.", "hint"));
  }
  const flows = period.activity;
  if (flows) {
    block.append(element("h5", "Activity during the period"), evidenceRows([
      ["Capital allocated", "$" + flows.allocated_usd], ["Buy notional", "$" + flows.buy_gross_usd],
      ["Sale proceeds before fees", "$" + flows.sale_gross_usd], ["Fees paid", "$" + flows.fees_usd],
      ["Settlement cash returned", "$" + flows.returned_usd], ["Net cash change", "$" + flows.cash_usd]
    ]));
  }
  for (const [title, state] of [["Opening balances", period.opening], ["Closing balances", period.closing]]) {
    block.append(element("h5", title));
    if (!state) {
      block.append(element("p", "Unavailable from the recorded evidence."));
      continue;
    }
    block.append(evidenceRows([
      ["Cash", "$" + state.cash_usd], ["Reserved cash", "$" + state.reserved_usd],
      ["Spendable cash", "$" + state.spendable_usd], ["Pending intents", state.pending_intents],
      ["Awaiting settlement", "$" + state.receivable_usd]
    ]));
    if (!Object.keys(state.assets).length) block.append(element("p", "No recorded outcome holdings."));
    for (const [asset, holding] of Object.entries(state.assets)) {
      const row = element("div");
      const phase = {unresolved:"Unresolved", awaiting_return:"Awaiting return", returned:"Settled", disputed:"Settlement disputed"}[holding.settlement] || "Unrecognized settlement state";
      row.append(element("strong", asset), evidenceRows([
        ["Open shares", holding.open_units], ["Historical purchase cost", "$" + holding.purchase_cost_usd],
        ["Cumulative fees", "$" + holding.fees_usd], ["Settlement", phase], ["Receivable", "$" + holding.receivable_usd],
        ["Cash returned", "$" + holding.returned_usd]
      ]));
      block.append(row);
    }
  }
  block.append(observationCoverage(period.observation_coverage), element("p", period.corrections, "hint"));
  return block;
}

function periodPanel(id, defaultMs, runRequest) {
  const panel = document.createElement("details");
  panel.append(element("summary", "Inspect or download a UTC date range"));
  const form = document.createElement("form");
  const dates = ["First UTC date", "Last UTC date"].map(name => {
    const field = element("label", name);
    const input = document.createElement("input");
    Object.assign(input, {type:"date", required:true, min:"1970-01-01", max:"2099-12-31",
                          value:new Date(defaultMs).toISOString().slice(0, 10)});
    field.append(input);
    form.append(field);
    return input;
  });
  const button = element("button", "Show period evidence");
  const status = element("p", "", "hint");
  status.setAttribute("role", "status");
  const outputs = element("div");
  let attempt = 0;
  form.append(button);
  form.oninput = () => {
    ++attempt;
    button.disabled = false;
    status.textContent = outputs.childElementCount ? "Showing the last report. Submit the dates to update it." : "";
  };
  form.onsubmit = async event => {
    event.preventDefault();
    const [first, last] = dates.map(input => input.value);
    if (first > last) {
      status.textContent = "Choose an end date on or after the first date.";
      dates[1].focus();
      return;
    }
    const version = ++attempt;
    status.textContent = "Reading period evidence…";
    button.disabled = true;
    try {
      const result = await request("run-export?" + new URLSearchParams({run:id, from:first, through:last}));
      if (runRequest !== reading || version !== attempt) return;
      const content = periodResults(result.period);
      const download = element("a", "Download this period report");
      const url = URL.createObjectURL(new Blob([JSON.stringify(result)], {type:"application/json"}));
      releasePeriodDownload();
      periodBlobUrl = url;
      download.href = url;
      download.download = "polysia-shadow-" + id + "-" + first + "-" + last + ".json";
      outputs.replaceChildren(download, content);
      status.textContent = "Report ready. All amounts are simulated USD.";
    } catch (error) {
      if (runRequest === reading && version === attempt) {
        status.textContent = error.message + (outputs.childElementCount ? " The previous report is still available." : " Try again.");
      }
    } finally {
      if (version === attempt) button.disabled = false;
    }
  };
  panel.append(form, status, outputs);
  return panel;
}


let reading = 0;
let displayedRun = null;

function returnToRuns(id) {
  return action("Back to saved runs",()=>{
    (document.getElementById("inspect-"+id) || document.getElementById("runs-title"))?.focus();
  });
}
async function showRun(id, origin) {
  const requestId = ++reading;
  const sameRun = displayedRun?.id === id;
  const trigger = origin || document.activeElement;
  const fromReport = Boolean(origin) || evidencePane.contains(trigger) || trigger===document.body;
  const shouldFocus = () => document.activeElement === trigger || document.activeElement === document.body;
  const status = element("p","Reading run evidence…","hint");
  status.setAttribute("role","status");
  evidencePane.querySelector("[data-read-status]")?.remove();
  status.dataset.readStatus = "";
  if (sameRun) {
    evidencePane.querySelectorAll("[data-run-control]").forEach(button=>button.disabled=true);
    evidencePane.prepend(status);
  } else {
    displayedRun=null;
    releasePeriodDownload();
    evidencePane.replaceChildren(status,returnToRuns(id));
  }
  try {
    const result = await request("run?" + new URLSearchParams({run:id}));
    if (requestId !== reading) return;
    if (result.run !== id) throw new Error("The returned report belongs to a different run.");
    const {config,state} = result;
    const heading = element("h3",config.draft?.name || "Replay");
    window.dispatchEvent(new CustomEvent("shadow-run-inspected",{detail:{id,paused:state.paused,gap:state.gap}}));
    const rows = element("dl");
    for (const [label,value] of [
      ["Input",config.source],["Entry control",state.gap ? "Observation gap" : state.paused ? "Paused" : "Enabled"],
      ["Public monitoring",config.source === "public" ? (state.supervised ? "Subscribed" : "Off") : "Replay clock"],
      ["Run capacity",state.admission ? `${state.admission.entries}/${config.capacity.entry_intents} entry approvals · ${config.capacity.sales_per_outcome_per_window} sales per holding per ${config.capacity.window_ms / 60000} minutes · ${state.admission.omitted_deliveries} omitted deliveries` :
        state.intent_limit ? "Order limit reached · settlement and due cash returns continue" : state.truncated ? "Copy result truncated · settlement monitored" : state.capacity_reached ? "Observation limit · bounded exits and settlement only" : "Within declared limits"],
      ...(state.admission?.entry_capture_closed ? [["Entry capture closed",state.admission.entry_capture_closed]] : []),
      ...(state.admission?.last_omission ? [["Latest omission",state.admission.last_omission.reason]] : []),
      ["Draft revision", config.draft?.revision ?? "Replay fixture"],
      ["Exit policy",({hold_to_resolution:"Hold through resolution",proportional_source_lot:"Reduce with attributed source sales",exit_on_later_sale:"Exit on a later observed sale"})[config.policy] || "Unrecognized policy"],
      ["Last public poll",config.source === "public" ? (state.last_poll_ms ? observed(state.last_poll_ms) : "Awaiting first poll") : "Replay input"],
      ["Last source observation",result.last_observation ? observed(result.last_observation.occurred_ms) + " · " + result.last_observation.evidence.action : "None observed"],
      ["Budget",config.budget],["Spendable cash",result.spendable_usd],["Reserved",state.reserved],
      ["Pending settlement",result.pending_settlement_usd],["Simulated fees",state.fees],
      ["Open outcomes",Object.values(state.lots).filter(lot=>Number(lot.size)>0).length]
    ]) {
      const pair=element("div"); pair.append(element("dt",label),element("dd",String(value)));rows.append(pair);
    }
    const holdings = element("div");
    holdings.append(element("h4","Outcome holdings"));
    if (!Object.keys(state.lots).length) holdings.append(element("p","No simulated fills."));
    const positions = element("dl");
    for (const [asset,lot] of Object.entries(state.lots)) {
      const row = element("div");
      const phase = state.disputes?.[asset] ? "Disputed · Trading and return held" : lot.resolved ? "Resolved" : Number(lot.size) > 0 ? "Open" : "Closed";
      const owed = state.receivables.filter(item => item.asset === asset).map(item => "$" + item.amount + " due " + observed(item.due_ms));
      row.append(element("dt",asset),element("dd",lot.size + " shares · " + phase + (owed.length ? " · " + owed.join(", ") : "")));
      if (lot.future_sale_coverage_limited && Number(lot.size) > 0) {
        row.append(element("dd","Many future-dated sale identities were omitted. Some distinct sales may also be excluded. Settlement remains available."));
      }
      positions.append(row);
    }
    holdings.append(positions);
    for (const [asset, dispute] of Object.entries(state.disputes || {})) {
      holdings.append(element("p", "Payout disputed for " + asset + ". New entries are held. Previously returned: $" +
        dispute.restricted_return_usd + ". See the evidence export for the conflicting payouts."));
    }
    if (result.latest_decision) {
      const {kind,evidence,occurred_ms} = result.latest_decision;
      holdings.append(element("h4","Latest decision"),element("p",kind.replaceAll("_"," ") +
        (evidence.reason ? " · " + evidence.reason : "") + " · " + observed(occurred_ms)));
    }
    if (state.gap && result.last_gap) holdings.append(element("p","Observation gap · " + (result.last_gap.evidence.reason || "Review required")));
    const buttons=element("div",undefined,"run-actions");
    const policy = element("p", "Fixed entry $" + config.entry + " · " + config.fee_model + ". " + config.settlement_model + ".", "hint");
    if(config.source==="public") {
      const command=state.paused || state.gap ? "resume" : "pause";
      const control=action(command==="resume" ? "Resume new entries" : "Pause new entries",async()=>{
        control.disabled=true;
        try {
          await request(command,{run:id});
          if(requestId === reading) await showRun(id);
        } catch(error) {announce(error.message);} finally {if(requestId===reading) control.disabled=false;}
      });
      const toggle = action(state.supervised ? "Stop monitoring" : "Monitor public activity", async () => {
        toggle.disabled = true;
        try {
          await request(state.supervised ? "unsupervise" : "supervise", {run:id});
          if(requestId === reading) await showRun(id);
        } catch(error) {announce(error.message);} finally {if(requestId===reading) toggle.disabled=false;}
      });
      if (state.capacity_reached || state.intent_limit || Object.keys(state.disputes || {}).length) control.disabled = true;
      control.dataset.runControl = toggle.dataset.runControl = "";
      buttons.append(control,toggle);
    }
    const download=element("a","Download evidence");
    download.href="/api/run-export?" + new URLSearchParams({run:id});
    download.download="polysia-shadow-"+id+".json";
    const reuse = element("a","Use these observations in a shared replay");
    reuse.href = "/joint-shadow?" + new URLSearchParams({source:id});
    const back = returnToRuns(id);
    buttons.append(action("Refresh",()=>showRun(id)),download,reuse);
    const range = periodPanel(id, result.last_observation?.occurred_ms || config.start_ms, requestId);
    const focusReport = shouldFocus() && fromReport;
    releasePeriodDownload();
    displayedRun = {id, readAt:new Date().toISOString()};
    evidencePane.replaceChildren(heading,back,element("p",config.leader,"wallet"),rows,observationCoverage(result.observation_coverage),holdings,policy,element("p","Amounts in simulated USD. "+ result.valuation,"hint"),buttons,range);
    if (focusReport) {heading.tabIndex = -1;heading.focus();}
  } catch(error) {
    if(requestId!==reading) return;
    const moveFocus = shouldFocus();
    const retry = action("Retry",()=>showRun(id));
    status.textContent = sameRun
      ? "Showing the last verified report, read at "+displayedRun.readAt+". "+error.message
      : "Could not read the selected run. "+error.message;
    status.append(" ",retry);
    if(moveFocus) retry.focus();
  }
}
window.addEventListener("shadow-inspect",event=>{
  const {id,origin} = event.detail;
  void showRun(id,origin);
});
