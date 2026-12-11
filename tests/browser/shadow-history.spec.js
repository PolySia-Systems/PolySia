import {test, expect} from "@playwright/test";

async function seededRuns(request, ...names) {
  const found = new Map();
  let cursor = null;
  do {
    const response = await request.get("/api/runs", {params:cursor ? {cursor} : {}});
    expect(response.ok()).toBe(true);
    const page = await response.json();
    for (const run of page.runs) {
      if (names.includes(run.name)) found.set(run.name, run);
    }
    cursor = page.next_cursor;
  } while (cursor && found.size < names.length);
  for (const name of names) expect(found.has(name), "Missing seeded run: "+name).toBe(true);
  return names.map(name => found.get(name));
}

test("recover an older directory page and return to the selected evidence by keyboard", async ({page}) => {
  const [first] = await seededRuns(page.request, "UTC period fixture");
  const next = first.started_ms + ":" + first.id;
  const older = {...first, id:"ad40d4ef-0d5f-455e-b152-fe82860bcd6b", name:"Earlier replay"};
  const requests = [];
  let continuationReads = 0;
  page.on("request", r => {
    const {pathname} = new URL(r.url());
    if (pathname.startsWith("/api/")) requests.push(r.method()+" "+pathname);
  });
  await page.route(/\/api\/runs(?:\?|$)/, route => {
    const cursor = new URL(route.request().url()).searchParams.get("cursor");
    if (!cursor) return route.fulfill({json:{runs:[first], next_cursor:next}});
    expect(cursor).toBe(next);
    if (++continuationReads===1) return route.fulfill({status:503, json:{error:"Offline"}});
    return route.fulfill({json:{runs:[older], next_cursor:null}});
  });
  await page.setViewportSize({width:390, height:844});
  await page.goto("/runs");
  const directory = page.getByRole("region",{name:"Run directory"});
  const inspect = directory.getByRole("button",{name:"Inspect"});
  await inspect.press("Enter");
  const heading = page.locator("#run-evidence h3");
  await expect(heading).toBeFocused();
  await page.getByRole("button",{name:"Back to saved runs"}).press("Enter");
  await expect(inspect).toBeFocused();
  const selected = await heading.textContent();
  await directory.getByRole("button",{name:"Older runs"}).press("Enter");
  await expect(directory.getByRole("status")).toContainText("Still showing page 1");
  await expect(directory.locator("[data-run]")).toHaveAttribute("data-run",first.id);
  await expect(heading).toHaveText(selected);
  await directory.getByRole("button",{name:"Retry directory"}).press("Enter");
  await expect(directory.getByRole("status")).toHaveText("Page 2 · 1 run · End of history");
  await expect(directory.getByRole("heading")).toBeFocused();
  await expect(directory.locator("[data-run]")).toHaveAttribute("data-run",older.id);
  await expect(heading).toHaveText(selected);
  await directory.getByRole("button",{name:"Newer runs"}).press("Enter");
  await expect(directory.locator("[data-run]")).toHaveAttribute("data-run",first.id);
  expect(continuationReads).toBe(2);
  expect(requests.filter(path=>!["GET /api/run","GET /api/runs","GET /api/workspace"].includes(path))).toEqual([]);
});

test("retain verified control states and recover a failed same-run refresh", async ({page}) => {
  const [a,b] = await seededRuns(page.request, "Coverage receipt fixture", "UTC period fixture");
  const detail = await (await page.request.get("/api/run?run="+a.id)).json();
  expect(detail.run).toBe(a.id);
  // Manual controls persist an explicit null when the operator supplies no reason.
  const lastGap = {...detail.last_gap,evidence:{...detail.last_gap.evidence,reason:null}};
  const paused = {...detail,state:{...detail.state,gap:false,paused:true},last_gap:lastGap,
    latest_decision:{kind:"pause",occurred_ms:lastGap.occurred_ms+1,evidence:{reason:null}}};
  await page.route(/\/api\/runs(?:\?|$)/, route=>route.fulfill({json:{
    runs:[{...a,gap:false,paused:false},b],next_cursor:null
  }}));
  let fail = false, abbreviated=false;
  await page.route("**/api/run?run="+a.id,route=>fail
    ? route.fulfill({status:503,json:{error:"Limited test outage"}})
    : route.fulfill({json:abbreviated ? {...paused,config:{...paused.config,leader:"0x…81"}} : paused}));
  await page.goto("/runs");
  const inspect = id=>page.locator('[data-run="'+id+'"]').getByRole("button",{name:"Inspect"});
  const row = page.locator('[data-run="'+a.id+'"]');
  await inspect(a.id).click();
  await expect(row).toContainText("Entries paused");
  await inspect(b.id).click();
  await expect(page.getByRole("link",{name:"Download evidence",exact:true})).toHaveAttribute("href","/api/run-export?run="+b.id);
  await expect(page.locator("#run-evidence h3")).toBeFocused();
  await expect(row).toContainText("Entries paused");
  await inspect(a.id).click();
  const heading = page.locator("#run-evidence h3");
  await expect(heading).toBeFocused();
  fail=true;
  await page.getByRole("button",{name:"Refresh",exact:true}).press("Enter");
  await expect(page.locator("#run-evidence [data-read-status]")).toContainText("last verified report");
  await expect(heading).toBeVisible();
  await expect(page.getByRole("button",{name:"Back to saved runs"})).toBeVisible();
  const retry=page.locator("#run-evidence").getByRole("button",{name:"Retry",exact:true});
  await expect(retry).toBeFocused();
  fail=false;abbreviated=true;
  await retry.press("Enter");
  await expect(page.locator("#run-evidence [data-read-status]")).toContainText("incomplete");
  await expect(page.locator("#run-evidence .wallet-address code")).toHaveText(detail.config.leader);
  abbreviated=false;
  await retry.press("Enter");
  await expect(heading).toBeFocused();
});

test("run capacity and skip amounts retain their own readback basis",async({page,request})=>{
  const [seed]=await seededRuns(request,"UTC period fixture");
  const original=await (await request.get("/api/run?run="+seed.id)).json();
  const rejected={kind:"skipped",occurred_ms:original.config.start_ms+2000,
    evidence:{reason:"fixed entry exceeds remaining spendable cash",spendable_usd:"2.769026",required_entry_usd:"5.27"}};
  const capacity={basis:"run_spendable",entry_usd:"5.27",spendable_usd:"16.179026",remaining_approvals:12,
    cash_allowances:3,full_allowance_entries:0,hold:"paused"};
  let legacy=false;
  await page.route(/\/api\/run\?/,route=>{
    const report={...original,config:{...original.config,entry:"5.27"},state:{...original.state,paused:true},
      spendable_usd:capacity.spendable_usd,latest_decision:rejected,entry_capacity:capacity};
    if(legacy){
      delete report.entry_capacity;
      report.latest_decision={...rejected,evidence:{reason:rejected.evidence.reason}};
    }
    return route.fulfill({json:report});
  });
  await page.goto("/runs?run="+seed.id);
  const run=page.getByRole("region",{name:"Run evidence"});
  await expect(run).toContainText("0 full-allowance entries");
  await expect(run).toContainText("Entries paused");
  await expect(run.getByText("Spendable at decision").locator("..")).toContainText("2.769026 USD");
  await expect(run.getByText("Required at decision").locator("..")).toContainText("5.27 USD");
  await expect(run.getByText("Spendable after reservations").locator("..")).toContainText("16.179026 USD");
  await expect(run.getByRole("button",{name:"Copy wallet address"})).toBeVisible();
  legacy=true;await run.getByRole("button",{name:"Refresh",exact:true}).click();
  await expect(run).toContainText("Current entry capacity unavailable");
  await expect(run.getByText("Spendable at decision").locator("..")).toContainText("Unavailable");
  await expect(run.getByText("Required at decision").locator("..")).toContainText("Unavailable");
});
