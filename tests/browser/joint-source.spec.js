import {test, expect} from "@playwright/test";

test("reuse saved observations in two drafts without preparing a file", async ({page, request}) => {
  await page.setViewportSize({width:390, height:844});
  await page.goto("/runs");
  const sourceRow = page.locator("#runs-list .list-item").filter({hasText:"Stored observation fixture"});
  await sourceRow.getByRole("button", {name:"Inspect"}).click();
  await page.getByRole("link", {name:"Use these observations in a shared replay"}).click();
  await expect(page.getByLabel("Observation file")).toBeHidden();
  await expect(page.getByLabel("Recorded observation window")).toBeVisible();
  await expect(page.locator("#source-info")).toContainText("Recorded replay inputs");
  for (const [label, name] of [["First strategy","Amber"],["Second strategy","Violet"]]) {
    const field = page.getByLabel(label);
    const value = await field.locator("option").filter({hasText:name + " test strategy"}).getAttribute("value");
    await field.selectOption(value);
  }
  await page.getByLabel("Shared starting cash").fill("4.04");
  await page.getByRole("button", {name:"Create simulated replay"}).click();
  await expect(page).toHaveURL(/joint-shadow\?replay=/);
  await page.getByText("Model and input identity").click();
  await expect(page.locator("#source-origin")).toContainText("Recorded replay inputs");
  await expect(page.locator("#source-origin")).toContainText("Source at selection");
  const link = page.getByRole("link", {name:"Download full replay evidence"});
  const data = await (await request.get(await link.getAttribute("href"))).json();
  const original = await (await request.get("/api/run-export?run=" + data.request.recorded.run)).json();
  expect(data.request.events).toEqual(original.observations.map(row => row.event));
  expect(data.request.events[0].book).toBeNull();

  const invalid=structuredClone(data);
  invalid.request.recorded.coverage.observations=-1;
  const refresh=page.getByRole("button",{name:"Refresh evidence"});
  await page.route("/api/joint-report?*",route=>route.fulfill({json:invalid}));
  await refresh.click();
  await expect(page.locator("#feedback")).toContainText("Showing the last loaded evidence");
  await expect(page.locator("#source-origin")).not.toContainText("-1 recorded");
  await page.unroute("/api/joint-report?*");
  await refresh.click();
  await expect(page.locator("#feedback")).toHaveText("Evidence refreshed.");
  await expect(page.locator("#source-origin")).toContainText("Source at selection");

  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
