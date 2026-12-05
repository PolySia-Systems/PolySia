import {test, expect} from "@playwright/test";
import {readFile} from "node:fs/promises";

test("inspect historical positions and download the displayed UTC ledger, including after a retry", async ({page}, testInfo) => {
  await page.setViewportSize({width:390, height:844});
  await page.goto("/runs");
  await page.locator("#runs-list .list-item").filter({hasText:"UTC period fixture"}).first()
    .getByRole("button", {name:"Inspect"}).click();
  await page.locator("summary").filter({hasText:"UTC date range"}).click();
  const panel = page.locator("#run-evidence details");
  const button = panel.getByRole("button", {name:"Show period evidence"});
  const dates = [panel.getByLabel("First UTC date"), panel.getByLabel("Last UTC date")];
  const setDay = async day => {for (const date of dates) await date.fill(day);};
  const day = "2027-01-16";
  await setDay(day);
  const completed = page.waitForResponse(response => response.url().includes("/api/run-export?"));
  await button.click();
  const payload = await (await completed).json();
  const period = payload.period;
  expect(period.observation_coverage.source).toBe("replay");
  expect(period.observation_coverage.public_polls).toBeNull();
  await expect(panel).toContainText("Replay input uses its recorded clock");
  const text = panel.getByRole("heading", {name:day + " through " + day + " UTC"});
  await expect(text).toBeVisible();
  expect(Number(period.closing.assets.YES01.open_units)).toBe(8);
  expect(Number(period.closing.assets.YES01.purchase_cost_usd)).toBe(4.04);
  expect(Number(period.activity.sale_gross_usd)).toBe(.78);
  const visibleValues = (label) => panel.locator("dt").filter({hasText:new RegExp("^"+label+"$")}).locator("+ dd").allTextContents();
  expect(await visibleValues("Open shares")).toEqual([period.opening.assets.YES01.open_units,period.closing.assets.YES01.open_units]);
  expect(await visibleValues("Cash")).toEqual(["$"+period.opening_cash_usd,"$"+period.closing_cash_usd]);
  expect(await visibleValues("Fees paid")).toEqual(["$"+period.modeled_fees_usd]);
  const link = panel.getByRole("link", {name:"Download this period report"});
  const previous = await link.getAttribute("href");
  const download = page.waitForEvent("download");
  await link.click();
  expect(JSON.parse(await readFile(await (await download).path(), "utf8"))).toEqual(payload);
  expect(await page.locator("body").evaluate(node=>node.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({path:testInfo.outputPath("period-mobile.png"), fullPage:true});

  for (const corrupt of [
    value=>{delete value.period.decision_summary;},
    value=>{value.period.decision_summary.follower_result_usd="unknown";}
  ]) {
    const incomplete=structuredClone(payload);
    corrupt(incomplete);
    await page.route("**/api/run-export?**",route=>route.fulfill({json:incomplete}),{times:1});
    await button.click();
    await expect(panel.getByRole("status")).toContainText("does not match");
    await expect(link).toHaveAttribute("href",previous);
  }

  await setDay("2027-01-19");
  await page.route("**/api/run-export?**", route => route.fulfill({status:503, json:{error:"Archive temporarily unavailable."}}), {times:1});
  await button.click();
  await expect(panel.getByRole("status")).toContainText("previous report");
  await expect(text).toBeVisible();
  await expect(link).toHaveAttribute("href", previous);
  await button.click();
  await expect(panel.getByRole("heading", {name:"2027-01-19 through 2027-01-19 UTC"})).toBeVisible();
  expect((await visibleValues("Settlement"))).toEqual(["Awaiting return", "Settled"]);
  expect(Number((await visibleValues("Settlement cash returned"))[0].slice(1))).toBe(8);
  await page.setViewportSize({width:1366, height:900});
  await page.screenshot({path:testInfo.outputPath("period-desktop.png"), fullPage:true});

  await page.route("**/api/run-export?**",async route=>{
    const response=await route.fetch();
    const recorded=await response.json();
    recorded.period.closing.assets.YES01.settlement="disputed";
    await route.fulfill({json:recorded});
  },{times:1});
  await button.click();
  await expect.poll(()=>visibleValues("Settlement")).toEqual(["Awaiting return", "Settlement disputed"]);
});

test("public poll evidence keeps historical unknowns and reconciles the selected UTC window",async({page},info)=>{
  const writes=[];
  page.on("request",r=>{if(r.method()==="POST") writes.push(r.url())});
  await page.goto("/runs");
  await page.locator("#runs-list .list-item").filter({hasText:"Coverage receipt fixture"}).first()
    .getByRole("button",{name:"Inspect"}).press("Enter");
  const block=page.locator("#run-evidence > .observation-coverage");
  const value=(panel,label)=>panel.getByText(label,{exact:true}).locator("+ dd");
  await expect(value(block,"Completed public polls")).toHaveText("3");
  await expect(value(block,"Incomplete activity pages")).toHaveText("1 · 3 of 3 polls reported");
  await expect(value(block,"Duplicate deliveries")).toHaveText("2 · 2 of 3 polls reported");
  await expect(block).toContainText("Deferred attempts are not journaled");
  await expect(value(block,"Recorded gap declarations")).toHaveText("1");
  for (const width of [390,1366]) {
    await page.setViewportSize({width,height:844});
    await block.scrollIntoViewIfNeeded();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    if(width>850) expect((await block.boundingBox()).width).toBeGreaterThan((await page.locator("#runs-list").boundingBox()).width);
    await block.screenshot({path:info.outputPath("coverage-"+width+".png")});
  }
  const panel=page.locator("#run-evidence details");
  await panel.locator("summary").press("Enter");
  for (const input of ["First UTC date","Last UTC date"]) await panel.getByLabel(input).fill("2027-01-15");
  const response=page.waitForResponse(r=>r.url().includes("/api/run-export?"));
  await panel.getByRole("button",{name:"Show period evidence"}).press("Enter");
  const data=await (await response).json();
  const whole=data.snapshot_at_export.observation_coverage;
  const period=data.period.observation_coverage;
  expect(whole.public_polls.time_basis).toBe("public_batch_received_utc");
  expect(period.public_polls.time_basis).toBe(whole.public_polls.time_basis);
  await expect(panel.getByText("First public batch received", {exact:true}).first()).toBeVisible();
  expect(whole.public_polls.completed).toBe(3);
  expect(period.public_polls.completed).toBe(2);
  expect(period.public_polls.duplicate_receipts).toBe(1);
  expect(period.public_polls.deferred_attempts).toBeNull();
  await expect(value(panel,"Duplicate deliveries")).toHaveText("2 · 1 of 2 polls reported");
  const download=page.waitForEvent("download");
  await panel.getByRole("link",{name:"Download this period report"}).press("Enter");
  expect(JSON.parse(await readFile(await (await download).path(),"utf8"))).toEqual(data);
  expect(writes).toEqual([]);
});
