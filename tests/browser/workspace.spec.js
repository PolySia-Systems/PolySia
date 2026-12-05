import {beginDraft} from "./research-fixtures.js";
import {test, expect} from "@playwright/test";

test("real Predictions leaderboard to durable editable draft", {tag:"@public-provider"}, async ({page}) => {
  const title = "Research check " + Date.now();
  await page.goto("/");
  const period = page.getByRole("combobox",{name:"Period",exact:true});
  await period.selectOption("month");
  await expect(page.locator(".leader-table .trader-link").first()).toBeVisible({timeout:30000});
  const count = await page.locator(".leader-table tbody tr").count();
  await page.getByRole("button",{name:"Load more"}).click();
  await expect.poll(()=>page.locator(".leader-table tbody tr").count()).toBeGreaterThan(count);
  const trader = page.locator(".leader-table .trader-link").nth(count);
  const label = (await trader.innerText()).split("\n")[0];
  await trader.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading",{level:1})).toHaveText(label,{timeout:30000});
  await beginDraft(page);
  await page.getByLabel("Draft name").fill(title);
  await page.getByLabel("Budget (USD)").fill("85.50");
  await page.getByLabel("Per entry (USD)").fill("4.25");
  await expect(page.locator("#preview")).toContainText("$4.25");
  await expect(page.locator("#preview")).toContainText("$85.50");
  await page.getByRole("button",{name:"Save draft",exact:true}).click();
  await expect(page.locator("#feedback")).toContainText("Draft saved.");
  await page.goto("/saved");
  const saved = page.locator(".saved-row").filter({hasText:title});
  await saved.getByRole("button",{name:"Edit"}).click();
  await expect(page.getByLabel("Budget (USD)")).toHaveValue("85.50");
  await page.getByLabel("Per entry (USD)").fill("86");
  await expect(page.locator("#preview")).toContainText("exceeds");
});

test("narrow viewport and recoverable provider failure", {tag:"@public-provider"}, async ({page}) => {
  await page.setViewportSize({width:375,height:812});
  let fail = true;
  await page.route("**/api/explore-board?*",async route => {
    if (fail) return route.fulfill({status:503,contentType:"application/json",body:JSON.stringify({error:"Public data temporarily unavailable."})});
    return route.continue();
  });
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText("temporarily unavailable");
  fail=false;
  await page.getByRole("button",{name:"Retry"}).click();
  await expect(page.locator(".leader-table .trader-link").first()).toBeVisible({timeout:30000});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.locator(".leader-table .trader-link").first().click();
  await expect(page.getByRole("button",{name:"Refresh standing"})).toBeVisible({timeout:30000});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
