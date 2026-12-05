const $ = id => document.getElementById(id);
const element = (tag, text) => Object.assign(document.createElement(tag), {textContent:text});
const notice = text => { $("feedback").textContent = text; };
let current;
const sourceRun = new URLSearchParams(location.search).get("source");
let drafts = [];
let busy = false;
let launchKey;
let stopPlayback = false;

async function request(name, fields, method = "POST") {
  let url = "/api/" + name;
  const options = {method, cache:"no-store"};
  if (method === "GET") url += "?" + new URLSearchParams(fields);
  else {
    options.headers = {"Content-Type":"application/json"};
    options.body = JSON.stringify(fields);
  }
  const response = await fetch(url, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "The replay request failed.");
  return data;
}

function lock(value) {
  busy = value;
  for (const control of document.querySelectorAll("main button, aside select, aside input")) {
    if (value) {
      control.dataset.wasDisabled = String(control.disabled);
      control.disabled = true;
    } else if (control.dataset.wasDisabled !== undefined) {
      control.disabled = control.dataset.wasDisabled === "true";
      delete control.dataset.wasDisabled;
    }
  }
}

async function action(work) {
  if (busy) return;
  const trigger = document.activeElement;
  const member = trigger?.dataset.member;
  lock(true);
  try { await work(); }
  catch (error) {
    let message = error.message;
    if (current) {
      try {
        render(await request("joint-report", {shared_account_id:current.shared_account_id}, "GET"));
        message += " The latest saved evidence is shown.";
      } catch {
        message += " Showing the last loaded evidence. Refresh before retrying.";
      }
    } else {
      message += " Check the inputs before retrying.";
    }
    notice(message);
  }
  finally {
    lock(false);
    if (current) render(current);
    if (document.activeElement === document.body && trigger) {
      const replacement = member ? document.querySelector('[data-member="' + member + '"]') : trigger;
      if (replacement?.isConnected && !replacement.disabled && !replacement.hidden) replacement.focus();
      else if (current) $("account-heading").focus();
    }
  }
}

const dollars = value => "$" + String(value).replace(/(\.\d*?[1-9])0+$|\.0+$/, "$1");
const at = ms => new Date(ms).toISOString();
function showBalances(data) {
  const values = [["Starting cash", data.request.starting_cash_usd], ["Shared cash", data.state.cash_usd],
    ["Reserved", data.reserved_usd], ["Spendable", data.shared_spendable_usd], ["Fees paid", data.state.fees_usd]];
  $("balances").replaceChildren(...values.map(([label, amount]) => {
    const row = document.createElement("div");
    row.append(element("dt", label), element("dd", dollars(amount)));
    return row;
  }));
}

function memberCard(data, id) {
  const member = data.config.members[id];
  const state = data.state.members[id];
  const card = document.createElement("section");
  const button = element("button", state.paused ? "Resume entries" : "Pause entries");
  button.className = "outline";
  button.dataset.member = id;
  button.ariaLabel = button.textContent + " for " + member.name;
  button.disabled = busy || data.finished || data.state.restore_hold;
  button.onclick = () => action(async () => {
    render(await request(state.paused ? "joint-resume" : "joint-pause",
      {shared_account_id:data.shared_account_id, version:data.version, member:id}));
    notice(member.name + (state.paused ? " resumed." : " paused. Its unsubmitted entry was suppressed if present."));
  });
  const heading = document.createElement("header");
  heading.append(element("h4", member.name + " (revision " + member.revision + ")"),
    element("span", state.paused ? "Entries paused" : "Entries enabled"));
  const ids = document.createElement("details");
  ids.append(element("summary", "Draft and leader identifiers"), element("p", "Draft " + id),
    element("p", "Leader " + member.leader));
  const amounts = document.createElement("dl");
  amounts.className = "member-amounts";
  for (const [label, value] of [["Fixed entry", member.entry_usd], ["Budget", member.budget_usd],
                                ["Available allocation", state.available_usd], ["Fees", state.fees_usd]]) {
    const row = document.createElement("div");
    row.append(element("dt", label), element("dd", dollars(value)));
    amounts.append(row);
  }
  card.append(heading, amounts, element("p", member.policy === "exit_on_later_sale" ? "Exit on a later observed sale" : "Hold through resolution"));
  for (const [asset, lot] of Object.entries(state.lots)) {
    let description;
    if (lot.returned_ms !== undefined) {
      const posted = data.state.journal.find(j => j.kind === "capital_return" && j.member === id && j.asset === asset);
      description = posted ? "Settled " + asset + ": " + dollars(posted.returned_usd) + " returned to shared cash" :
        "Settled " + asset + ": returned amount unavailable";
    } else if (lot.payout !== undefined) {
      description = Number(lot.payout) === 0 ? asset + " resolved with zero payout" :
        asset + " resolved: " + dollars(lot.receivable_usd) + " awaiting settlement";
    } else {
      description = asset + ": " + lot.shares + " open shares";
    }
    card.append(element("p", description + " | Historical purchase cost " + dollars(lot.cost_basis_usd)));
  }
  card.append(ids);
  if (!data.finished) card.append(button);
  return card;
}

function render(data) {
  current = data;
  $("detail").hidden = false;
  $("empty").hidden = true;
  $("identity").textContent = data.shared_account_id;
  const pending = data.state.pending;
  const mode = data.state.restore_hold ? "Restored replay held" : data.finished ? "Replay finished" : "Replay in progress";
  $("phase").textContent = mode + " | Decision " + data.state.cursor + " of " + data.config.schedule.length +
    " | " + at(data.state.clock_ms) + (pending ? " | Pending " + pending.order.side + " for " + data.config.members[pending.member].name +
    ", " + pending.order.size + " shares at " + dollars(pending.order.limit) : "");
  showBalances(data);
  $("step").hidden = $("run").hidden = data.finished;
  $("step-help").hidden = data.finished;
  $("step").disabled = $("run").disabled = busy || data.finished || data.state.restore_hold;
  $("refresh").disabled = busy;
  $("release").hidden = !data.state.restore_hold;
  $("release").disabled = busy;
  $("members").replaceChildren(...Object.keys(data.config.members).sort().map(id => memberCard(data, id)));
  $("history").replaceChildren(...data.state.journal.slice().reverse().map(item => {
    const strategy = data.config.members[item.member]?.name;
    const fills = item.result?.fills.map(f => f.size + " shares at " + dollars(f.price)).join(", ");
    const extra = item.kind === "matched" ? " | " + (fills || "0 fills") + " | Fee " + dollars(item.fee_usd) +
      " | Cash " + dollars(item.cash_after_usd) + (item.order.side === "SELL" ?
        " | Bid shares left " + item.bid_after : " | Ask shares left " + item.ask_after) :
      item.kind === "capital_return" ? " | " + item.asset + " | " + dollars(item.returned_usd) + " returned to shared cash" : "";
    const kind = item.kind === "unsent_entry_suppressed" ? "Unsubmitted entry suppressed" :
      item.kind.replaceAll("_", " ");
    return element("li", kind + (strategy ? " | " + strategy : "") +
      (item.source_id ? " | " + item.source_id : "") + extra);
  }));
  $("assumptions").textContent = data.config.priority + " Fee model: " + data.config.fee_model + ". " + data.config.valuation;
  const input = data.request.recorded;
  $("source-origin").textContent = input
    ? sourceLabel(input.source) + " · Run " + input.run + " · " + windowLabel(input) + ". " + coverageLabel(input.coverage)
    : "Caller-supplied replay observations.";
  $("fingerprint").textContent = (data.config.model_version || "Legacy model") + " | SHA-256 " +
    (data.config.snapshot_sha256 || "unavailable");
  $("period").href = "/joint-period?" + new URLSearchParams({replay:data.shared_account_id,
    day:new Date(data.state.clock_ms).toISOString().slice(0,10)});
  $("export").href = "/api/joint-report?" + new URLSearchParams({shared_account_id:data.shared_account_id});
  $("export").download = "polysia-shared-" + data.shared_account_id + ".json";
  if (!$("saved").querySelector('option[value="' + data.shared_account_id + '"]')) {
    $("saved").add(new Option(Object.values(data.config.members).map(m => m.name).join(" + ") + " | " + data.shared_account_id,
      data.shared_account_id));
  }
  $("saved").value = data.shared_account_id;
  history.replaceState(null, "", "/joint-shadow?replay=" + data.shared_account_id);
}

async function openReplay(id) {
  const report = await request("joint-report", {shared_account_id:id}, "GET");
  if (report.config.mode === "joint_shadow_forward") {
    location.replace("/joint-shadow?forward="+encodeURIComponent(id));
    return;
  }
  render(report);
  $("setup").open = false;
  $("account-heading").focus();
}

$("open").onsubmit = event => {
  event.preventDefault();
  action(async () => { await openReplay($("saved").value); notice("Opened saved replay."); });
};
$("create").onsubmit = event => {
  event.preventDefault();
  action(async () => {
    const selected = [$("first").value, $("second").value].map(id => drafts.find(d => d.id === id));
    if (selected.some(d => !d) || selected[0].id === selected[1].id) throw new Error("Choose two distinct saved drafts.");
    const payload = {drafts:selected.map(d => [d.id, d.revision]), cash:$("cash").value.trim()};
    if (sourceRun) {
      payload.source = sourceRun;
      payload.window = $("window").value;
    } else {
      const file = $("tape").files[0];
      if (!file || file.size > 262144) throw new Error("Choose a JSON file of up to 256 KiB.");
      payload.tape = await file.text();
      payload.start_ms = Date.parse($("start").value + "Z");
    }
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(payload))));
    const inputKey = Array.from(hash, byte => byte.toString(16).padStart(2, "0")).join("");
    const previous = launchKey || JSON.parse(sessionStorage.getItem("polysia-joint-submission") || "null");
    launchKey = previous?.input === inputKey ? previous : {input:inputKey, id:crypto.randomUUID()};
    sessionStorage.setItem("polysia-joint-submission", JSON.stringify(launchKey));
    const saved = await request("joint-start", {shared_account_id:launchKey.id, ...payload});
    launchKey = null;
    sessionStorage.removeItem("polysia-joint-submission");
    render(saved);
    $("setup").open = false;
    $("account-heading").focus();
    notice(saved.finished ? "Opened the completed replay." : "Shared account saved. Step once to inspect its next decision.");
  });
};
$("refresh").onclick = () => action(async () => { await openReplay(current.shared_account_id); notice("Evidence refreshed."); });
$("release").onclick = () => action(async () => {
  render(await request("joint-release", {shared_account_id:current.shared_account_id, version:current.version}));
  notice("Restored replay released. Member entry pauses are preserved.");
});
async function advance(all) {
  if (!all) {
    render(await request("joint-step", {shared_account_id:current.shared_account_id, version:current.version}));
    notice("Processed one step.");
    return;
  }
  let count = 0;
  let latest = current;
  stopPlayback = false;
  $("stop").hidden = false;
  $("stop").disabled = false;
  try {
    do {
      latest = await request("joint-step", {shared_account_id:latest.shared_account_id, version:latest.version, compact:true});
      notice("Processed " + (++count) + " steps. You can stop after the current step.");
    } while (!latest.finished && !stopPlayback && count < 257);
    await openReplay(latest.shared_account_id);
    notice(current.finished ? "Replay finished." : "Playback stopped. Confirmed steps are saved.");
  } finally { $("stop").hidden = true; }
}
$("stop").onclick = () => { stopPlayback = true; $("stop").disabled = true; };
$("step").onclick = () => action(() => advance(false));
$("run").onclick = () => action(() => advance(true));

function sourceLabel(source) {
  return source === "public" ? "Recorded public observations" : "Recorded replay inputs";
}

function coverageLabel(coverage) {
  if (!coverage) return "Coverage at selection was not recorded.";
  return "Source at selection: " + coverage.observations + " recorded, " + coverage.exclusions + " excluded, " +
    coverage.gaps_or_conflicts + " gaps or conflicts. " + coverage.scope + " " + coverage.clock;
}

function windowLabel(window) {
  const utc = ms => new Date(ms).toISOString().replace("T", " ").replace("Z", "");
  const count = window.count + (window.count === 1 ? " observation" : " observations");
  const dates = utc(window.first_ms) + (window.first_ms === window.last_ms ? "" : " — " + utc(window.last_ms));
  return count + " · " + dates + " UTC";
}

let replayCursor = null;
let loadingOlder = false;

function appendReplays(list) {
  const options = list.accounts.map(row => {
    if (row.mode !== "joint_shadow_replay") throw new Error("Unrecognized replay directory entry.");
    return new Option(Object.values(row.members).map(m => m.name).join(" + ") + " | " + row.id, row.id);
  });
  const next = list.next_cursor;
  if (next !== null && (typeof next !== "string" || next === replayCursor || !options.length ||
      !next.endsWith(":" + options.at(-1).value))) throw new Error("Invalid replay continuation.");
  $("saved").append(...options);
  replayCursor = next;
  $("older").hidden = !next;
  return options.length;
}

$("older").onclick = async () => {
  if (loadingOlder || !replayCursor) return;
  loadingOlder = true;
  const older = $("older");
  older.setAttribute("aria-disabled", "true");
  older.textContent = "Reading older replays…";
  try {
    const page = await request("joint-list", {mode:"joint_shadow_replay", cursor:replayCursor}, "GET");
    const focusSelect = document.activeElement === older;
    const count = appendReplays(page);
    older.textContent = "Load older replays";
    if (focusSelect) $("saved").focus();
    notice(count + " older replays added to Saved replays.");
  } catch (error) {
    older.textContent = "Retry older replays";
    notice(error.message + " Previously loaded replays are still available.");
  } finally {
    older.removeAttribute("aria-disabled");
    loadingOlder = false;
  }
};

async function load() {
  const [workspace, list] = await Promise.all([request("workspace", {}, "GET"), request("joint-list", {mode:"joint_shadow_replay"}, "GET")]);
  drafts = workspace.drafts;
  if (sourceRun) {
    $("file-input").hidden = true;
    $("start").disabled = $("tape").disabled = true;
    $("stored-input").hidden = false;
    $("window").required = true;
    $("launch").disabled = true;
    const source = await request("joint-source", {run:sourceRun}, "GET");
    $("setup").parentNode.insertBefore($("setup"), $("open").previousElementSibling);
    $("create").prepend($("stored-input"));
    source.windows.forEach((window, index) => {
      $("window").add(new Option("Window " + (index + 1) + " · " + window.count +
        (window.count === 1 ? " observation" : " observations"), window.digest));
    });
    function describeWindow() {
      const window = source.windows[$("window").selectedIndex];
      $("window-time").textContent = window ? windowLabel(window) : "";
    }
    $("window").onchange = describeWindow;
    describeWindow();
    $("source-info").textContent = sourceLabel(source.source) + " · " + source.gaps + " recorded gaps or conflicts · " +
      source.excluded + " observations excluded. Missing data between windows is unknown.";
    drafts = drafts.filter(d => d.address === source.leader);
    $("draft-help").textContent = "Choose two saved strategies following this run’s wallet.";
    $("launch").disabled = !source.windows.length;
    if (!source.windows.length) notice("No eligible observation window. Return to Shadow runs to select another run.");
  }
  for (const id of ["first", "second"]) {
    $(id).replaceChildren(new Option("Select a saved strategy", ""));
    for (const d of drafts) $(id).add(new Option(d.name + " (revision " + d.revision + ") | " + d.id, d.id));
  }
  if (drafts.length < 2) {
    $("draft-help").textContent = sourceRun ? "Save two strategies following this run’s wallet in Saved workspace." : "Save two strategy drafts in Saved workspace before creating a replay.";
    $("launch").disabled = true;
  }
  appendReplays(list);
  const id = new URLSearchParams(location.search).get("replay");
  if (id) await openReplay(id);
}
load().catch(error => notice(error.message + " Reload this page to try again."));
