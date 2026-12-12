import {test, expect} from "@playwright/test";
import {preferences,bookmark,boardPage} from "./research-fixtures.js";
import AxeBuilder from "@axe-core/playwright";

const address = "0x" + "1".repeat(40);
const url = "/selection-review?address=" + address;
const saved = "2026-01-02T10:01:00+00:00";
const evidence = {
  version:1, address, saved_at:saved,
  context:{family:"predictions",category:"overall",metric:"pnl_rank",source:"Polymarket Predictions Data API v2",
    period:"week",unit:"ordinal"},
  baseline:{rank:8,observed_at:"2026-01-02T10:00:00+00:00"},
  current:{rank:5,observed_at:"2026-01-02T10:15:00+00:00"},
  rank_change:{places:3,direction:"toward_first"},status:"changed",reason:"rank_changed",
  next_action:"review_saved_selection",explanation:"Compare the two observed PnL ranks and review the saved selection.",
};

test("a saved trader opens its rank receipts and survives a failed refresh", async ({page},info) => {
  let payload=evidence, fail=false;
  const mutations=[],scripts=[];
  page.on("request",req=>{
    const path=new URL(req.url()).pathname;
    if(req.method()==="POST") mutations.push(path);
    if(path.endsWith(".js")) scripts.push(path);
  });
  await page.route("**/api/workspace",r=>r.fulfill({json:{period:"week",revision:1,preferences,selections:[bookmark(address,"Sample trader")],drafts:[]}}));
  await page.route("**/api/selection-review?**",r=>fail
    ? r.fulfill({status:503,json:{error:"Offline"}}) : r.fulfill({json:payload}));
  await page.goto("/saved");
  const link=page.getByRole("link",{name:"Review saved rank"});
  await expect(link).toHaveAttribute("href",url);
  await link.focus();await link.press("Enter");
  await expect(page.getByRole("heading",{name:"Rank changed",exact:true})).toBeVisible();
  await expect(page.getByText("3 places closer to first")).toBeVisible();
  await expect(page.getByRole("heading",{name:"At selection"}).locator("..")).toContainText("#8");
  await expect(page.getByRole("heading",{name:"Latest read"}).locator("..")).toContainText("#5");
  await expect(page.getByText("Weekly · Overall PnL")).toBeVisible();
  for(const width of [320,390,1366]) {
    await page.setViewportSize({width,height:844});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    if(width!==320) {
      expect((await new AxeBuilder({page}).withTags(["wcag2a","wcag2aa","wcag21a","wcag21aa","wcag22aa"]).analyze()).violations.map(v=>v.id)).toEqual([]);
      await page.screenshot({path:info.outputPath("rank-"+width+".png"),fullPage:true});
    }
  }
  fail=true;
  const refresh=page.getByRole("button",{name:"Refresh comparison"});
  await refresh.focus();await refresh.press("Enter");
  await expect(page.getByRole("status")).toHaveText("Showing the last successful comparison. The workspace could not read this selection.");
  await expect(page.getByText("3 places closer to first")).toBeVisible();
  fail=false;
  payload={...evidence,current:{rank:null,observed_at:"2026-01-02T10:16:00+00:00"},status:"missing_evidence",
    reason:"no_standing",next_action:"inspect_evidence",explanation:"The provider returned no wallet standing for this window. Rank loss is unverified.",rank_change:null};
  await refresh.click();
  await expect(page.getByRole("heading",{name:"Comparison unavailable"})).toBeVisible();
  await expect(page.getByText("3 places closer to first")).toHaveCount(0);
  await expect(page.getByRole("heading",{name:"Latest read"}).locator("..")).toContainText("Unavailable");
  await page.goBack();
  await expect(page.getByRole("link",{name:"Review saved rank"})).toBeVisible();
  expect(mutations).toEqual([]);
  expect(scripts.filter(path=>!path.startsWith("/ui/") && !path.startsWith("/assets/"))).toEqual([]);
});

test("incompatible evidence and invalid saved selection links cannot show another trader's rank",async({page})=>{
  let reads=0;
  await page.route("**/api/selection-review?**",route=>{reads++;return route.fulfill({json:{...evidence,address:"0x"+"2".repeat(40)}});});
  await page.goto(url);
  await expect(page.getByRole("status")).toContainText("did not match");
  await expect(page.getByText("#5",{exact:true})).toHaveCount(0);
  await page.goto(url+"&address="+address);
  await expect(page.getByRole("status")).toContainText("Choose a trader");
  expect(reads).toBe(1);
});

test("inconsistent status, movement and clocks retain the last verified receipt", async({page})=>{
  let payload=evidence;
  let received=0;
  await page.route("**/api/selection-review?**",route=>{received++;return route.fulfill({json:payload});});
  await page.goto(url);
  const title=page.getByRole("heading",{name:"Rank changed",exact:true});
  await expect(title).toBeVisible();
  const refresh=page.getByRole("button",{name:"Refresh comparison"});
  const problems=[
    {...evidence,status:"unchanged",reason:"rank_unchanged",next_action:"none"},
    {...evidence,rank_change:{places:3,direction:"away_from_first"}},
    {...evidence,rank_change:{places:5,direction:"toward_first"}},
    {...evidence,saved_at:"2016-12-31T23:59:60Z"},
    {...evidence,baseline:{...evidence.baseline,observed_at:"2016-12-31T23:59:60Z"}},
    {...evidence,current:{...evidence.current,observed_at:"2016-12-31T23:59:60Z"}},
    {...evidence,current:{...evidence.current,observed_at:saved}},
  ];
  for (const invalid of problems) {
    payload=invalid;
    const complete=page.waitForResponse(resp=>new URL(resp.url()).pathname==="/api/selection-review");
    await refresh.click();
    await complete;
    await expect(page.getByRole("status")).toContainText("last successful comparison");
    await expect(title).toBeVisible();
    await expect(page.getByText("3 places closer to first")).toBeVisible();
  }
  expect(received).toBe(1+problems.length);
  payload={...evidence,saved_at:"2026-01-02T10:01:00.001001Z",current:{rank:8,observed_at:"2026-01-02T10:01:00.001002Z"},
    rank_change:null,status:"unchanged",reason:"rank_unchanged",next_action:"none",explanation:"The later observation has the same numerical PnL rank."};
  await refresh.click();
  await expect(page.getByRole("heading",{name:"Rank unchanged"})).toBeVisible();
  await expect(page.locator("time").filter({hasText:".001002 UTC"})).toHaveCount(1);
  await expect(page.locator("time").filter({hasText:".001001 UTC"})).toHaveCount(1);
  await expect(page.getByRole("status")).toBeEmpty();
});

test("an unreadable rank receipt never displays response fragments and can be retried", async({page})=>{
  let malformed=true;
  await page.route("**/api/selection-review?**",route=>route.fulfill(malformed
    ? {body:"private provider detail",contentType:"application/json"} : {json:evidence}));
  await page.goto(url);
  await expect(page.getByRole("status")).toHaveText("The workspace could not read this selection.");
  await expect(page.getByRole("heading",{name:"Rank changed",exact:true})).toHaveCount(0);
  malformed=false;
  await page.getByRole("button",{name:"Refresh comparison"}).press("Enter");
  await expect(page.getByRole("heading",{name:"Rank changed",exact:true})).toBeVisible();
});

test("an offline refresh preserves the comparison until a confirmed removal", async({page,context})=>{
  await page.route("**/api/selection-review?**",route=>route.fulfill({json:evidence}));
  await page.goto(url);
  const title=page.getByRole("heading",{name:"Rank changed",exact:true});
  await expect(title).toBeVisible();
  await page.unroute("**/api/selection-review?**");
  await context.setOffline(true);
  await page.getByRole("button",{name:"Refresh comparison"}).press("Enter");
  await expect(page.getByRole("status")).toContainText("last successful comparison");
  await expect(title).toBeVisible();
  await page.route("**/api/selection-review?**",route=>route.fulfill({status:404,json:{error:"Removed"}}));
  await context.setOffline(false);
  await page.getByRole("button",{name:"Refresh comparison"}).click();
  await expect(page.getByRole("status")).toContainText("not in the saved workspace");
  await expect(title).toHaveCount(0);
});

test("opening a saved workspace defers leaderboard reads until Discovery is visible", async ({ page }) => {
  const reads = [];
  await page.route("**/api/workspace", route => route.fulfill({ json: {
    preferences,period: "month", revision: 1, selections: [], drafts: [],
  } }));
  await page.route("**/api/explore-board?**", route => {
    reads.push(new URL(route.request().url()).searchParams.get("period"));
    return route.fulfill({ json: boardPage("month",[]) });
  });
  await page.goto("/saved");
  await expect(page.getByText("Open Strategy Builder from a saved Predictions trader to create a draft.")).toBeVisible();
  expect(reads).toEqual([]);
  await page.getByRole("link", { name: "Discovery", exact: true }).click();
  await expect(page.getByRole("region",{name:"Public rankings"}).getByText("No traders were returned for these filters. Change a filter or search for a public profile.")).toBeVisible();
  expect(reads).toEqual(["month"]);
  await page.getByRole("link", { name: "Saved workspace", exact: true }).click();
  await page.getByRole("link", { name: "Discovery", exact: true }).click();
  await expect(page.getByRole("region",{name:"Public rankings"}).getByText("No traders were returned for these filters. Change a filter or search for a public profile.")).toBeVisible();
  expect(reads).toEqual(["month","month"]);
});
