import {test, expect} from "@playwright/test";
import {readFile} from "node:fs/promises";

test("inspect historical positions and download the displayed UTC ledger, including after a retry", async ({page}, testInfo) => {
  await page.setViewportSize({width:390, height:844});
  await page.goto("/#runs");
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
});
