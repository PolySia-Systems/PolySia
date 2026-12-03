"use strict";

const byId = id => document.getElementById(id);
const money = new Intl.NumberFormat("en-US", {maximumFractionDigits: 2});
const periods = {day:"Day", week:"Week", month:"Month", all:"Lifetime"};
let workspace = {period:"week", revision:0, selections:[], drafts:[]};
let workspaceReady = false, workspaceObserved = null, workspaceRequest = 0;
let oldestPageTime = null, anyStalePage = false;
let period = "week", nextCursor = null, boardRequest = 0, traderRequest = 0;
let draft = null, previewRevision = 0, editorGeneration = 0;

function element(tag, value, className) {
  const node = document.createElement(tag);
  if (value !== undefined) node.textContent = value;
  if (className) node.className = className;
  return node;
}
function action(text, handler, className="secondary outline") {
  const button = element("button", text, className);
  button.type = "button";
  button.addEventListener("click", handler);
  return button;
}
function announce(message) { byId("feedback").textContent = message; }
function format(value) {
  if (value == null || value === "" || !Number.isFinite(Number(value))) return "Unknown";
  return money.format(Number(value));
}
function observed(value) {
  const date = new Date(value);
  return value && Number.isFinite(date.getTime()) ? date.toISOString().slice(0,19).replace("T"," ") + " UTC" : "Time unavailable";
}
async function request(path, data) {
  const options = {signal: AbortSignal.timeout(25000)};
  if (data !== undefined) Object.assign(options, {
    method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(data)
  });
  const response = await fetch("/api/" + path, options);
  const result = await response.json();
  if (!response.ok) {
    const error = new Error(result.error || "The request failed. Please retry.");
    error.status = response.status;
    throw error;
  }
  return result;
}
async function loadBoard(append=false) {
  const id = ++boardRequest;
  if (!append) {
    nextCursor = null;
    oldestPageTime = null; anyStalePage = false;
    byId("board-rows").replaceChildren();
    byId("observed").textContent = "";
  }
  byId("metric").textContent = period === "all" ? "Lifetime PnL is realized-only, in USDC. Volume is measured in shares." : "Period PnL is the change in marked equity net of flows, in USDC. Volume is measured in shares.";
  byId("board-notice").textContent = append ? "Loading the next page…" : "Loading leaderboard…";
  byId("retry-board").hidden = true;
  byId("more").hidden = true;
  const query = new URLSearchParams({period});
  if (append && nextCursor) query.set("cursor", nextCursor);
  try {
    const data = await request("leaderboard?" + query);
    if (id !== boardRequest) return;
    const existing = new Set([...byId("board-rows").children].map(tr=>tr.dataset.address));
    for (const trader of data.rows) {
      if (existing.has(trader.address)) continue;
      existing.add(trader.address);
      const row = element("tr"), name = element("td");
      row.dataset.address = trader.address;
      const label = trader.name || trader.address.slice(0,10) + "…";
      name.append(action(label, () => inspect(trader.address), "trader"));
      row.append(element("td", format(trader.rank)), name, element("td",format(trader.pnl),"number"),element("td",format(trader.volume),"number vol"));
      byId("board-rows").append(row);
    }
    anyStalePage ||= Boolean(data.stale);
    if (data.observed_at && (!oldestPageTime || new Date(data.observed_at) < new Date(oldestPageTime))) {
      oldestPageTime = data.observed_at;
    }
    byId("board-notice").textContent = anyStalePage ? "Some rows show the last available provider result." : (!existing.size ? "No traders returned for this period." : "");
    byId("observed").textContent = "Earliest observation " + observed(oldestPageTime);
    nextCursor = data.next_cursor;
    byId("more").hidden = !nextCursor;
  } catch (error) {
    if (id !== boardRequest) return;
    byId("board-notice").textContent = error.message;
    byId("retry-board").hidden = false;
    const expired = append && (error.status === 400 || error.status === 409);
    byId("retry-board").textContent = expired ? "Reload first page" : "Retry leaderboard";
    byId("retry-board").onclick = () => loadBoard(append && !expired);
  }
}
function showWorkspace() {
  const saved = location.hash === "#saved";
  byId("saved").hidden = !saved;
  const runs = location.hash === "#runs";
  byId("runs").hidden = !runs;
  byId("discovery").hidden = saved || runs;
  for (const [id, active] of [["nav-discover",!saved && !runs],["nav-saved",saved],["nav-runs",runs]]) {
    if (active) byId(id).setAttribute("aria-current","page");
    else byId(id).removeAttribute("aria-current");
  }
  if (saved) renderSaved();
}
function renderSaved() {
  const list = byId("selection-list"), drafts = byId("draft-list");
  list.replaceChildren(); drafts.replaceChildren();
  if (!workspaceReady) {
    list.append(element("p",workspaceObserved
      ? "Showing the last saved workspace read at " + observed(workspaceObserved) + ". Refresh unavailable."
      : "Saved workspace unavailable."),action("Retry workspace",refresh));
    if (!workspaceObserved) return;
  }
  if (!workspace.selections.length) list.append(element("p","Select a trader from the leaderboard to save them here."));
  if (!workspace.drafts.length) drafts.append(element("p","Your saved strategy drafts will appear here."));
  for (const trader of workspace.selections) {
    const row = element("div",undefined,"list-item");
    const review = element("a", "Review rank");
    review.href = "/selection-review?address=" + encodeURIComponent(trader.address);
    review.setAttribute("aria-label", "Review rank for " + (trader.name || trader.address));
    const actions = element("div", undefined, "run-actions");
    actions.append(review, action("New draft",()=>openDraft(trader)));
    row.append(element("span",trader.name || trader.address), actions);
    list.append(row);
  }
  for (const item of workspace.drafts) {
    const row = element("div",undefined,"list-item"), name = element("strong",item.name);
    name.append(element("span","Budget $" + format(item.budget_usd),"subline"));
    const buttons = element("div", undefined, "run-actions");
    const startRun = action("Start Shadow", () => activateSaved(item, startRun));
    buttons.append(action("Edit", () => openDraft({address:item.address},item)),
      action("Duplicate", () => openDraft({address:item.address}, {...item,
        id:crypto.randomUUID(), revision:0, name:(item.name.slice(0,74) + " copy")})), startRun);
    row.append(name,buttons);
    drafts.append(row);
  }
}
async function refresh() {
  const id = ++workspaceRequest;
  try {
    const latest = await request("workspace");
    if (id !== workspaceRequest) return workspaceReady;
    workspace = latest;
    workspaceObserved = new Date().toISOString();
    workspaceReady = true; renderSaved();
    return true;
  } catch (error) {
    if (id !== workspaceRequest) return workspaceReady;
    workspaceReady = false; renderSaved(); announce(error.message);
    return false;
  }
}
async function inspect(address) {
  const id = ++traderRequest;
  byId("inspection").replaceChildren(element("p","Loading trader evidence…"));
  for (const row of byId("board-rows").children) row.classList.toggle("selected",row.dataset.address === address);
  byId("inspect-title").focus();
  try {
    const data = await request("trader?" + new URLSearchParams({address,period}));
    if (id !== traderRequest) return;
    const list = element("dl");
    for (const [label,value] of [
      [periods[period] + " PnL · USDC",data.pnl],[periods[period] + " volume · shares",data.volume],
      ["PnL rank",data.rank],["Volume rank",data.volume_rank],["Markets traded · lifetime",data.stats?.markets_traded],["Fills · lifetime",data.stats?.trade_count]
    ]) {
      const row = element("div"); row.append(element("dt",label),element("dd",format(value))); list.append(row);
    }
    const save = action("Save trader & build draft",async()=>{
      save.disabled = true;
      try {
        await request("selection",{address,period});
        await refresh();
        if (id === traderRequest && !byId("discovery").hidden) openDraft(data);
      } catch (error) {announce(error.message);} finally {save.disabled = false;}
    },"primary");
    byId("inspection").replaceChildren(element("h3",data.name || "Trader wallet"), element("p",address,"wallet"),list,
      element("p",(data.stale ? "Stale result. " : "") + (data.partial ? "Partial coverage. " : "") + "Observed " + observed(data.observed_at) + ". Lifetime profile figures can include linked wallets.","hint"),save);
  } catch (error) {
    if (id === traderRequest) byId("inspection").replaceChildren(element("p",error.message),action("Retry inspection",()=>inspect(address)));
  }
}
function openDraft(trader,item) {
  ++editorGeneration; byId("save-draft").disabled = false; announce("");
  draft = item || {id:crypto.randomUUID(),revision:0,address:trader.address,name:(trader.name || "Trader") + " draft",budget_usd:"100.00",entry_usd:"5.00"};
  byId("draft-name").value = draft.name;
  byId("budget").value = draft.budget_usd;
  byId("entry").value = draft.entry_usd;
  byId("leader").textContent = "Selected wallet · " + draft.address;
  byId("leader").classList.add("wallet");
  byId("editor").hidden = false; byId("edit-title").focus(); updatePreview();
}
function draftData() {
  return {id:draft.id,revision:draft.revision,address:draft.address,name:byId("draft-name").value.trim(),budget_usd:byId("budget").value,entry_usd:byId("entry").value};
}
let previewTimer;
function updatePreview() {
  const seq = ++previewRevision;
  clearTimeout(previewTimer);
  byId("preview").textContent = "Updating preview…";
  previewTimer = setTimeout(async()=>{
    try {
      const result = await request("preview",draftData());
      if (seq === previewRevision) byId("preview").textContent = result.preview;
    } catch (error) {
      if (seq === previewRevision) byId("preview").textContent = error.message;
    }
  },180);
}
byId("draft-form").addEventListener("input", updatePreview);
byId("draft-form").addEventListener("submit",async event=>{
  event.preventDefault();
  const generation = editorGeneration, previewAtSubmit = previewRevision;
  const button = byId("save-draft"); button.disabled = true;
  try {
    const saved = await request("draft",draftData());
    if (generation === editorGeneration) {
      draft = saved;
      if (previewRevision === previewAtSubmit) byId("preview").textContent = saved.preview;
    }
    const refreshed = await refresh();
    if (generation === editorGeneration) announce(!refreshed
      ? "Draft saved. Workspace refresh failed. Retry from Saved workspace."
      : previewRevision === previewAtSubmit
      ? "Draft saved. You can reopen it from Saved workspace."
      : "Previous edits saved. Your latest changes are still unsaved.");
  } catch (error) {
    if (generation === editorGeneration) announce(error.message);
  } finally {
    if (generation === editorGeneration) button.disabled = false;
  }
});
byId("close").onclick = () => {
  hideEditor();
  (location.hash === "#saved" ? byId("saved-title") : byId("inspect-title")).focus();
};
byId("more").onclick = () => loadBoard(true);
byId("period").onchange = async () => {
  byId("period").disabled = true;
  period = byId("period").value; ++traderRequest;
  byId("inspection").replaceChildren(element("p","Select a trader to inspect this period."));
  loadBoard();
  try {
    const state = await request("settings",{period,revision:workspace.revision});
    workspace.revision = state.revision; workspace.period = state.period;
  } catch (error) {announce(error.message); await refresh();}
  finally { byId("period").disabled = false; }
};
function hideEditor() {
  byId("editor").hidden = true;
  clearTimeout(previewTimer);
  ++editorGeneration; ++previewRevision;
}
let initialWorkspaceRead = false;
function loadVisibleBoard() {
  if (initialWorkspaceRead && !byId("discovery").hidden && boardRequest === 0) return loadBoard();
}
window.addEventListener("hashchange", () => {
  hideEditor();
  showWorkspace();
  loadVisibleBoard();
});
async function start() {
  showWorkspace();
  await refresh();
  period = Object.hasOwn(periods,workspace.period) ? workspace.period : "week";
  byId("period").value = period;
  initialWorkspaceRead = true;
  await loadVisibleBoard();
}
start();
