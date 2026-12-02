"use strict";

const runsList = document.getElementById("runs-list");
const evidencePane = document.getElementById("run-evidence");
let generation = 0;

async function showRuns() {
  const requestId = ++generation;
  runsList.textContent = "Reading saved runs…";
  try {
    const {runs} = await request("runs");
    if (requestId !== generation) return;
    runsList.replaceChildren();
    if (!runs.length) runsList.textContent = "Start a Shadow run from a saved strategy draft.";
    for (const run of runs) {
      const row = element("div",undefined,"list-item");
      const title = element("strong",run.name);
      title.append(element("span",run.source + " · " + (run.gap ? "Observation gap" : run.paused ? "Entries paused" : "Entries enabled"),"subline"));
      row.append(title,action("Inspect",()=>showRun(run.id)));
      runsList.append(row);
    }
  } catch (error) {
    if (requestId === generation) runsList.replaceChildren(element("p",error.message),action("Retry",showRuns));
  }
}
let reading = 0;
async function showRun(id) {
  const requestId = ++reading;
  evidencePane.replaceChildren(element("p","Reading run evidence…"));
  try {
    const result = await request("run?" + new URLSearchParams({run:id}));
    if (requestId !== reading) return;
    const {config,state} = result;
    const heading = element("h3",config.draft?.name || "Replay");
    const rows = element("dl");
    for (const [label,value] of [
      ["Input",config.source],["Entry control",state.gap ? "Observation gap" : state.paused ? "Paused" : "Enabled"],
      ["Public monitoring",config.source === "public" ? (state.supervised ? "Subscribed" : "Off") : "Replay clock"],
      ["Run capacity",state.truncated ? "Copy result truncated · settlement monitored" : state.capacity_reached ? "Observation limit · exits and settlement only" : "Within declared limits"],
      ["Draft revision", config.draft?.revision ?? "Replay fixture"],
      ["Exit policy",config.policy === 1 ? "Hold through resolution" : "Reduce with attributed source sales"],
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
      const phase = lot.resolved ? "Resolved" : Number(lot.size) > 0 ? "Open" : "Closed";
      const owed = state.receivables.filter(item => item.asset === asset).map(item => "$" + item.amount + " due " + observed(item.due_ms));
      row.append(element("dt",asset),element("dd",lot.size + " shares · " + phase + (owed.length ? " · " + owed.join(", ") : "")));
      positions.append(row);
    }
    holdings.append(positions);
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
          if(requestId === reading) {await showRun(id);await showRuns();}
        } catch(error) {announce(error.message);} finally {control.disabled=false;}
      });
      const toggle = action(state.supervised ? "Stop monitoring" : "Monitor public activity", async () => {
        toggle.disabled = true;
        try {
          await request(state.supervised ? "unsupervise" : "supervise", {run:id});
          if(requestId === reading) {await showRun(id);await showRuns();}
        } catch(error) {announce(error.message);} finally {toggle.disabled=false;}
      });
      if (state.capacity_reached || state.intent_limit) control.disabled = true;
      buttons.append(control,toggle);
    }
    const download=element("a","Download evidence");
    download.href="/api/run-export?" + new URLSearchParams({run:id});
    download.download="polysia-shadow-"+id+".json";
    const reuse = element("a","Use these observations in a shared replay");
    reuse.href = "/joint-shadow?" + new URLSearchParams({source:id});
    buttons.append(action("Refresh",()=>showRun(id)),download,reuse);
    const range = document.createElement("details");
    range.append(element("summary","Export a UTC date range"));
    const form=document.createElement("form");
    const dates=[];
    for (const label of ["First UTC date","Last UTC date"]) {
      const field=element("label",label), input=document.createElement("input");
      input.type="date"; input.required=true; input.min="1970-01-01"; input.max="2099-12-31";
      input.value=new Date(result.last_observation?.occurred_ms || config.start_ms).toISOString().slice(0,10);
      field.append(input); form.append(field); dates.push(input);
    }
    const savePeriod=element("button","Download period evidence");
    form.append(savePeriod); range.append(form);
    form.onsubmit=event=>{
      event.preventDefault();
      if (dates[0].value>dates[1].value) {announce("Choose an end date on or after the first date."); return;}
      const link=document.createElement("a");
      link.href="/api/run-export?"+new URLSearchParams({run:id,from:dates[0].value,through:dates[1].value});
      link.download="polysia-shadow-"+dates[0].value+"-"+dates[1].value+".json"; link.click();
    };
    evidencePane.replaceChildren(heading,element("p",config.leader,"wallet"),rows,holdings,policy,element("p","Amounts in simulated USD. "+ result.valuation,"hint"),buttons,range);
  } catch(error) {if(requestId===reading)evidencePane.replaceChildren(element("p",error.message),action("Retry",()=>showRun(id)));}
}
async function activateSaved(item,button) {
  button.disabled=true;
  try {
    const result=await request("activate",{draft:item.id,revision:item.revision});
    location.hash="#runs"; await showRuns(); await showRun(result.run);
  } catch(error) {announce(error.message);} finally {button.disabled=false;}
}
window.addEventListener("hashchange",()=>{if(location.hash==="#runs")showRuns();});
if(location.hash==="#runs")showRuns();
